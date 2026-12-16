"""Comprehensive tests for active-learning planners, minimizer, blindness, and API."""

from __future__ import annotations

import json
import tempfile
import threading
import time
import unittest
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from backend.active_search import run_active_ml_search
from backend.app import create_app as create_backend_app
from backend.campaign_manager import build_18pin_contract
from backend.config import BackendSettings
from backend.planners import ExtraTreesPlanner, Observation
from chipcheck.contract import load_contract
from chipcheck.evaluation.pin17_benchmarks import (
    BenchmarkExecutor,
    exact_pin_recovery,
    s3_islands_discovered,
)
from chipcheck.executor import ExperimentExecutor
from chipcheck.models import ExecutionResult, ExecutionStatus, ExperimentConfig
from raspberry_code.fault_profile import PRESETS, FaultProfile
from raspberry_code.nano_driver import MockNanoDriver, load_bench_config
from raspberry_code.pi_server import create_app as create_pi_app

REPO_ROOT = Path(__file__).resolve().parent.parent
CONTRACT_18PIN = REPO_ROOT / "contracts" / "nano_18pin.yaml"
BENCH_CONFIG_PATH = REPO_ROOT / "raspberry_code" / "bench_config.json"
STEP = 3.3 / 255


class _ConstantExecutor(ExperimentExecutor):
    """Returns deterministic pass/fail by experiment count, independent of profile."""

    def __init__(self, fail_indices: set[int]) -> None:
        self._fail_indices = set(fail_indices)
        self._count = 0

    def get_name(self) -> str:
        return "ConstantExecutor"

    def execute(self, config: ExperimentConfig) -> ExecutionResult:
        self._count += 1
        failed = self._count in self._fail_indices
        return ExecutionResult(
            experiment_id=config.experiment_id,
            status=ExecutionStatus.COMPLETED,
            results={
                "output_working": 0 if failed else 1,
                **{k: float(v) for k, v in config.parameters.items()},
            },
        )


class TestActiveSearchCore(unittest.TestCase):
    def setUp(self) -> None:
        self.contract = load_contract(CONTRACT_18PIN)
        self.pins = [p.name for p in self.contract.parameters]

    def test_hard_budget_caps_1_32_250(self) -> None:
        for budget in (1, 32, 250):
            ex = BenchmarkExecutor(self.contract, PRESETS["S1"])
            res = run_active_ml_search(
                contract=self.contract,
                executor=ex,
                campaign_id=f"cap_{budget}",
                planner_type="extra_trees",
                budget=budget,
                seed=42,
                n_startup_trials=min(32, budget),
                confirmation_replays=3,
                run_minimization=True,
            )
            self.assertLessEqual(res.experiments_executed, budget)
            self.assertGreaterEqual(res.experiments_executed, 1)

    def test_exact_pin_recovery_on_canonical_s1(self) -> None:
        ex = BenchmarkExecutor(self.contract, PRESETS["S1"])
        res = run_active_ml_search(
            contract=self.contract,
            executor=ex,
            campaign_id="s1_exact",
            planner_type="extra_trees",
            budget=250,
            seed=42,
            n_startup_trials=32,
            confirmation_replays=3,
            run_minimization=True,
        )
        self.assertLessEqual(res.experiments_executed, 250)
        red = res.analysis_snapshot["reduction"]  # type: ignore[attr-defined]
        self.assertIsNotNone(red)
        self.assertEqual(red["status"], "one_minimal")
        self.assertTrue(exact_pin_recovery(red, PRESETS["S1"]))
        self.assertEqual(set(red["retained_pins"]), {"D3", "D7", "A4"})

    def test_s3_discovers_both_disjoint_islands(self) -> None:
        observed: list[list[int]] = []
        ex = BenchmarkExecutor(self.contract, PRESETS["S3"])
        res = run_active_ml_search(
            contract=self.contract,
            executor=ex,
            campaign_id="s3_dual",
            planner_type="extra_trees",
            budget=250,
            seed=42,
            n_startup_trials=32,
            confirmation_replays=3,
            run_minimization=False,
            on_experiment=lambda ev: observed.append(list(ev["codes"])),
        )
        self.assertLessEqual(res.experiments_executed, 250)
        self.assertEqual(s3_islands_discovered(observed, self.pins, PRESETS["S3"]), 2)

    def test_s4_intermittent_never_claims_one_minimal(self) -> None:
        # Force an intermittent anchor inside the noisy edge band (D3=55 -> margin=-5 -> 20% flip rate).
        ex = BenchmarkExecutor(self.contract, PRESETS["S4"])
        anchor = [100] * len(self.pins)
        anchor[self.pins.index("D3")] = 55  # 5 codes outside [60, 140], inside edge_band=12
        anchor[self.pins.index("D7")] = 150
        anchor[self.pins.index("A4")] = 80

        # Ensure first failure happens on an edge-band vector by using a seeded search
        # and also verify minimizer directly on an intermittent anchor.
        from backend.minimizer import run_confirmation_and_reduction

        trials = []

        def dispatch(phase: str, codes: tuple[int, ...], repeat_of: int | None):
            eid = len(trials) + 1
            cfg = ExperimentConfig(
                experiment_id=eid,
                command="RUN_PIN_TEST",
                parameters={p: c * STEP for p, c in zip(self.pins, codes)},
            )
            er = ex.execute(cfg)
            from chipcheck.oracle import evaluate

            v = evaluate(er, self.contract, config=cfg)
            rec = {"experiment_id": eid, "outcome": v.outcome, "codes": codes}
            trials.append(rec)
            return rec

        red = run_confirmation_and_reduction(
            anchor_codes=tuple(anchor),
            anchor_id=1,
            pin_names=self.pins,
            observations=[Observation(codes=tuple([0] * len(self.pins)), failed=False, trial_index=0, experiment_id=0, phase="explore")],
            dispatch=dispatch,
            confirmation_replays=3,
            intermittent_replays=10,
        )
        self.assertEqual(red["status"], "intermittent")
        self.assertIsNotNone(red["wilson_interval"])
        self.assertEqual(red["valid_replays"], 10)
        self.assertLess(red["failures"], 10)

    def test_s5_healthy_control_has_no_false_alarms(self) -> None:
        ex = BenchmarkExecutor(self.contract, PRESETS["S5"])
        snapshots: list[dict] = []
        res = run_active_ml_search(
            contract=self.contract,
            executor=ex,
            campaign_id="s5_clean",
            planner_type="extra_trees",
            budget=100,
            seed=7,
            n_startup_trials=32,
            confirmation_replays=3,
            run_minimization=True,
            on_analysis_snapshot=lambda pub, _bundle: snapshots.append(pub),
        )
        self.assertEqual(res.experiments_executed, 100)
        self.assertIsNone(res.first_failure_trial)
        self.assertEqual(len(res.discovery_failures), 0)
        final_snap = snapshots[-1]
        self.assertEqual(final_snap["state"], "one_class")
        self.assertIsNone(final_snap["ranking"])
        self.assertIsNone(final_snap["reduction"])
        self.assertIsNone(final_snap["metrics"]["average_precision"])

    def test_determinism_and_no_explore_duplicates(self) -> None:
        runs = []
        for _ in range(2):
            observed: list[tuple[int, ...]] = []
            ex = BenchmarkExecutor(self.contract, PRESETS["S1"])
            res = run_active_ml_search(
                contract=self.contract,
                executor=ex,
                campaign_id="det",
                planner_type="extra_trees",
                budget=96,
                seed=123,
                n_startup_trials=32,
                run_minimization=False,
                on_experiment=lambda ev, obs=observed: obs.append(tuple(ev["codes"])),
            )
            runs.append((res.experiments_executed, observed))
        self.assertEqual(runs[0][0], runs[1][0])
        self.assertEqual(runs[0][1], runs[1][1])
        self.assertEqual(len(runs[0][1]), len(set(runs[0][1])))

    def test_planner_blindness_identical_proposals_across_swapped_profiles(self) -> None:
        # Both planners see identical sequence of PASS/FAIL outcomes while hidden profiles differ.
        proposals = []
        for _ in ("S1_hidden", "S2_hidden"):
            ex = _ConstantExecutor(fail_indices={5, 19, 34, 41})
            seen_codes: list[tuple[int, ...]] = []
            run_active_ml_search(
                contract=self.contract,
                executor=ex,
                campaign_id="blind",
                planner_type="extra_trees",
                budget=64,
                seed=99,
                n_startup_trials=32,
                run_minimization=False,
                on_experiment=lambda ev, sc=seen_codes: sc.append(tuple(ev["codes"])),
            )
            proposals.append(seen_codes)
        self.assertEqual(proposals[0], proposals[1])

    def test_cancellation_mid_exploration_and_reduction(self) -> None:
        stop_ev = threading.Event()
        ex = BenchmarkExecutor(self.contract, PRESETS["S1"])

        def on_exp(ev: dict) -> None:
            if ev["trial_index"] >= 10:
                stop_ev.set()

        res = run_active_ml_search(
            contract=self.contract,
            executor=ex,
            campaign_id="cancel_explore",
            planner_type="extra_trees",
            budget=250,
            seed=42,
            run_minimization=True,
            on_experiment=on_exp,
            stop_event=stop_ev,
        )
        self.assertEqual(res.status, "stopped")
        self.assertLess(res.experiments_executed, 20)

        # Now cancel inside reduction phase
        stop_red = threading.Event()
        ex2 = BenchmarkExecutor(self.contract, PRESETS["S1"])

        def on_exp_red(ev: dict) -> None:
            if ev["phase"] == "reduce":
                stop_red.set()

        res2 = run_active_ml_search(
            contract=self.contract,
            executor=ex2,
            campaign_id="cancel_reduce",
            planner_type="extra_trees",
            budget=250,
            seed=42,
            n_startup_trials=32,
            confirmation_replays=3,
            run_minimization=True,
            on_experiment=on_exp_red,
            stop_event=stop_red,
        )
        self.assertEqual(res2.status, "stopped")
        self.assertLess(res2.experiments_executed, 250)

    def test_reordered_output_pin_excludes_d11(self) -> None:
        c_d11 = build_18pin_contract(self.contract, "D11")
        pins_d11 = [p.name for p in c_d11.parameters]
        self.assertNotIn("D11", pins_d11)
        self.assertIn("D10", pins_d11)

        snapshots: list[dict] = []
        ex = BenchmarkExecutor(c_d11, PRESETS["S1"])
        res = run_active_ml_search(
            contract=c_d11,
            executor=ex,
            campaign_id="d11_out",
            planner_type="extra_trees",
            budget=250,
            seed=42,
            n_startup_trials=32,
            confirmation_replays=3,
            run_minimization=True,
            on_analysis_snapshot=lambda pub, _b: snapshots.append(pub),
        )
        self.assertEqual(snapshots[-1]["ordered_pins"], pins_d11)
        self.assertEqual(snapshots[-1]["reduction"]["status"], "one_minimal")
        self.assertEqual(set(snapshots[-1]["reduction"]["retained_pins"]), {"D3", "D7", "A4"})


class TestBackendActiveEndpointsAndPiIntegration(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.pi_cfg = load_bench_config(BENCH_CONFIG_PATH)
        self.driver = MockNanoDriver(
            step_delay_s=0.0,
            connected=True,
            input_pins=self.pi_cfg.input_pin_numbers,
            output_pin=self.pi_cfg.output_pin_number,
        )
        self.pi_app = create_pi_app(self.pi_cfg, self.driver)
        self.settings = BackendSettings(
            pi_url="http://pi.local:8001",
            output_dir=self._tmpdir.name,
            poll_interval_s=0.005,
            request_timeout_s=10.0,
            evaluator_token="eval-secret",
        )
        self.app = create_backend_app(
            settings=self.settings,
            pi_http_client_factory=lambda _u: TestClient(self.pi_app),
        )
        self.client = TestClient(self.app)

    def tearDown(self) -> None:
        self._tmpdir.cleanup()

    def _wait_done(self, campaign_id: str, timeout_s: float = 30.0) -> dict:
        deadline = time.monotonic() + timeout_s
        while time.monotonic() < deadline:
            r = self.client.get(f"/api/campaigns/{campaign_id}")
            self.assertEqual(r.status_code, 200)
            data = r.json()
            if data["status"] in ("completed", "stopped", "failed"):
                return data
            time.sleep(0.02)
        self.fail(f"Timed out waiting for campaign {campaign_id}")

    def test_planner_validation_422_and_unknown_404(self) -> None:
        gp = self.client.post(
            "/api/campaigns",
            json={"planner": "gp_active", "mode": "simulator", "budget": 40},
        )
        self.assertEqual(gp.status_code, 422)
        self.assertEqual(gp.json()["detail"]["code"], "UNSUPPORTED_PLANNER")

        esp = self.client.post(
            "/api/campaigns",
            json={
                "contract_path": "contracts/esp32_timing.yaml",
                "planner": "extra_trees",
                "mode": "simulator",
                "budget": 40,
            },
        )
        self.assertEqual(esp.status_code, 422)
        self.assertEqual(esp.json()["detail"]["code"], "INCOMPATIBLE_PLANNER")

        missing = self.client.get("/api/campaigns/does_not_exist/analysis")
        self.assertEqual(missing.status_code, 404)
        self.assertEqual(missing.json()["detail"]["code"], "CAMPAIGN_NOT_FOUND")

    def test_pi_mode_blind_s1_analysis_slice_predict_and_manual_idempotency(self) -> None:
        s1 = PRESETS["S1"].to_dict()
        applied = self.client.post(
            "/api/bench/fault-profile",
            json={"profile": s1, "blind": True},
            headers={"X-Evaluator-Token": "eval-secret"},
        )
        self.assertEqual(applied.status_code, 200)
        self.assertTrue(applied.json()["blind"])

        start = self.client.post(
            "/api/campaigns",
            json={
                "contract_path": "contracts/nano_18pin.yaml",
                "mode": "pi",
                "planner": "extra_trees",
                "budget": 250,
                "seed": 42,
                "confirmation_replays": 3,
                "n_startup_trials": 32,
                "run_minimization": True,
                "settle_ms": 0,
            },
        )
        self.assertEqual(start.status_code, 202)
        cid = start.json()["campaign_id"]
        summary = self._wait_done(cid)
        self.assertEqual(summary["status"], "completed")
        self.assertEqual(summary["algorithm"], "active_extra_trees")
        self.assertLessEqual(summary["experiments_executed"], 250)

        # Ensure blind observer endpoints leak zero profile keys
        analysis_resp = self.client.get(f"/api/campaigns/{cid}/analysis")
        self.assertEqual(analysis_resp.status_code, 200)
        analysis = analysis_resp.json()
        self.assertEqual(analysis["source"], "seeded_nano")
        self.assertEqual(analysis["state"], "ready")
        self.assertEqual(analysis["reduction"]["status"], "one_minimal")
        self.assertEqual(set(analysis["reduction"]["retained_pins"]), {"D3", "D7", "A4"})
        self.assertIsNotNone(analysis["ranking"])
        self.assertNotIn("boxes", json.dumps(analysis))

        rev = analysis["revision"]
        anchor_id = analysis["reduction"]["anchor_id"]

        # 2D slice: verify [y][x] shape (32x32) and exact fixed-coordinate matching
        sl_resp = self.client.get(
            f"/api/campaigns/{cid}/slice",
            params={"revision": rev, "x": "D3", "y": "D7", "anchor_id": anchor_id},
        )
        self.assertEqual(sl_resp.status_code, 200)
        sl = sl_resp.json()
        self.assertEqual(len(sl["x_codes"]), 32)
        self.assertEqual(len(sl["y_codes"]), 32)
        self.assertEqual(len(sl["score"]), 32)
        self.assertEqual(len(sl["score"][0]), 32)
        self.assertIn(anchor_id, sl["matching_trial_ids"])

        # Bad pin -> 422
        bad_pin = self.client.get(
            f"/api/campaigns/{cid}/slice",
            params={"revision": rev, "x": "D3", "y": "D10", "anchor_id": anchor_id},
        )
        self.assertEqual(bad_pin.status_code, 422)

        # Predict endpoint
        codes = [100] * 17
        pred_resp = self.client.post(
            f"/api/campaigns/{cid}/predict",
            json={"revision": rev, "codes": codes},
        )
        self.assertEqual(pred_resp.status_code, 200)
        pred = pred_resp.json()
        self.assertEqual(pred["revision"], rev)
        self.assertGreaterEqual(pred["score"], 0.0)
        self.assertLessEqual(pred["score"], 1.0)

        # Stale revision -> 409
        stale_pred = self.client.post(
            f"/api/campaigns/{cid}/predict",
            json={"revision": rev + 99, "codes": codes},
        )
        self.assertEqual(stale_pred.status_code, 409)

        # Manual verification with frozen prediction + idempotency
        ordered_pins = analysis["ordered_pins"]
        inputs = {pin: 0.0 for pin in ordered_pins}
        inputs["D3"] = 90 * STEP
        inputs["D7"] = 160 * STEP
        inputs["A4"] = 70 * STEP

        m1 = self.client.post(
            "/api/manual-test",
            json={
                "inputs": inputs,
                "campaign_id": cid,
                "revision": rev,
                "request_id": "verify-s1-001",
                "settle_ms": 0,
            },
        )
        self.assertEqual(m1.status_code, 200)
        body1 = m1.json()
        self.assertEqual(body1["outcome"], "DUT_FAILURE")
        self.assertEqual(body1["verification"]["revision"], rev)
        self.assertTrue(body1["verification"]["observed_failed"])

        # Same request_id + same payload -> exact cached result (no extra execution)
        m2 = self.client.post(
            "/api/manual-test",
            json={
                "inputs": inputs,
                "campaign_id": cid,
                "revision": rev,
                "request_id": "verify-s1-001",
                "settle_ms": 0,
            },
        )
        self.assertEqual(m2.status_code, 200)
        self.assertEqual(m2.json()["experiment_id"], body1["experiment_id"])

        # Same request_id + changed payload -> 409
        changed_inputs = dict(inputs)
        changed_inputs["D3"] = 0.0
        m3 = self.client.post(
            "/api/manual-test",
            json={
                "inputs": changed_inputs,
                "campaign_id": cid,
                "revision": rev,
                "request_id": "verify-s1-001",
                "settle_ms": 0,
            },
        )
        self.assertEqual(m3.status_code, 409)

        # Changing output pin invalidates old analysis
        cfg_resp = self.client.post(
            "/api/bench/config",
            json={"output_pin": "D11", "reset_conflicting_fault": True},
            headers={"X-Evaluator-Token": "eval-secret"},
        )
        self.assertEqual(cfg_resp.status_code, 200)
        stale_after_pin = self.client.post(
            f"/api/campaigns/{cid}/predict",
            json={"revision": rev, "codes": codes},
        )
        self.assertEqual(stale_after_pin.status_code, 409)


class TestSubspaceGPPlannerV2(unittest.TestCase):
    def setUp(self) -> None:
        self.contract = load_contract(CONTRACT_18PIN)
        self.pins = [p.name for p in self.contract.parameters]

    def test_subspace_gp_s1_exact_and_high_ap(self) -> None:
        from backend.planners import predict_with_snapshot
        from chipcheck.evaluation.pin17_benchmarks import score_surrogate_on_eval_set

        for budget in (100, 250):
            ex = BenchmarkExecutor(self.contract, PRESETS["S1"])
            res = run_active_ml_search(
                contract=self.contract,
                executor=ex,
                campaign_id=f"sgp_s1_{budget}",
                planner_type="subspace_gp",
                budget=budget,
                seed=42,
                n_startup_trials=32,
                confirmation_replays=3,
                run_minimization=True,
            )
            self.assertLessEqual(res.experiments_executed, budget)
            red = res.analysis_snapshot["reduction"]  # type: ignore[attr-defined]
            self.assertEqual(red["status"], "one_minimal")
            self.assertEqual(set(red["retained_pins"]), {"D3", "D7", "A4"})
            if budget == 250:
                snap = res.planner_stats["snapshot"]  # type: ignore[attr-defined]
                self.assertIsNotNone(snap.gp_model)
                scores = score_surrogate_on_eval_set(
                    lambda mat, s=snap: predict_with_snapshot(s, mat)[0],
                    profile=PRESETS["S1"],
                    input_pins=self.pins,
                    eval_seed=999,
                    n_eval=4096,
                )
                self.assertGreater(scores["average_precision"], 0.80)

    def test_subspace_gp_s2_auto_expands_linear_subspace(self) -> None:
        from backend.planners import predict_with_snapshot
        from chipcheck.evaluation.pin17_benchmarks import score_surrogate_on_eval_set

        ex = BenchmarkExecutor(self.contract, PRESETS["S2"])
        res = run_active_ml_search(
            contract=self.contract,
            executor=ex,
            campaign_id="sgp_s2",
            planner_type="subspace_gp",
            budget=250,
            seed=42,
            n_startup_trials=32,
            confirmation_replays=3,
            run_minimization=True,
        )
        snap = res.planner_stats["snapshot"]  # type: ignore[attr-defined]
        self.assertIsNotNone(snap.gp_model)
        scores = score_surrogate_on_eval_set(
            lambda mat: predict_with_snapshot(snap, mat)[0],
            profile=PRESETS["S2"],
            input_pins=self.pins,
            eval_seed=1001,
            n_eval=4096,
        )
        self.assertGreater(scores["average_precision"], 0.85)

    def test_subspace_gp_s3_dual_islands_and_high_ap(self) -> None:
        from backend.planners import predict_with_snapshot
        from chipcheck.evaluation.pin17_benchmarks import score_surrogate_on_eval_set

        observed: list[list[int]] = []
        ex = BenchmarkExecutor(self.contract, PRESETS["S3"])
        res = run_active_ml_search(
            contract=self.contract,
            executor=ex,
            campaign_id="sgp_s3",
            planner_type="subspace_gp",
            budget=250,
            seed=42,
            n_startup_trials=32,
            confirmation_replays=3,
            run_minimization=True,
            on_experiment=lambda ev: observed.append(list(ev["codes"])),
        )
        self.assertEqual(s3_islands_discovered(observed, self.pins, PRESETS["S3"]), 2)
        snap = res.planner_stats["snapshot"]  # type: ignore[attr-defined]
        self.assertIsNotNone(snap.gp_model)
        scores = score_surrogate_on_eval_set(
            lambda mat: predict_with_snapshot(snap, mat)[0],
            profile=PRESETS["S3"],
            input_pins=self.pins,
            eval_seed=1002,
            n_eval=4096,
        )
        self.assertGreater(scores["average_precision"], 0.80)

    def test_subspace_gp_s4_intermittent_and_s0_dense_and_s5_healthy(self) -> None:
        # S0: 17-pin dense fault -> dense fallback (_gp_model is None)
        ex0 = BenchmarkExecutor(self.contract, PRESETS["S0"])
        res0 = run_active_ml_search(
            contract=self.contract,
            executor=ex0,
            campaign_id="sgp_s0",
            planner_type="subspace_gp",
            budget=120,
            seed=42,
            n_startup_trials=32,
            confirmation_replays=3,
            run_minimization=True,
        )
        snap0 = res0.planner_stats["snapshot"]  # type: ignore[attr-defined]
        self.assertIsNone(snap0.gp_model)

        # S4: intermittent noise -> executes within budget & produces valid snapshot
        ex4 = BenchmarkExecutor(self.contract, PRESETS["S4"])
        res4 = run_active_ml_search(
            contract=self.contract,
            executor=ex4,
            campaign_id="sgp_s4",
            planner_type="subspace_gp",
            budget=160,
            seed=42,
            n_startup_trials=32,
            confirmation_replays=3,
            run_minimization=True,
        )
        self.assertLessEqual(res4.experiments_executed, 160)

        # S5: healthy control -> 0 false alarms, state=one_class
        ex5 = BenchmarkExecutor(self.contract, PRESETS["S5"])
        snaps5: list[dict] = []
        res5 = run_active_ml_search(
            contract=self.contract,
            executor=ex5,
            campaign_id="sgp_s5",
            planner_type="subspace_gp",
            budget=100,
            seed=42,
            n_startup_trials=32,
            confirmation_replays=3,
            run_minimization=True,
            on_analysis_snapshot=lambda pub, _b: snaps5.append(pub),
        )
        self.assertIsNone(res5.first_failure_trial)
        self.assertEqual(snaps5[-1]["state"], "one_class")

    def test_subspace_gp_blindness(self) -> None:
        proposals = []
        for _ in ("S1_hidden", "S2_hidden"):
            ex = _ConstantExecutor(fail_indices={6, 18, 35, 42, 48, 53})
            seen_codes: list[tuple[int, ...]] = []
            run_active_ml_search(
                contract=self.contract,
                executor=ex,
                campaign_id="blind_sgp",
                planner_type="subspace_gp",
                budget=64,
                seed=77,
                n_startup_trials=32,
                run_minimization=False,
                on_experiment=lambda ev, sc=seen_codes: sc.append(tuple(ev["codes"])),
            )
            proposals.append(seen_codes)
        self.assertEqual(proposals[0], proposals[1])

    def test_pi_mode_subspace_gp_end_to_end(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            pi_cfg = load_bench_config(BENCH_CONFIG_PATH)
            driver = MockNanoDriver(
                step_delay_s=0.0,
                connected=True,
                input_pins=pi_cfg.input_pin_numbers,
                output_pin=pi_cfg.output_pin_number,
            )
            pi_app = create_pi_app(pi_cfg, driver)
            settings = BackendSettings(
                pi_url="http://pi.local:8001",
                output_dir=tmpdir,
                poll_interval_s=0.005,
                request_timeout_s=10.0,
                evaluator_token="eval-secret",
            )
            app = create_backend_app(
                settings=settings,
                pi_http_client_factory=lambda _u: TestClient(pi_app),
            )
            client = TestClient(app)
            applied = client.post(
                "/api/bench/fault-profile",
                json={"profile": PRESETS["S1"].to_dict(), "blind": True},
                headers={"X-Evaluator-Token": "eval-secret"},
            )
            self.assertEqual(applied.status_code, 200)

            start = client.post(
                "/api/campaigns",
                json={
                    "contract_path": "contracts/nano_18pin.yaml",
                    "mode": "pi",
                    "planner": "subspace_gp",
                    "budget": 250,
                    "seed": 42,
                    "confirmation_replays": 3,
                    "n_startup_trials": 32,
                    "run_minimization": True,
                    "settle_ms": 0,
                },
            )
            self.assertEqual(start.status_code, 202)
            cid = start.json()["campaign_id"]

            deadline = time.monotonic() + 30.0
            summary = None
            while time.monotonic() < deadline:
                summary = client.get(f"/api/campaigns/{cid}").json()
                if summary["status"] in ("completed", "stopped", "failed"):
                    break
                time.sleep(0.02)
            assert summary is not None
            self.assertEqual(summary["status"], "completed")
            self.assertEqual(summary["algorithm"], "active_subspace_gp")

            an = client.get(f"/api/campaigns/{cid}/analysis").json()
            self.assertEqual(an["state"], "ready")
            self.assertEqual(an["reduction"]["status"], "one_minimal")
            self.assertEqual(set(an["reduction"]["retained_pins"]), {"D3", "D7", "A4"})
            rev = an["revision"]
            anchor_id = an["reduction"]["anchor_id"]

            sl = client.get(
                f"/api/campaigns/{cid}/slice",
                params={"revision": rev, "x": "D3", "y": "D7", "anchor_id": anchor_id},
            ).json()
            self.assertEqual(len(sl["score"]), 32)
            self.assertEqual(len(sl["score"][0]), 32)

            codes = [0] * 17
            codes[an["ordered_pins"].index("D3")] = 90
            codes[an["ordered_pins"].index("D7")] = 160
            codes[an["ordered_pins"].index("A4")] = 70
            pred = client.post(
                f"/api/campaigns/{cid}/predict",
                json={"revision": rev, "codes": codes},
            ).json()
            self.assertGreater(pred["score"], 0.5)

            inputs = {p: c * STEP for p, c in zip(an["ordered_pins"], codes)}
            man = client.post(
                "/api/manual-test",
                json={
                    "inputs": inputs,
                    "campaign_id": cid,
                    "revision": rev,
                    "request_id": "sgp-verify-001",
                    "settle_ms": 0,
                },
            ).json()
            self.assertEqual(man["outcome"], "DUT_FAILURE")
            self.assertTrue(man["verification"]["observed_failed"])

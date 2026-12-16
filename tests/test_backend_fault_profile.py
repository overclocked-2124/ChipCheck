"""Laptop backend fault-profile feature (docs/handoff/fault-profile-contract.md section 6).

The backend is wired to an in-process Pi app (MockNanoDriver) through pi_http_client_factory,
exactly like tests/test_pi_and_backend.py.
"""

from __future__ import annotations

import json
import logging
import os
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

import httpx
from fastapi.testclient import TestClient

import backend.campaign_manager as campaign_manager
from backend.app import create_app as create_backend_app
from backend.config import BackendSettings
from chipcheck.campaign import CampaignResult
from raspberry_code.fault_profile import DEFAULT_PROFILE, FaultProfile
from raspberry_code.nano_driver import MockNanoDriver, load_bench_config
from raspberry_code.pi_server import create_app as create_pi_app

REPO_ROOT = Path(__file__).resolve().parent.parent
BENCH_CONFIG_PATH = REPO_ROOT / "raspberry_code" / "bench_config.json"
STEP = 3.3 / 255
TOKEN = "evaluator-secret"

S0 = DEFAULT_PROFILE.to_dict()
S1 = {
    "mode": "sparse_box",
    "label": "Sparse 3-pin",
    "boxes": [[
        {"pin": "D3", "lo": 60, "hi": 140},
        {"pin": "D7", "lo": 130, "hi": 210},
        {"pin": "A4", "lo": 40, "hi": 120},
    ]],
    "linear": None,
    "noise": None,
}
S2 = {
    "mode": "linear_droop",
    "label": "Coupled power droop",
    "boxes": [],
    "linear": {
        "threshold": 19705,
        "terms": [
            {"pin": "D2", "weight": 35},
            {"pin": "D5", "weight": 30},
            {"pin": "D8", "weight": 25},
            {"pin": "A2", "weight": 25},
        ],
    },
    "noise": None,
}
S3 = {
    "mode": "disjoint_dual",
    "label": "Disjoint dual-mode",
    "boxes": [
        [{"pin": "D3", "lo": 30, "hi": 95}, {"pin": "D4", "lo": 170, "hi": 240}],
        [{"pin": "D3", "lo": 175, "hi": 240}, {"pin": "D4", "lo": 25, "hi": 95}],
    ],
    "linear": None,
    "noise": None,
}
S4 = {
    "mode": "intermittent",
    "label": "Intermittent edge",
    "boxes": S1["boxes"],
    "linear": None,
    "noise": {"edge_band": 12, "flip_pct": 20, "seed": 42},
}
S5 = {"mode": "no_fault", "label": "No fault", "boxes": [], "linear": None, "noise": None}
PRESETS = {"S0": S0, "S1": S1, "S2": S2, "S3": S3, "S4": S4, "S5": S5}


class _TamperingClient(TestClient):
    """Pi client that corrupts the digest in every fault-profile reply (simulates a Nano mismatch)."""

    def request(self, method, url, **kwargs):  # type: ignore[override]
        resp = super().request(method, url, **kwargs)
        if "/api/fault-profile" in str(url) and resp.status_code == 200:
            data = resp.json()
            data["digest"] = "DEADBEEF"
            return httpx.Response(200, json=data, request=resp.request)
        return resp


class _BlockingSearch:
    """Stands in for run_sutej2_search so a campaign stays 'running' until released."""

    def __init__(self) -> None:
        self.started = threading.Event()
        self.release = threading.Event()

    def __call__(self, **kwargs):
        self.started.set()
        self.release.wait(15.0)
        return CampaignResult()


class Bench:
    """Backend + in-process Pi, with switches to take the Pi down or tamper with its replies."""

    def __init__(self, step_delay_s: float = 0.0, pi_output_pin: str | None = None, evaluator_token=None):
        self.pi_cfg = load_bench_config(BENCH_CONFIG_PATH, output_pin_override=pi_output_pin)
        self.driver = MockNanoDriver(
            step_delay_s=step_delay_s,
            connected=True,
            input_pins=self.pi_cfg.input_pin_numbers,
            output_pin=self.pi_cfg.output_pin_number,
        )
        self.pi_app = create_pi_app(self.pi_cfg, self.driver)
        self.pi_up = True
        self.tamper = False
        settings = BackendSettings(
            pi_url="http://pi.local:8001",
            poll_interval_s=0.005,
            request_timeout_s=10.0,
            evaluator_token=evaluator_token,
        )
        self.app = create_backend_app(settings=settings, pi_http_client_factory=self._factory)
        self.client = TestClient(self.app)
        self.pi = TestClient(self.pi_app)  # an independent "second client" talking to the Pi directly

    def _factory(self, base_url: str) -> httpx.Client:
        if not self.pi_up:
            def refuse(request: httpx.Request) -> httpx.Response:
                raise httpx.ConnectError("Pi is down", request=request)

            return httpx.Client(base_url=base_url, transport=httpx.MockTransport(refuse))
        return _TamperingClient(self.pi_app) if self.tamper else TestClient(self.pi_app)

    # ---- helpers ----
    def apply(self, profile: dict, blind: bool = False, headers: dict | None = None):
        return self.client.post(
            "/api/bench/fault-profile", json={"profile": profile, "blind": blind}, headers=headers or {}
        )

    def start(self, mode: str = "simulator", budget: int = 60, **extra):
        body = {
            "contract_path": "contracts/nano_18pin.yaml",
            "planner": "tpe",
            "budget": budget,
            "seed": 42,
            "mode": mode,
            "settle_ms": 0,
            **extra,
        }
        return self.client.post("/api/campaigns", json=body)

    def wait_done(self, campaign_id: str, timeout_s: float = 30.0) -> dict:
        deadline = time.monotonic() + timeout_s
        while time.monotonic() < deadline:
            data = self.client.get(f"/api/campaigns/{campaign_id}").json()
            if data["status"] in ("completed", "failed", "stopped"):
                return data
            time.sleep(0.02)
        raise AssertionError("campaign did not finish")

    def pi_digest(self) -> str:
        return self.pi.get("/api/fault-profile").json()["digest"]

    def pi_lease(self):
        return self.pi.get("/api/results", params={"limit": 0}).json()["lease"]


def keys_anywhere(node, found: set[str] | None = None) -> set[str]:
    found = set() if found is None else found
    if isinstance(node, dict):
        for k, v in node.items():
            found.add(k)
            keys_anywhere(v, found)
    elif isinstance(node, list):
        for v in node:
            keys_anywhere(v, found)
    return found


class TestFaultProfileEndpoint(unittest.TestCase):
    def test_default_state(self):
        b = Bench()
        body = b.client.get("/api/bench/fault-profile").json()
        self.assertEqual(body["source"], "default")
        self.assertEqual(body["profile"], S0)
        self.assertEqual(body["revision"], 0)
        self.assertEqual(body["digest"], DEFAULT_PROFILE.digest())
        self.assertEqual(body["sync"], "not_applicable")
        self.assertIsNone(body["sync_error"])
        self.assertFalse(body["locked"])
        self.assertFalse(body["blind"])
        self.assertNotIn("blind_enforcement", body)

    def test_apply_readback_reset_every_preset(self):
        b = Bench()
        revision = 0
        for name, profile in PRESETS.items():
            with self.subTest(preset=name):
                resp = b.apply(profile)
                self.assertEqual(resp.status_code, 200, resp.text)
                revision += 1
                body = resp.json()
                digest = FaultProfile.from_dict(profile).digest()
                self.assertEqual(body["sync"], "acknowledged")
                self.assertIsNone(body["sync_error"])
                self.assertEqual(body["revision"], revision)
                self.assertEqual(body["digest"], digest)
                self.assertEqual(body["profile"], profile)
                self.assertEqual(body["source"], "default" if name == "S0" else "override")
                self.assertEqual(b.pi_digest(), digest)
                self.assertEqual(b.client.get("/api/bench/fault-profile").json(), body)

                reset = b.client.delete("/api/bench/fault-profile")
                self.assertEqual(reset.status_code, 200)
                revision += 1
                rbody = reset.json()
                self.assertEqual(rbody["profile"], S0)
                self.assertEqual(rbody["source"], "default")
                self.assertEqual(rbody["sync"], "acknowledged")
                self.assertEqual(rbody["revision"], revision)
                self.assertEqual(rbody["digest"], DEFAULT_PROFILE.digest())
                self.assertEqual(b.pi_digest(), DEFAULT_PROFILE.digest())

    def test_validation_errors_are_422_with_code(self):
        b = Bench()
        cases = {
            "BAD_FLT_PIN": {**S1, "boxes": [[{"pin": "D10", "lo": 1, "hi": 2}]]},  # output pin
            "BAD_FLT_RANGE": {**S1, "boxes": [[{"pin": "D3", "lo": 90, "hi": 20}]]},
            "BAD_FLT": {**S1, "mode": "bogus"},
        }
        for code, profile in cases.items():
            with self.subTest(code=code):
                resp = b.apply(profile)
                self.assertEqual(resp.status_code, 422)
                detail = resp.json()["detail"]
                self.assertEqual(set(detail), {"code", "message", "retryable"})
                self.assertEqual(detail["code"], code)
                self.assertTrue(detail["message"])
                self.assertIs(detail["retryable"], False)
        bad_shape = b.client.post("/api/bench/fault-profile", json={"profile": "nope", "blind": False})
        self.assertEqual(bad_shape.status_code, 422)
        self.assertEqual(bad_shape.json()["detail"]["code"], "BAD_FLT")
        self.assertEqual(b.client.get("/api/bench/fault-profile").json()["revision"], 0)

    def test_pi_rejection_is_failed_with_pi_message(self):
        b = Bench(pi_output_pin="D3")  # the Pi's output pin differs from the backend's D10
        body = b.apply(S1).json()
        self.assertEqual(body["sync"], "failed")
        self.assertIn("D3", body["sync_error"])
        self.assertEqual(body["revision"], 1)
        self.assertEqual(body["profile"], S1)  # stored, not applied

    def test_locked_while_campaign_running(self):
        b = Bench()
        blocker = _BlockingSearch()
        with mock.patch.object(campaign_manager, "run_sutej2_search", blocker):
            self.assertEqual(b.apply(S1).status_code, 200)
            start = b.start()
            self.assertEqual(start.status_code, 202)
            self.assertTrue(blocker.started.wait(5))
            try:
                self.assertTrue(b.client.get("/api/bench/fault-profile").json()["locked"])
                for resp in (b.apply(S3), b.client.delete("/api/bench/fault-profile")):
                    self.assertEqual(resp.status_code, 409)
                    detail = resp.json()["detail"]
                    self.assertEqual(detail["code"], "LOCKED")
                    self.assertTrue(detail["locked"])
                self.assertEqual(b.client.get("/api/bench/fault-profile").json()["revision"], 1)
                manual = b.client.post("/api/manual-test", json={"inputs": {}})
                self.assertEqual(manual.status_code, 409)
                cfg = b.client.post("/api/bench/config", json={"output_pin": "D5"})
                self.assertEqual(cfg.status_code, 409)
            finally:
                blocker.release.set()
            b.wait_done(start.json()["campaign_id"])
            self.assertFalse(b.client.get("/api/bench/fault-profile").json()["locked"])
            self.assertEqual(b.apply(S3).status_code, 200)


class TestOutputPinCollision(unittest.TestCase):
    def test_conflict_409_then_reset_path(self):
        b = Bench()
        b.apply(S1)
        conflict = b.client.post("/api/bench/config", json={"output_pin": "D3"})
        self.assertEqual(conflict.status_code, 409)
        self.assertEqual(
            conflict.json()["detail"],
            "Pin D3 is used by the active fault profile; reset or edit it first",
        )
        self.assertEqual(b.client.get("/api/health").json()["output_pin"], "D10")
        self.assertEqual(b.client.get("/api/bench/fault-profile").json()["revision"], 1)

        # Flag set but no conflict: nothing is reset.
        ok = b.client.post("/api/bench/config", json={"output_pin": "D5", "reset_conflicting_fault": True})
        self.assertEqual(ok.status_code, 200)
        self.assertNotIn("fault_reset_to_default", ok.json())
        self.assertEqual(b.client.get("/api/bench/fault-profile").json()["profile"], S1)

        reset = b.client.post("/api/bench/config", json={"output_pin": "D3", "reset_conflicting_fault": True})
        self.assertEqual(reset.status_code, 200, reset.text)
        self.assertEqual(reset.json()["output_pin"], "D3")
        self.assertIs(reset.json()["fault_reset_to_default"], True)
        state = b.client.get("/api/bench/fault-profile").json()
        self.assertEqual(state["source"], "default")
        self.assertEqual(state["revision"], 2)
        self.assertEqual(state["sync"], "acknowledged")
        self.assertEqual(b.pi_digest(), DEFAULT_PROFILE.digest())

    def test_campaign_start_refused_when_output_pin_in_profile(self):
        b = Bench()
        b.apply(S1)
        resp = b.start(output_pin="A4")
        self.assertEqual(resp.status_code, 409)
        self.assertIn("used by the active fault profile", resp.json()["detail"])
        self.assertEqual(b.client.get("/api/campaigns").json()["count"], 0)

    def test_profile_validated_against_selected_output_pin(self):
        b = Bench()
        self.assertEqual(b.client.post("/api/bench/config", json={"output_pin": "D3"}).status_code, 200)
        resp = b.apply(S1)  # D3 is now the output pin
        self.assertEqual(resp.status_code, 422)
        self.assertEqual(resp.json()["detail"]["code"], "BAD_FLT_PIN")


class TestPiSyncAndLease(unittest.TestCase):
    def test_pending_when_pi_unreachable_then_pushed_at_pi_campaign_start(self):
        b = Bench()
        b.pi_up = False
        body = b.apply(S1).json()
        self.assertEqual(body["sync"], "pending")
        self.assertTrue(body["sync_error"])
        self.assertEqual(b.driver.desired_fault_profile.mode, "default")

        refused = b.start(mode="pi", budget=20)
        self.assertEqual(refused.status_code, 409)
        self.assertEqual(b.client.get("/api/campaigns").json()["count"], 0)
        self.assertEqual(b.client.get("/api/bench/fault-profile").json()["sync"], "pending")

        b.pi_up = True
        start = b.start(mode="pi", budget=30)
        self.assertEqual(start.status_code, 202, start.text)
        self.assertEqual(b.pi_digest(), FaultProfile.from_dict(S1).digest())
        done = b.wait_done(start.json()["campaign_id"])
        self.assertEqual(done["status"], "completed", done.get("error"))
        state = b.client.get("/api/bench/fault-profile").json()
        self.assertEqual(state["sync"], "acknowledged")
        self.assertIsNone(state["sync_error"])
        self.assertEqual(b.pi_digest(), state["digest"])

    def test_untouched_profile_and_dead_pi_keeps_legacy_behaviour(self):
        b = Bench()
        b.pi_up = False
        start = b.start(mode="pi", budget=10)
        self.assertEqual(start.status_code, 202)
        self.assertEqual(b.wait_done(start.json()["campaign_id"])["status"], "failed")

    def test_start_refused_on_digest_mismatch_and_lease_not_left_behind(self):
        b = Bench()
        b.tamper = True
        self.assertEqual(b.apply(S1).json()["sync"], "failed")
        resp = b.start(mode="pi", budget=20)
        self.assertEqual(resp.status_code, 409)
        self.assertIn("digest", resp.json()["detail"])
        self.assertEqual(b.client.get("/api/campaigns").json()["count"], 0)
        self.assertIsNone(b.pi_lease())

    def test_pi_lease_held_for_whole_pi_campaign_and_released_after(self):
        b = Bench(step_delay_s=0.02)
        self.assertEqual(b.apply(S1).json()["sync"], "acknowledged")
        start = b.start(mode="pi", budget=60)
        self.assertEqual(start.status_code, 202, start.text)
        cid = start.json()["campaign_id"]
        lease = b.pi_lease()
        self.assertEqual(lease["holder"], cid)
        for denied in (
            b.pi.post("/api/config", json={"output_pin": "D5"}),
            b.pi.post("/api/fault-profile", json=S3),
        ):
            self.assertEqual(denied.status_code, 409)
            self.assertIn("leased by campaign", denied.json()["detail"])  # the lease, not a busy Nano
        # GET is never blocked by a lease.
        self.assertEqual(b.pi.get("/api/fault-profile").status_code, 200)
        done = b.wait_done(cid)
        self.assertEqual(done["status"], "completed", done.get("error"))
        self.assertIsNone(b.pi_lease())
        self.assertEqual(b.pi.post("/api/config", json={"output_pin": "D10"}).status_code, 200)
        # The Pi ran the snapshot profile.
        self.assertEqual(b.pi_digest(), FaultProfile.from_dict(S1).digest())

    def test_lease_released_when_stopped(self):
        b = Bench(step_delay_s=0.02)
        start = b.start(mode="pi", budget=500)
        cid = start.json()["campaign_id"]
        self.assertEqual(b.pi_lease()["holder"], cid)
        self.assertEqual(b.client.post(f"/api/campaigns/{cid}/stop").status_code, 200)
        self.assertEqual(b.wait_done(cid)["status"], "stopped")
        self.assertIsNone(b.pi_lease())

    def test_lease_held_by_another_campaign_refuses_start(self):
        b = Bench()
        self.assertEqual(b.pi.post("/api/lease", json={"holder": "someone_else", "ttl_s": 60}).status_code, 200)
        resp = b.start(mode="pi", budget=10)
        self.assertEqual(resp.status_code, 409)
        self.assertIn("someone_else", resp.json()["detail"])


class TestSimulatorCampaign(unittest.TestCase):
    @staticmethod
    def _codes(inputs: dict, pins: list[str]) -> dict[str, int]:
        # Same voltage -> code rounding as _LocalMockNanoExecutor.
        return {pin: int(round((float(inputs[pin]) - 0.0) / STEP)) for pin in pins}

    def test_s1_failures_only_inside_the_box(self):
        b = Bench()
        b.apply(S1)
        start = b.start(mode="simulator", budget=300)
        self.assertEqual(start.status_code, 202)
        cid = start.json()["campaign_id"]
        self.assertEqual(b.wait_done(cid)["status"], "completed")
        items = b.client.get(f"/api/campaigns/{cid}/results", params={"limit": 5000}).json()["items"]
        box = {"D3": (60, 140), "D7": (130, 210), "A4": (40, 120)}
        failures = 0
        for item in items:
            codes = self._codes(item["inputs"], list(box))
            inside = all(lo <= codes[p] <= hi for p, (lo, hi) in box.items())
            if item["outcome"] == "DUT_FAILURE":
                failures += 1
                self.assertTrue(inside, f"failure outside S1 box: {codes}")
            else:
                self.assertFalse(inside, f"inside S1 box but {item['outcome']}: {codes}")
        self.assertGreater(failures, 0)

    def test_default_simulator_behaviour_unchanged_without_profile(self):
        b = Bench()
        start = b.start(mode="simulator", budget=150)
        cid = start.json()["campaign_id"]
        self.assertEqual(b.wait_done(cid)["status"], "completed")
        items = b.client.get(f"/api/campaigns/{cid}/results", params={"limit": 5000}).json()["items"]
        pins = [p for p in start.json()["input_pins"]]
        for item in items:
            codes = self._codes(item["inputs"], pins)
            in_default = all(23 <= c <= 232 for c in codes.values())
            self.assertEqual(item["outcome"] == "DUT_FAILURE", in_default)

    def test_planner_blindness(self):
        b = Bench()
        b.apply(S1)
        calls: list[dict] = []
        real = campaign_manager.run_sutej2_search

        def spy(**kwargs):
            calls.append(kwargs)
            return real(**kwargs)

        records: list[str] = []

        class Capture(logging.Handler):
            def emit(self, record):
                records.append(record.getMessage())

        handler = Capture(level=logging.DEBUG)
        root = logging.getLogger()
        old_level = root.level
        root.addHandler(handler)
        root.setLevel(logging.DEBUG)
        try:
            with mock.patch.object(campaign_manager, "run_sutej2_search", spy):
                start = b.start(mode="simulator", budget=80)
                cid = start.json()["campaign_id"]
                self.assertEqual(b.wait_done(cid)["status"], "completed")
        finally:
            root.removeHandler(handler)
            root.setLevel(old_level)

        self.assertEqual(len(calls), 1)
        self.assertEqual(
            set(calls[0]),
            {"contract", "executor", "campaign_id", "planner_type", "budget", "seed",
             "localize_pin_ranges", "confirmation_replays", "on_experiment", "stop_event"},
        )
        self.assertFalse(any("fault" in k or "profile" in k for k in calls[0]))
        self.assertNotIn("Sparse 3-pin", repr(calls[0]["contract"]))
        self.assertFalse(any("fault" in name.lower() for name in dir(calls[0]["contract"]) if not name.startswith("_")))

        bodies = {
            "campaigns": b.client.get("/api/campaigns").json(),
            "campaign": b.client.get(f"/api/campaigns/{cid}").json(),
            "results": b.client.get(f"/api/campaigns/{cid}/results", params={"limit": 5000}).json(),
            "live": b.client.get("/api/live").json(),
        }
        banned = {"profile", "boxes", "linear", "noise", "label", "terms", "lo", "hi"}
        for name, body in bodies.items():
            with self.subTest(body=name):
                self.assertEqual(keys_anywhere(body) & banned, set())
                self.assertNotIn("Sparse 3-pin", json.dumps(body))
        self.assertNotIn("fault_snapshot", bodies["campaign"])
        self.assertFalse(any("Sparse 3-pin" in line or '"lo": 60' in line for line in records))


class TestBlindMode(unittest.TestCase):
    def test_masked_without_token_and_no_token_configured(self):
        b = Bench()
        body = b.apply(S1, blind=True).json()
        self.assertEqual(body["source"], "hidden")
        self.assertTrue(body["blind"])
        self.assertEqual(body["blind_enforcement"], "presentation_only")
        self.assertEqual(body["revision"], 1)
        self.assertEqual(body["digest"], FaultProfile.from_dict(S1).digest())
        self.assertEqual(body["sync"], "acknowledged")
        self.assertEqual(keys_anywhere(body) & {"profile", "label", "boxes"}, set())
        # A header cannot lift masking when no token is configured, even an empty or guessed one.
        for headers in ({"X-Evaluator-Token": ""}, {"X-Evaluator-Token": "anything"}):
            again = b.client.get("/api/bench/fault-profile", headers=headers).json()
            self.assertEqual(again["source"], "hidden")
            self.assertNotIn("profile", again)

    def test_token_configured_enforces_and_reveals(self):
        b = Bench(evaluator_token=TOKEN)
        b.apply(S1, blind=True)
        hidden = b.client.get("/api/bench/fault-profile").json()
        self.assertEqual(hidden["source"], "hidden")
        self.assertEqual(hidden["blind_enforcement"], "enforced")
        self.assertNotIn("profile", hidden)
        wrong = b.client.get("/api/bench/fault-profile", headers={"X-Evaluator-Token": "nope"}).json()
        self.assertNotIn("profile", wrong)
        shown = b.client.get("/api/bench/fault-profile", headers={"X-Evaluator-Token": TOKEN}).json()
        self.assertEqual(shown["profile"], S1)
        self.assertEqual(shown["source"], "override")
        self.assertTrue(shown["blind"])
        self.assertEqual(shown["blind_enforcement"], "enforced")

    def test_settings_read_token_from_environment(self):
        with mock.patch.dict(os.environ, {"CHIPCHECK_EVALUATOR_TOKEN": TOKEN}):
            self.assertEqual(BackendSettings.from_env().evaluator_token, TOKEN)
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("CHIPCHECK_EVALUATOR_TOKEN", None)
            self.assertIsNone(BackendSettings.from_env().evaluator_token)

    def test_health_and_live_fault_status_masked(self):
        b = Bench(evaluator_token=TOKEN)
        b.apply(S1, blind=True)
        for path in ("/api/health", "/api/live"):
            masked = b.client.get(path).json()["fault_status"]
            self.assertEqual(masked["source"], "hidden")
            self.assertIsNone(masked["mode"])
            self.assertTrue(masked["blind"])
            shown = b.client.get(path, headers={"X-Evaluator-Token": TOKEN}).json()["fault_status"]
            self.assertEqual(shown["mode"], "sparse_box")
            self.assertEqual(shown["digest"], FaultProfile.from_dict(S1).digest())
            self.assertEqual(keys_anywhere(shown) & {"label", "boxes", "profile"}, set())

    def test_error_messages_do_not_echo_pins_or_ranges(self):
        b = Bench()
        bad = {**S1, "boxes": [[{"pin": "D10", "lo": 77, "hi": 88}]]}
        resp = b.apply(bad, blind=True)
        self.assertEqual(resp.status_code, 422)
        detail = resp.json()["detail"]
        self.assertEqual(detail["code"], "BAD_FLT_PIN")
        for fragment in ("D10", "77", "88"):
            self.assertNotIn(fragment, detail["message"])

        b.apply(S1, blind=True)
        conflict = b.client.post("/api/bench/config", json={"output_pin": "D7"})
        self.assertEqual(conflict.status_code, 409)
        self.assertIn("used by the active fault profile", conflict.json()["detail"])
        self.assertNotIn("D7", conflict.json()["detail"])

    def test_blind_pi_failure_does_not_leak_through_sync_error(self):
        b = Bench(pi_output_pin="D3")
        body = b.apply(S1, blind=True).json()
        self.assertEqual(body["sync"], "failed")
        self.assertNotIn("D3", body["sync_error"])

    def test_reset_clears_blind(self):
        b = Bench()
        b.apply(S1, blind=True)
        body = b.client.delete("/api/bench/fault-profile").json()
        self.assertFalse(body["blind"])
        self.assertEqual(body["profile"], S0)


class TestFixture(unittest.TestCase):
    def test_409_before_completion_then_frozen_snapshot(self):
        b = Bench()
        b.apply(S1)
        s1_digest = FaultProfile.from_dict(S1).digest()
        self.assertEqual(b.client.get("/api/campaigns/nope/fixture").status_code, 404)
        blocker = _BlockingSearch()
        with mock.patch.object(campaign_manager, "run_sutej2_search", blocker):
            start = b.start(mode="simulator", budget=20)
            cid = start.json()["campaign_id"]
            self.assertTrue(blocker.started.wait(5))
            try:
                early = b.client.get(f"/api/campaigns/{cid}/fixture")
                self.assertEqual(early.status_code, 409)
                self.assertNotIn("Sparse", early.text)
            finally:
                blocker.release.set()
            self.assertEqual(b.wait_done(cid)["status"], "completed")

        self.assertEqual(b.apply(S3).status_code, 200)  # change the bench after the campaign
        fixture = b.client.get(f"/api/campaigns/{cid}/fixture")
        self.assertEqual(fixture.status_code, 200)
        data = fixture.json()
        self.assertEqual(data["profile"], S1)
        self.assertEqual(data["digest"], s1_digest)
        self.assertEqual(data["revision"], 1)
        self.assertEqual(data["campaign_id"], cid)
        self.assertEqual(b.client.get("/api/bench/fault-profile").json()["profile"], S3)

    def test_fixture_default_profile_and_blind_masking(self):
        b = Bench(evaluator_token=TOKEN)
        start = b.start(mode="simulator", budget=10)
        cid = start.json()["campaign_id"]
        b.wait_done(cid)
        data = b.client.get(f"/api/campaigns/{cid}/fixture").json()
        self.assertEqual(data["profile"], S0)
        self.assertEqual(data["source"], "default")

        b.apply(S1, blind=True)
        start = b.start(mode="simulator", budget=10)
        cid2 = start.json()["campaign_id"]
        b.wait_done(cid2)
        hidden = b.client.get(f"/api/campaigns/{cid2}/fixture").json()
        self.assertEqual(hidden["source"], "hidden")
        self.assertNotIn("profile", hidden)
        self.assertEqual(hidden["blind_enforcement"], "enforced")
        self.assertEqual(hidden["digest"], FaultProfile.from_dict(S1).digest())
        shown = b.client.get(f"/api/campaigns/{cid2}/fixture", headers={"X-Evaluator-Token": TOKEN}).json()
        self.assertEqual(shown["profile"], S1)

    def test_stopped_and_failed_campaigns_have_fixtures(self):
        b = Bench()
        b.pi_up = False
        start = b.start(mode="pi", budget=10)  # untouched profile + dead Pi: campaign fails
        cid = start.json()["campaign_id"]
        self.assertEqual(b.wait_done(cid)["status"], "failed")
        self.assertEqual(b.client.get(f"/api/campaigns/{cid}/fixture").status_code, 200)


class TestHealthAndLive(unittest.TestCase):
    def test_capabilities_pass_through_and_null_when_unreachable(self):
        b = Bench()
        for path in ("/api/health", "/api/live"):
            body = b.client.get(path).json()
            caps = body["capabilities"]
            self.assertEqual(caps["board"], "MOCK")
            self.assertEqual(len(caps["pins"]), 18)
            self.assertEqual(set(caps["pins"].values()), {"P"})
            status = body["fault_status"]
            self.assertEqual(status["source"], "default")
            self.assertEqual(status["mode"], "default")
            self.assertEqual(status["sync"], "not_applicable")
            self.assertFalse(status["blind"])
        b.apply(S2)
        status = b.client.get("/api/health").json()["fault_status"]
        self.assertEqual(status["source"], "override")
        self.assertEqual(status["mode"], "linear_droop")
        self.assertEqual(status["revision"], 1)
        self.assertTrue(status["synced"])

        b.pi_up = False
        for path in ("/api/health", "/api/live"):
            body = b.client.get(path).json()
            self.assertIsNone(body["capabilities"])
            self.assertEqual(body["fault_status"]["mode"], "linear_droop")


if __name__ == "__main__":
    unittest.main()


class TestEvaluatorGateAndManualSync(unittest.TestCase):
    def test_enforced_blind_profile_only_changes_with_token(self):
        b = Bench(evaluator_token=TOKEN)
        self.assertEqual(b.apply(S1, blind=True).status_code, 200)
        digest = b.pi_digest()
        for resp in (
            b.apply(S1, blind=False),
            b.client.delete("/api/bench/fault-profile"),
            b.client.post("/api/bench/config", json={"output_pin": "D3", "reset_conflicting_fault": True}),
        ):
            self.assertEqual(resp.status_code, 403, resp.text)
            self.assertEqual(resp.json()["detail"]["code"], "EVALUATOR_REQUIRED")
        self.assertEqual(b.pi_digest(), digest)
        self.assertNotIn("profile", b.client.get("/api/bench/fault-profile").json())
        ok = b.client.delete("/api/bench/fault-profile", headers={"X-Evaluator-Token": TOKEN})
        self.assertEqual(ok.status_code, 200, ok.text)
        self.assertEqual(ok.json()["source"], "default")

    def test_presentation_only_blind_keeps_working_without_token(self):
        b = Bench()
        b.apply(S1, blind=True)
        self.assertEqual(b.client.delete("/api/bench/fault-profile").status_code, 200)

    def test_manual_test_refused_while_profile_pending(self):
        b = Bench()
        b.pi_up = False
        self.assertEqual(b.apply(S1).json()["sync"], "pending")
        b.pi_up = True
        inputs = {p: 0.0 for p in ("D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D11", "D12", "D13",
                                    "A2", "A3", "A4", "A5", "A6", "A7")}
        resp = b.client.post("/api/manual-test", json={"inputs": inputs})
        self.assertEqual(resp.status_code, 409, resp.text)
        self.assertIn("pending", resp.text)
        b.apply(S1)  # re-apply with the Pi up acknowledges the profile
        self.assertEqual(b.client.post("/api/manual-test", json={"inputs": inputs}).status_code, 200)

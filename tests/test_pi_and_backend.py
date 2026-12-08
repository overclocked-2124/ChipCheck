"""Tests for the 18-pin Nano contract, Pi bridge, serial driver, and FastAPI backend."""

from __future__ import annotations

import time
import unittest
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from backend.algorithm import CODE_MAX, VOLTAGE_MAX, run_sutej2_search, volts_to_code
from backend.app import create_app as create_backend_app
from backend.config import BackendSettings
from chipcheck.contract import load_contract, validate_contract
from chipcheck.executor import ExperimentExecutor
from chipcheck.models import (
    ExecutionResult,
    ExecutionStatus,
    ExperimentConfig,
    ExperimentContract,
    FunctionalRequirement,
    ParamType,
    ParameterDef,
    SafetyLimit,
)
from raspberry_code.nano_driver import (
    ALL_NANO_PINS,
    DEFAULT_OPTION_A_HIGH,
    DEFAULT_OPTION_A_LOW,
    MockNanoDriver,
    NanoProtocolError,
    NanoSerialDriver,
    load_bench_config,
    parse_arduino_pin,
)
from raspberry_code.pi_server import create_app as create_pi_app

REPO_ROOT = Path(__file__).resolve().parent.parent
CONTRACT_18PIN = REPO_ROOT / "contracts" / "nano_18pin.yaml"
CONTRACT_5LED = REPO_ROOT / "contracts" / "nano_5led.yaml"
BENCH_CONFIG_PATH = REPO_ROOT / "raspberry_code" / "bench_config.json"


class FakeSerialPort:
    """In-memory fake pyserial device simulating Nano18PinFaultController.ino."""

    def __init__(self, custom_replies: dict[str, list[bytes]] | None = None):
        self.is_open = True
        self.written: list[str] = []
        self._rx_lines: list[bytes] = []
        self._custom_replies = custom_replies or {}
        self.configured_input_pins: list[int] | None = None
        self.configured_output_pin: int | None = None

    def reset_input_buffer(self) -> None:
        self._rx_lines.clear()

    def write(self, data: bytes) -> int:
        line = data.decode("ascii").strip()
        self.written.append(line)
        if line in self._custom_replies:
            self._rx_lines.extend(self._custom_replies[line])
            return len(data)
        if line == "H":
            self._rx_lines.append(b"READY,NANO_18PIN_V1\n")
        elif line.startswith("CFG,"):
            parts = line.split(",")[1:]
            count = int(parts[0])
            self.configured_input_pins = [int(p) for p in parts[1 : 1 + count]]
            self.configured_output_pin = int(parts[1 + count])
            self._rx_lines.append(f"CFG_OK,{','.join(parts)}\n".encode("ascii"))
        elif line.startswith("T,"):
            parts = line.split(",")
            exp_id = int(parts[1])
            count = int(parts[2])
            pwms = [int(x) for x in parts[3 : 3 + count]]
            failed = all(DEFAULT_OPTION_A_LOW <= v <= DEFAULT_OPTION_A_HIGH for v in pwms)
            out_bit = "0" if failed else "1"
            verdict = "F" if failed else "P"
            in_bits = ",".join(["1"] * count)
            self._rx_lines.append(
                f"R,{exp_id},{verdict},{in_bits},{out_bit},{out_bit}\n".encode("ascii")
            )
        elif line == "SAFE":
            self._rx_lines.append(b"SAFE_OK\n")
        return len(data)

    def flush(self) -> None:
        pass

    def readline(self) -> bytes:
        if not self._rx_lines:
            return b""
        return self._rx_lines.pop(0)

    def close(self) -> None:
        self.is_open = False


class TestNanoContractAndConfig(unittest.TestCase):
    def test_nano_18pin_and_legacy_contracts_valid(self):
        contract = load_contract(CONTRACT_18PIN)
        errors = validate_contract(contract)
        self.assertEqual(errors, [])
        self.assertEqual(contract.contract_id, "nano_18pin_v1")
        param_names = [p.name for p in contract.parameters]
        self.assertEqual(len(param_names), 17)
        self.assertEqual(param_names, [p for p in ALL_NANO_PINS if p != "D10"])
        self.assertNotIn("D10", param_names)
        self.assertNotIn("A0", param_names)
        self.assertNotIn("A1", param_names)
        self.assertEqual(contract.required_measurements, ["output_working"])

        legacy = load_contract(CONTRACT_5LED)
        self.assertEqual(validate_contract(legacy), [])

    def test_parse_arduino_pin_and_bench_config(self):
        for idx in range(2, 14):
            self.assertEqual(parse_arduino_pin(f"D{idx}"), idx)
        self.assertEqual(parse_arduino_pin("d11"), 11)
        for idx in range(2, 8):
            self.assertEqual(parse_arduino_pin(f"A{idx}"), 14 + idx)
        self.assertEqual(parse_arduino_pin(10), 10)

        for disallowed in (0, 1, "D0", "D1", "A0", "A1", 14, 15):
            with self.assertRaises(ValueError):
                parse_arduino_pin(disallowed)

        cfg = load_bench_config(BENCH_CONFIG_PATH)
        self.assertEqual(len(cfg.all_pins), 18)
        self.assertEqual(cfg.all_pins, ALL_NANO_PINS)
        self.assertNotIn("A0", cfg.all_pins)
        self.assertNotIn("A1", cfg.all_pins)
        self.assertEqual(cfg.output_pin, "D10")
        self.assertEqual(len(cfg.inputs), 17)
        self.assertNotIn("D10", cfg.inputs)

        cfg_a3 = load_bench_config(BENCH_CONFIG_PATH, output_pin_override="A3")
        self.assertEqual(cfg_a3.output_pin, "A3")
        self.assertEqual(cfg_a3.output_pin_number, 17)
        self.assertEqual(len(cfg_a3.inputs), 17)
        self.assertNotIn("A3", cfg_a3.inputs)

        cfg_d13 = cfg.with_output_pin("D13")
        self.assertEqual(cfg_d13.output_pin, "D13")
        self.assertEqual(len(cfg_d13.inputs), 17)
        self.assertNotIn("D13", cfg_d13.inputs)

        for disallowed_out in ("A0", "A1"):
            with self.assertRaises(ValueError):
                load_bench_config(BENCH_CONFIG_PATH, output_pin_override=disallowed_out)
            with self.assertRaises(ValueError):
                cfg.with_output_pin(disallowed_out)


class TestNanoSerialDriver(unittest.TestCase):
    def test_handshake_configure_execute_and_safe(self):
        fake = FakeSerialPort()
        default_inputs = [parse_arduino_pin(p) for p in ALL_NANO_PINS if p != "D10"]
        driver = NanoSerialDriver(
            port="/dev/ttyUSB0",
            boot_delay_s=0.0,
            input_pins=default_inputs,
            output_pin=10,
            serial_device=fake,
        )
        driver.connect()
        self.assertTrue(driver.is_connected())
        self.assertEqual(fake.configured_input_pins, default_inputs)
        self.assertEqual(fake.configured_output_pin, 10)

        # Dynamically switch testing/output pin from D10 (10) to D13 (13)
        d13_inputs = [parse_arduino_pin(p) for p in ALL_NANO_PINS if p != "D13"]
        driver.configure_pins(d13_inputs, 13)
        self.assertEqual(fake.configured_input_pins, d13_inputs)
        self.assertEqual(fake.configured_output_pin, 13)

        # Failing point inside Option A box
        fail_reply = driver.execute_test(1, [100] * 17, 250)
        self.assertFalse(fail_reply.passed)
        self.assertFalse(fail_reply.output_active)
        self.assertFalse(fail_reply.output_working)
        self.assertEqual(fail_reply.input_working, [True] * 17)

        # Passing point outside box
        pass_reply = driver.execute_test(2, [10] + [100] * 16, 250)
        self.assertTrue(pass_reply.passed)
        self.assertTrue(pass_reply.output_active)
        self.assertTrue(pass_reply.output_working)

        driver.close()
        self.assertIn("SAFE", fake.written)
        self.assertFalse(driver.is_connected())

    def test_protocol_errors_raise_nano_protocol_error(self):
        vals = ",".join(["1"] * 17)
        in_bits = ",".join(["1"] * 17)
        fake = FakeSerialPort(
            custom_replies={
                f"T,10,17,{vals},100": [f"R,999,P,{in_bits},1,1\n".encode("ascii")],
                f"T,11,17,{vals},100": [b"ERR,VALUE\n"],
                f"T,12,17,{vals},100": [b"GARBAGE\n"],
            }
        )
        driver = NanoSerialDriver(boot_delay_s=0.0, serial_device=fake)
        driver.connect()
        with self.assertRaises(NanoProtocolError):
            driver.execute_test(10, [1] * 17, 100)
        with self.assertRaises(NanoProtocolError):
            driver.execute_test(11, [1] * 17, 100)
        with self.assertRaises(NanoProtocolError):
            driver.execute_test(12, [1] * 17, 100)


class TestRaspberryPiBridgeAPI(unittest.TestCase):
    def _poll_result(self, client: TestClient, campaign_id: str, exp_id: int) -> dict:
        deadline = time.monotonic() + 3.0
        while time.monotonic() < deadline:
            resp = client.get(
                "/api/results",
                params={"campaign_id": campaign_id, "experiment_id": exp_id},
            )
            self.assertEqual(resp.status_code, 200)
            payload = resp.json()
            items = payload["items"]
            if items and items[0]["status"] != "RUNNING":
                return payload
            time.sleep(0.01)
        self.fail(f"Timed out waiting for test {exp_id}")

    def test_reconfigure_output_pin_post_and_get_results(self):
        cfg = load_bench_config(BENCH_CONFIG_PATH)
        driver = MockNanoDriver(
            step_delay_s=0.0,
            connected=True,
            input_pins=cfg.input_pin_numbers,
            output_pin=cfg.output_pin_number,
        )
        app = create_pi_app(cfg, driver)

        with TestClient(app) as client:
            for disallowed in ("A0", "A1"):
                bad_cfg = client.post("/api/config", json={"output_pin": disallowed})
                self.assertEqual(bad_cfg.status_code, 400)

            reconf = client.post("/api/config", json={"output_pin": "A3"})
            self.assertEqual(reconf.status_code, 200)
            rc_body = reconf.json()
            self.assertTrue(rc_body["ok"])
            self.assertEqual(rc_body["output_pin"], "A3")
            self.assertEqual(len(rc_body["input_pins"]), 17)
            self.assertNotIn("A3", rc_body["input_pins"])
            self.assertNotIn("A0", rc_body["input_pins"])
            self.assertNotIn("A1", rc_body["input_pins"])

            input_pins = rc_body["input_pins"]
            step = 3.3 / 255.0

            # Submit a failing test inside Option A box
            resp = client.post(
                "/api/tests",
                json={
                    "campaign_id": "c1",
                    "experiment_id": 1,
                    "phase": "discovery",
                    "inputs": {pin: 100 * step for pin in input_pins},
                },
            )
            self.assertEqual(resp.status_code, 202)
            body = resp.json()
            self.assertTrue(body["accepted"])
            self.assertEqual(len(body["applied_inputs"]), 17)
            self.assertEqual(body["applied_inputs"][0]["pin"], "D2")

            payload = self._poll_result(client, "c1", 1)
            item = payload["items"][0]
            self.assertEqual(item["verdict"], "FAIL")
            self.assertFalse(item["passed"])
            self.assertEqual(item["metrics"]["output_working"], 0)
            self.assertEqual(len(item["channels"]), 18)
            out_ch = item["channels"][17]
            self.assertEqual(out_ch["pin"], "A3")
            self.assertFalse(out_ch["active"])
            self.assertFalse(out_ch["working"])

            # Submit passing test
            resp2 = client.post(
                "/api/tests",
                json={
                    "campaign_id": "c1",
                    "experiment_id": 2,
                    "inputs": {pin: 0.0 for pin in input_pins},
                },
            )
            self.assertEqual(resp2.status_code, 202)
            self._poll_result(client, "c1", 2)

            # Incremental polling with since_id
            inc = client.get("/api/results", params={"campaign_id": "c1", "since_id": 1})
            self.assertEqual(inc.status_code, 200)
            inc_data = inc.json()
            self.assertEqual(inc_data["count"], 1)
            self.assertEqual(inc_data["items"][0]["experiment_id"], 2)
            self.assertEqual(inc_data["live_state"]["channels"][17]["pin"], "A3")
            self.assertTrue(inc_data["live_state"]["channels"][17]["active"])
            self.assertTrue(inc_data["live_state"]["channels"][17]["working"])

            # Duplicate ID rejected (409) and out-of-range rejected (400)
            dup = client.post(
                "/api/tests",
                json={
                    "campaign_id": "c1",
                    "experiment_id": 2,
                    "inputs": {pin: 0.0 for pin in input_pins},
                },
            )
            self.assertEqual(dup.status_code, 409)

            bad_inputs = {pin: 0.0 for pin in input_pins}
            bad_inputs[input_pins[0]] = 5.0
            bad = client.post(
                "/api/tests",
                json={
                    "campaign_id": "c1",
                    "experiment_id": 3,
                    "inputs": bad_inputs,
                },
            )
            self.assertEqual(bad.status_code, 400)


class TestEndToEndBackendToPiToMockNano(unittest.TestCase):
    def _make_wired_apps(self, step_delay_s: float = 0.0):
        pi_cfg = load_bench_config(BENCH_CONFIG_PATH)
        driver = MockNanoDriver(
            step_delay_s=step_delay_s,
            connected=True,
            input_pins=pi_cfg.input_pin_numbers,
            output_pin=pi_cfg.output_pin_number,
        )
        pi_app = create_pi_app(pi_cfg, driver)

        def client_factory(base_url: str) -> httpx.Client:
            return TestClient(pi_app)

        settings = BackendSettings(
            pi_url="http://pi.local:8001",
            poll_interval_s=0.005,
            request_timeout_s=10.0,
        )
        backend_app = create_backend_app(settings=settings, pi_http_client_factory=client_factory)
        return backend_app, pi_app, driver

    def test_e2e_tpe_campaign_localizes_17d_nano_fault_box(self):
        backend_app, _, driver = self._make_wired_apps(step_delay_s=0.0)
        with TestClient(backend_app) as client:
            health = client.get("/api/health")
            self.assertEqual(health.status_code, 200)
            hjson = health.json()
            self.assertTrue(hjson["pi_reachable"])
            self.assertTrue(hjson["device_connected"])
            self.assertEqual(len(hjson["all_pins"]), 18)
            self.assertNotIn("A0", hjson["all_pins"])
            self.assertNotIn("A1", hjson["all_pins"])
            self.assertEqual(hjson["output_pin"], "D10")
            self.assertEqual(len(hjson["input_pins"]), 17)

            contracts = client.get("/api/contracts")
            self.assertEqual(contracts.status_code, 200)
            ids = [c["contract_id"] for c in contracts.json()["items"]]
            self.assertIn("nano_18pin_v1", ids)

            bad_cfg = client.post("/api/bench/config", json={"output_pin": "A0"})
            self.assertEqual(bad_cfg.status_code, 400)

            reconf = client.post("/api/bench/config", json={"output_pin": "D13"})
            self.assertEqual(reconf.status_code, 200)
            self.assertEqual(reconf.json()["output_pin"], "D13")

            start = client.post(
                "/api/campaigns",
                json={
                    "contract_path": "contracts/nano_18pin.yaml",
                    "output_pin": "D13",
                    "planner": "tpe",
                    "budget": 100,
                    "seed": 42,
                    "single_region": True,
                    "localize_pin_ranges": True,
                    "mode": "pi",
                    "settle_ms": 0,
                },
            )
            self.assertEqual(start.status_code, 202)
            self.assertEqual(start.json()["algorithm"], "sutej2_tpe")
            self.assertEqual(start.json()["output_pin"], "D13")
            self.assertEqual(len(start.json()["input_pins"]), 17)
            self.assertNotIn("D13", start.json()["input_pins"])
            campaign_id = start.json()["campaign_id"]

            deadline = time.monotonic() + 20.0
            summary = None
            while time.monotonic() < deadline:
                resp = client.get(f"/api/campaigns/{campaign_id}")
                self.assertEqual(resp.status_code, 200)
                summary = resp.json()
                if summary["status"] in ("completed", "failed", "stopped"):
                    break
                time.sleep(0.02)

            self.assertIsNotNone(summary)
            self.assertEqual(summary["status"], "completed", msg=summary.get("error"))
            self.assertEqual(summary["algorithm"], "sutej2_tpe")
            self.assertEqual(summary["output_pin"], "D13")
            self.assertEqual(summary["experiments_to_first_failure"], 53)
            self.assertEqual(summary["discovery_tests"], 53)
            self.assertEqual(len(summary["discovery_failures"]), 1)
            self.assertEqual(len(summary["localized_regions"]), 1)

            region = summary["localized_regions"][0]
            self.assertNotIn("D13", region)
            expected_inputs = [p for p in ALL_NANO_PINS if p != "D13"]
            self.assertEqual(set(region.keys()), set(expected_inputs))
            for pin in expected_inputs:
                self.assertEqual(
                    region[pin]["pwm_codes"],
                    [DEFAULT_OPTION_A_LOW, DEFAULT_OPTION_A_HIGH],
                )

            results_resp = client.get(f"/api/campaigns/{campaign_id}/results")
            self.assertEqual(results_resp.status_code, 200)
            res_body = results_resp.json()
            self.assertEqual(res_body["count"], summary["experiments_executed"])
            stream_ids = [item["experiment_id"] for item in res_body["items"]]
            self.assertEqual(stream_ids, list(range(1, summary["experiments_executed"] + 1)))
            for item in res_body["items"]:
                self.assertEqual(len(item["channels"]), 18)
                self.assertEqual(item["channels"][-1]["pin"], "D13")
            self.assertIsNotNone(res_body["live_state"])
            self.assertEqual(len(res_body["live_state"]["channels"]), 18)
            self.assertEqual(res_body["live_state"]["channels"][-1]["pin"], "D13")
            self.assertGreater(len(driver.history), 50)

            live = client.get("/api/live")
            self.assertEqual(live.status_code, 200)
            self.assertTrue(live.json()["device_connected"])

    def test_e2e_optional_confirmation_replays(self):
        backend_app, _, _ = self._make_wired_apps(step_delay_s=0.0)
        with TestClient(backend_app) as client:
            start = client.post(
                "/api/campaigns",
                json={
                    "contract_path": "contracts/nano_18pin.yaml",
                    "planner": "tpe",
                    "budget": 100,
                    "seed": 42,
                    "localize_pin_ranges": True,
                    "confirmation_replays": 2,
                    "mode": "pi",
                    "settle_ms": 0,
                },
            )
            self.assertEqual(start.status_code, 202)
            campaign_id = start.json()["campaign_id"]

            deadline = time.monotonic() + 20.0
            summary = None
            while time.monotonic() < deadline:
                summary = client.get(f"/api/campaigns/{campaign_id}").json()
                if summary["status"] in ("completed", "failed", "stopped"):
                    break
                time.sleep(0.02)

            self.assertIsNotNone(summary)
            self.assertEqual(summary["status"], "completed", msg=summary.get("error"))
            self.assertEqual(summary["discovery_tests"], 53)
            self.assertEqual(summary["confirmed_failures"], 2)
            self.assertEqual(summary["reproduction_rate"], 1.0)
            self.assertEqual(len(summary["localized_regions"]), 1)

    def test_manual_test_and_campaign_stop(self):
        backend_app, _, _ = self._make_wired_apps(step_delay_s=0.02)
        with TestClient(backend_app) as client:
            manual_inputs = {pin: 0.0 for pin in ALL_NANO_PINS if pin != "D10"}
            manual = client.post(
                "/api/manual-test",
                json={
                    "contract_path": "contracts/nano_18pin.yaml",
                    "output_pin": "D10",
                    "inputs": manual_inputs,
                    "settle_ms": 0,
                },
            )
            self.assertEqual(manual.status_code, 200)
            mdata = manual.json()
            self.assertEqual(mdata["outcome"], "PASS")
            self.assertTrue(mdata["passed"])
            self.assertEqual(len(mdata["channels"]), 18)
            self.assertEqual(mdata["channels"][-1]["pin"], "D10")

            start = client.post(
                "/api/campaigns",
                json={
                    "contract_path": "contracts/nano_18pin.yaml",
                    "planner": "random",
                    "budget": 200,
                    "seed": 7,
                    "single_region": False,
                    "localize_pin_ranges": True,
                    "confirmation_replays": 1,
                    "mode": "pi",
                    "settle_ms": 0,
                },
            )
            self.assertEqual(start.status_code, 202)
            cid = start.json()["campaign_id"]

            stop = client.post(f"/api/campaigns/{cid}/stop")
            self.assertEqual(stop.status_code, 200)
            self.assertIn(stop.json()["status"], ("stopping", "stopped", "completed"))

            deadline = time.monotonic() + 5.0
            final_status = None
            while time.monotonic() < deadline:
                cur = client.get(f"/api/campaigns/{cid}").json()
                if cur["status"] in ("stopped", "completed"):
                    final_status = cur["status"]
                    break
                time.sleep(0.02)
            self.assertIn(final_status, ("stopped", "completed"))


class _NDimBoxExecutor(ExperimentExecutor):
    def __init__(self, pin_count: int, low_code: int, high_code: int):
        self.pin_count = pin_count
        self.low_code = low_code
        self.high_code = high_code
        self.step = VOLTAGE_MAX / CODE_MAX

    def get_name(self) -> str:
        return f"NDimBoxExecutor({self.pin_count})"

    def execute(self, config: ExperimentConfig) -> ExecutionResult:
        codes = [
            int(round(float(config.parameters[f"pin{i + 1}"]) / self.step))
            for i in range(self.pin_count)
        ]
        failed = all(self.low_code <= c <= self.high_code for c in codes)
        return ExecutionResult(
            experiment_id=config.experiment_id,
            status=ExecutionStatus.COMPLETED,
            results={"output_working": 0 if failed else 1},
        )


def _make_n_pin_contract(pin_count: int) -> ExperimentContract:
    step = VOLTAGE_MAX / CODE_MAX
    return ExperimentContract(
        contract_id=f"nano_{pin_count}pin_test",
        version="1.0",
        name=f"{pin_count}-pin synthetic fault contract",
        parameters=[
            ParameterDef(
                name=f"pin{i + 1}",
                param_type=ParamType.CONTINUOUS,
                low=0.0,
                high=VOLTAGE_MAX,
                step=step,
            )
            for i in range(pin_count)
        ],
        requirements=[
            FunctionalRequirement(
                name="output_functional",
                metric="output_working",
                operator=">=",
                threshold=1,
                is_primary=True,
            )
        ],
        safety_limits=[
            SafetyLimit(parameter=f"pin{i + 1}", min_value=0.0, max_value=VOLTAGE_MAX)
            for i in range(pin_count)
        ],
        required_measurements=["output_working"],
        budget=1000,
    )


class TestSutej2HighDimensionalSearch(unittest.TestCase):
    def test_recovers_exact_sutej2_box_at_10_and_20_dimensions(self):
        low_code = volts_to_code(0.3)
        high_code = volts_to_code(3.0)
        step = VOLTAGE_MAX / CODE_MAX

        for pin_count in (10, 20):
            with self.subTest(pin_count=pin_count):
                contract = _make_n_pin_contract(pin_count)
                executor = _NDimBoxExecutor(pin_count, low_code, high_code)
                result = run_sutej2_search(
                    contract=contract,
                    executor=executor,
                    campaign_id=f"sutej2_{pin_count}d",
                    planner_type="tpe",
                    budget=1000,
                    seed=42,
                    localize_pin_ranges=True,
                )
                self.assertEqual(result.status, "completed")
                self.assertIsNotNone(result.experiments_to_first_failure)
                self.assertEqual(len(result.localized_regions), 1)
                region = result.localized_regions[0]
                for i in range(pin_count):
                    lo_v, hi_v = region[f"pin{i + 1}"]
                    self.assertEqual(
                        (int(round(lo_v / step)), int(round(hi_v / step))),
                        (low_code, high_code),
                    )


if __name__ == "__main__":
    unittest.main(verbosity=2)

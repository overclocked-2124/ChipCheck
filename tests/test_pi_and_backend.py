"""Tests for the 5-LED Nano contract, Pi bridge, serial driver, and FastAPI backend."""

from __future__ import annotations

import os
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
    MockNanoDriver,
    NanoProtocolError,
    NanoSerialDriver,
    load_bench_config,
    parse_arduino_pin,
)
from raspberry_code.pi_server import create_app as create_pi_app

REPO_ROOT = Path(__file__).resolve().parent.parent
CONTRACT_5LED = REPO_ROOT / "contracts" / "nano_5led.yaml"
BENCH_CONFIG_PATH = REPO_ROOT / "raspberry_code" / "bench_config.json"


class FakeSerialPort:
    """In-memory fake pyserial device simulating Nano5LedFaultController.ino."""

    def __init__(self, custom_replies: dict[str, list[bytes]] | None = None):
        self.is_open = True
        self.written: list[str] = []
        self._rx_lines: list[bytes] = []
        self._custom_replies = custom_replies or {}
        self.configured_pins: list[int] | None = None

    def reset_input_buffer(self) -> None:
        self._rx_lines.clear()

    def write(self, data: bytes) -> int:
        line = data.decode("ascii").strip()
        self.written.append(line)
        if line in self._custom_replies:
            self._rx_lines.extend(self._custom_replies[line])
            return len(data)
        if line == "H":
            self._rx_lines.append(b"READY,NANO_5LED_V1\n")
        elif line.startswith("CFG,"):
            parts = line.split(",")[1:]
            self.configured_pins = [int(p) for p in parts]
            self._rx_lines.append(f"CFG_OK,{','.join(parts)}\n".encode("ascii"))
        elif line.startswith("T,"):
            parts = line.split(",")
            exp_id = int(parts[1])
            pwms = [int(x) for x in parts[2:6]]
            failed = all(
                lo <= v <= hi
                for v, (lo, hi) in zip(pwms, [(62, 193), (78, 216), (39, 193), (54, 185)])
            )
            out_bit = "0" if failed else "1"
            verdict = "F" if failed else "P"
            self._rx_lines.append(
                f"R,{exp_id},{verdict},1,1,1,1,{out_bit},{out_bit}\n".encode("ascii")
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
    def test_nano_5led_contract_valid(self):
        contract = load_contract(CONTRACT_5LED)
        errors = validate_contract(contract)
        self.assertEqual(errors, [])
        self.assertEqual(contract.contract_id, "nano_5led_v1")
        self.assertEqual([p.name for p in contract.parameters], ["led1", "led2", "led3", "led4"])
        self.assertEqual(contract.required_measurements, ["output_working"])

    def test_parse_arduino_pin_and_bench_config_overrides(self):
        self.assertEqual(parse_arduino_pin("D3"), 3)
        self.assertEqual(parse_arduino_pin("d11"), 11)
        self.assertEqual(parse_arduino_pin("A0"), 14)
        self.assertEqual(parse_arduino_pin(10), 10)
        with self.assertRaises(ValueError):
            parse_arduino_pin(0)
        with self.assertRaises(ValueError):
            parse_arduino_pin("D1")

        cfg = load_bench_config(
            BENCH_CONFIG_PATH,
            pin_overrides={"led1": "D11", "out_led": "A0"},
        )
        self.assertEqual(cfg.inputs["led1"].pin, "D11")
        self.assertEqual(cfg.inputs["led1"].pin_number, 11)
        self.assertEqual(cfg.outputs["out_led"].pin, "A0")
        self.assertEqual(cfg.outputs["out_led"].pin_number, 14)

        with self.assertRaises(ValueError):
            load_bench_config(BENCH_CONFIG_PATH, pin_overrides={"led1": "D5"})


class TestNanoSerialDriver(unittest.TestCase):
    def test_handshake_configure_execute_and_safe(self):
        fake = FakeSerialPort()
        driver = NanoSerialDriver(
            port="/dev/ttyUSB0",
            boot_delay_s=0.0,
            input_pins=[11, 5, 6, 9],
            output_pin=14,
            serial_device=fake,
        )
        driver.connect()
        self.assertTrue(driver.is_connected())
        self.assertEqual(fake.configured_pins, [11, 5, 6, 9, 14])

        # Failing point inside Option A box
        fail_reply = driver.execute_test(1, [100, 100, 100, 100], 250)
        self.assertFalse(fail_reply.passed)
        self.assertFalse(fail_reply.output_active)
        self.assertFalse(fail_reply.output_working)
        self.assertEqual(fail_reply.input_working, [True, True, True, True])

        # Passing point outside box
        pass_reply = driver.execute_test(2, [10, 10, 10, 10], 250)
        self.assertTrue(pass_reply.passed)
        self.assertTrue(pass_reply.output_active)
        self.assertTrue(pass_reply.output_working)

        driver.close()
        self.assertIn("SAFE", fake.written)
        self.assertFalse(driver.is_connected())

    def test_protocol_errors_raise_nano_protocol_error(self):
        fake = FakeSerialPort(
            custom_replies={
                "T,10,1,2,3,4,100": [b"R,999,P,1,1,1,1,1,1\n"],
                "T,11,1,2,3,4,100": [b"ERR,VALUE\n"],
                "T,12,1,2,3,4,100": [b"GARBAGE\n"],
            }
        )
        driver = NanoSerialDriver(boot_delay_s=0.0, serial_device=fake)
        driver.connect()
        with self.assertRaises(NanoProtocolError):
            driver.execute_test(10, [1, 2, 3, 4], 100)
        with self.assertRaises(NanoProtocolError):
            driver.execute_test(11, [1, 2, 3, 4], 100)
        with self.assertRaises(NanoProtocolError):
            driver.execute_test(12, [1, 2, 3, 4], 100)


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

    def test_custom_pins_post_and_get_results(self):
        cfg = load_bench_config(
            BENCH_CONFIG_PATH,
            pin_overrides={"led1": "D11", "out_led": "A0"},
        )
        driver = MockNanoDriver(
            step_delay_s=0.0,
            connected=True,
            input_pins=cfg.input_pin_numbers,
            output_pin=cfg.output_pin_number,
        )
        app = create_pi_app(cfg, driver)

        with TestClient(app) as client:
            step = 3.3 / 255.0
            # Submit a failing test inside Option A box
            resp = client.post(
                "/api/tests",
                json={
                    "campaign_id": "c1",
                    "experiment_id": 1,
                    "phase": "discovery",
                    "inputs": {
                        "led1": 100 * step,
                        "led2": 100 * step,
                        "led3": 100 * step,
                        "led4": 100 * step,
                    },
                },
            )
            self.assertEqual(resp.status_code, 202)
            body = resp.json()
            self.assertTrue(body["accepted"])
            self.assertEqual(body["applied_inputs"][0]["pin"], "D11")

            payload = self._poll_result(client, "c1", 1)
            item = payload["items"][0]
            self.assertEqual(item["verdict"], "FAIL")
            self.assertFalse(item["passed"])
            self.assertEqual(item["metrics"]["output_working"], 0)
            self.assertEqual(len(item["channels"]), 5)
            out_ch = item["channels"][4]
            self.assertEqual(out_ch["pin"], "A0")
            self.assertFalse(out_ch["active"])
            self.assertFalse(out_ch["working"])

            # Submit passing test
            resp2 = client.post(
                "/api/tests",
                json={
                    "campaign_id": "c1",
                    "experiment_id": 2,
                    "inputs": {"led1": 0.0, "led2": 0.0, "led3": 0.0, "led4": 0.0},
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
            self.assertTrue(inc_data["live_state"]["channels"][4]["active"])
            self.assertTrue(inc_data["live_state"]["channels"][4]["working"])

            # Duplicate ID rejected (409) and out-of-range rejected (400)
            dup = client.post(
                "/api/tests",
                json={
                    "campaign_id": "c1",
                    "experiment_id": 2,
                    "inputs": {"led1": 0.0, "led2": 0.0, "led3": 0.0, "led4": 0.0},
                },
            )
            self.assertEqual(dup.status_code, 409)

            bad = client.post(
                "/api/tests",
                json={
                    "campaign_id": "c1",
                    "experiment_id": 3,
                    "inputs": {"led1": 5.0, "led2": 0.0, "led3": 0.0, "led4": 0.0},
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

    def test_e2e_tpe_campaign_localizes_4d_nano_fault_box(self):
        backend_app, _, driver = self._make_wired_apps(step_delay_s=0.0)
        with TestClient(backend_app) as client:
            health = client.get("/api/health")
            self.assertEqual(health.status_code, 200)
            self.assertTrue(health.json()["pi_reachable"])
            self.assertTrue(health.json()["device_connected"])

            contracts = client.get("/api/contracts")
            self.assertEqual(contracts.status_code, 200)
            ids = [c["contract_id"] for c in contracts.json()["items"]]
            self.assertIn("nano_5led_v1", ids)

            start = client.post(
                "/api/campaigns",
                json={
                    "contract_path": "contracts/nano_5led.yaml",
                    "planner": "tpe",
                    "budget": 60,
                    "seed": 42,
                    "single_region": True,
                    "localize_pin_ranges": True,
                    "mode": "pi",
                    "settle_ms": 0,
                },
            )
            self.assertEqual(start.status_code, 202)
            self.assertEqual(start.json()["algorithm"], "sutej2_tpe")
            campaign_id = start.json()["campaign_id"]

            deadline = time.monotonic() + 15.0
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
            self.assertEqual(summary["experiments_to_first_failure"], 5)
            self.assertEqual(summary["discovery_tests"], 5)
            self.assertEqual(len(summary["discovery_failures"]), 1)
            self.assertEqual(len(summary["localized_regions"]), 1)

            region = summary["localized_regions"][0]
            self.assertEqual(region["led1"]["pwm_codes"], [62, 193])
            self.assertEqual(region["led2"]["pwm_codes"], [78, 216])
            self.assertEqual(region["led3"]["pwm_codes"], [39, 193])
            self.assertEqual(region["led4"]["pwm_codes"], [54, 185])

            results_resp = client.get(f"/api/campaigns/{campaign_id}/results")
            self.assertEqual(results_resp.status_code, 200)
            res_body = results_resp.json()
            self.assertEqual(res_body["count"], summary["experiments_executed"])
            stream_ids = [item["experiment_id"] for item in res_body["items"]]
            self.assertEqual(stream_ids, list(range(1, summary["experiments_executed"] + 1)))
            for item in res_body["items"]:
                self.assertEqual(len(item["channels"]), 5)
            self.assertIsNotNone(res_body["live_state"])
            self.assertEqual(len(res_body["live_state"]["channels"]), 5)
            self.assertGreater(len(driver.history), 10)

            live = client.get("/api/live")
            self.assertEqual(live.status_code, 200)
            self.assertTrue(live.json()["device_connected"])

    def test_e2e_optional_confirmation_replays(self):
        backend_app, _, _ = self._make_wired_apps(step_delay_s=0.0)
        with TestClient(backend_app) as client:
            start = client.post(
                "/api/campaigns",
                json={
                    "contract_path": "contracts/nano_5led.yaml",
                    "planner": "tpe",
                    "budget": 60,
                    "seed": 42,
                    "localize_pin_ranges": True,
                    "confirmation_replays": 2,
                    "mode": "pi",
                    "settle_ms": 0,
                },
            )
            self.assertEqual(start.status_code, 202)
            campaign_id = start.json()["campaign_id"]

            deadline = time.monotonic() + 15.0
            summary = None
            while time.monotonic() < deadline:
                summary = client.get(f"/api/campaigns/{campaign_id}").json()
                if summary["status"] in ("completed", "failed", "stopped"):
                    break
                time.sleep(0.02)

            self.assertIsNotNone(summary)
            self.assertEqual(summary["status"], "completed", msg=summary.get("error"))
            self.assertEqual(summary["discovery_tests"], 5)
            self.assertEqual(summary["confirmed_failures"], 2)
            self.assertEqual(summary["reproduction_rate"], 1.0)
            self.assertEqual(len(summary["localized_regions"]), 1)

    def test_manual_test_and_campaign_stop(self):
        backend_app, _, _ = self._make_wired_apps(step_delay_s=0.02)
        with TestClient(backend_app) as client:
            manual = client.post(
                "/api/manual-test",
                json={
                    "inputs": {"led1": 0.0, "led2": 0.0, "led3": 0.0, "led4": 0.0},
                    "settle_ms": 0,
                },
            )
            self.assertEqual(manual.status_code, 200)
            mdata = manual.json()
            self.assertEqual(mdata["outcome"], "PASS")
            self.assertTrue(mdata["passed"])
            self.assertEqual(len(mdata["channels"]), 5)

            start = client.post(
                "/api/campaigns",
                json={
                    "contract_path": "contracts/nano_5led.yaml",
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

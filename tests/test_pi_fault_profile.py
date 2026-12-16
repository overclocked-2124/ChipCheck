"""Pi bridge side of the fault-profile contract (nano_driver.py and pi_server.py)."""

from __future__ import annotations

import json
import time
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from raspberry_code.fault_profile import (
    DEFAULT_PROFILE,
    FIRMWARE_ID,
    PRESETS,
    FaultProfile,
    FirmwareModel,
)
from raspberry_code.nano_driver import (
    ALL_NANO_PINS,
    MockNanoDriver,
    NanoProtocolError,
    NanoSerialDriver,
    load_bench_config,
    parse_arduino_pin,
)
from raspberry_code.pi_server import create_app as create_pi_app

REPO_ROOT = Path(__file__).resolve().parent.parent
GOLDEN = json.loads((REPO_ROOT / "tests" / "fixtures" / "fault_golden.json").read_text())
BENCH_CONFIG_PATH = REPO_ROOT / "raspberry_code" / "bench_config.json"
STEP = 3.3 / 255.0


class FirmwareBackedSerial:
    """Fake pyserial device whose firmware is FirmwareModel (optionally degraded)."""

    def __init__(self, firmware_id: str = FIRMWARE_ID, wrong_digest: bool = False):
        self.is_open = True
        self.model = FirmwareModel()
        self.firmware_id = firmware_id
        self.wrong_digest = wrong_digest
        self.written: list[str] = []
        self._rx: list[bytes] = []

    def reboot(self) -> None:
        self.model = FirmwareModel()
        self._rx.clear()

    def reset_input_buffer(self) -> None:
        self._rx.clear()

    def write(self, data: bytes) -> int:
        line = data.decode("ascii").strip()
        self.written.append(line)
        self._rx.append((self._reply(line) + "\n").encode("ascii"))
        return len(data)

    def _reply(self, line: str) -> str:
        v1 = self.firmware_id != FIRMWARE_ID
        if line == "H":
            return f"READY,{self.firmware_id}"
        if v1 and (line == "CAP" or line.startswith("FLT,")):
            return "ERR,FORMAT"
        reply = self.model.handle_line(line)
        if self.wrong_digest and reply.startswith("FLT_STATE,"):
            head, _, digest = reply.rpartition(",")
            reply = f"{head},{'0' if digest[0] != '0' else '1'}{digest[1:]}"
        return reply

    def flush(self) -> None:
        pass

    def readline(self) -> bytes:
        return self._rx.pop(0) if self._rx else b""

    def close(self) -> None:
        self.is_open = False


def _serial_driver(fake: FirmwareBackedSerial) -> NanoSerialDriver:
    return NanoSerialDriver(boot_delay_s=0.0, serial_device=fake, serial_timeout_s=0.01)


def _profile(entry: dict) -> FaultProfile:
    return FaultProfile.from_dict(entry["profile"])


class TestMockDriverGolden(unittest.TestCase):
    def test_every_golden_profile_case_in_order(self):
        for name, entry in GOLDEN["profiles"].items():
            with self.subTest(profile=name):
                driver = MockNanoDriver()
                profile = _profile(entry)
                self.assertEqual(driver.configure_fault_profile(profile), entry["digest"])
                self.assertEqual(driver.get_fault_state(), entry["state_line"])
                self.assertTrue(driver.fault_synced)
                for i, case in enumerate(entry["cases"]):
                    reply = driver.execute_test(i, case["codes"], 0)
                    self.assertEqual(reply.passed, not case["fails"], f"{name} case {i} {case['codes']}")

    def test_golden_sessions_through_the_mock_model(self):
        for name, lines in GOLDEN["sessions"].items():
            with self.subTest(session=name):
                model = MockNanoDriver().model
                for step in lines:
                    self.assertEqual(model.handle_line(step["send"]), step["expect"], f"{name}: {step['send']}")

    def test_legacy_fault_boxes_path_is_unchanged(self):
        boxes = (((62, 193), (78, 216), (39, 193), (54, 185)),)
        driver = MockNanoDriver(fault_boxes=boxes, input_pins=[3, 5, 6, 9], output_pin=10)
        self.assertFalse(driver.execute_test(1, [100, 100, 100, 100], 0).passed)
        self.assertTrue(driver.execute_test(2, [10, 100, 100, 100], 0).passed)
        self.assertEqual(driver.execute_test(3, [100, 100, 100, 100], 0).raw_line, "R,3,F,1,1,1,1,0,0")

    def test_constructor_fault_profile_and_capabilities(self):
        driver = MockNanoDriver(fault_profile=PRESETS["S5"])
        self.assertEqual(driver.get_fault_state(), PRESETS["S5"].expected_state_line())
        self.assertTrue(driver.execute_test(1, [128] * 17, 0).passed)
        caps = driver.capabilities()
        self.assertEqual(caps["board"], "MOCK")
        self.assertEqual(len(caps["pins"]), 18)
        self.assertEqual(caps["pins"]["D2"], "P")

    def test_pin_conflict_surfaces_as_protocol_error(self):
        driver = MockNanoDriver(fault_profile=PRESETS["S1"])
        inputs = [parse_arduino_pin(p) for p in ALL_NANO_PINS if p != "D3"]
        with self.assertRaises(NanoProtocolError) as ctx:
            driver.configure_pins(inputs, parse_arduino_pin("D3"))
        self.assertIn("ERR,FLT_PIN_CONFLICT", str(ctx.exception))
        driver.reset_fault_profile()
        driver.configure_pins(inputs, parse_arduino_pin("D3"))


class TestSerialDriverFaultProfile(unittest.TestCase):
    def test_apply_every_preset_and_golden_profile(self):
        for name, entry in GOLDEN["profiles"].items():
            with self.subTest(profile=name):
                fake = FirmwareBackedSerial()
                driver = _serial_driver(fake)
                driver.connect()
                self.assertTrue(driver.fault_synced)
                profile = _profile(entry)
                self.assertEqual(driver.configure_fault_profile(profile), entry["digest"])
                self.assertEqual(driver.get_fault_state(), entry["state_line"])
                for cmd in entry["wire"]:
                    self.assertIn(cmd, fake.written)
                self.assertTrue(driver.fault_synced)
                for i, case in enumerate(entry["cases"][:40]):
                    self.assertEqual(driver.execute_test(i, case["codes"], 0).passed, not case["fails"])

    def test_reset_returns_default_digest(self):
        fake = FirmwareBackedSerial()
        driver = _serial_driver(fake)
        driver.connect()
        driver.configure_fault_profile(PRESETS["S2"])
        self.assertEqual(driver.reset_fault_profile(), DEFAULT_PROFILE.digest())
        self.assertEqual(driver.get_fault_state(), DEFAULT_PROFILE.expected_state_line())

    def test_connect_reads_capabilities(self):
        fake = FirmwareBackedSerial()
        driver = _serial_driver(fake)
        driver.connect()
        self.assertEqual(driver.capabilities()["board"], "MOCK")
        self.assertEqual(len(driver.capabilities()["pins"]), 18)

    def test_reconnect_reapplies_desired_profile(self):
        fake = FirmwareBackedSerial()
        driver = _serial_driver(fake)
        driver.connect()
        driver.configure_fault_profile(PRESETS["S4"])
        fake.reboot()  # Nano resets: back to DEFAULT
        self.assertEqual(fake.model.state_line(), DEFAULT_PROFILE.expected_state_line())
        driver.connect()
        self.assertTrue(driver.fault_synced)
        self.assertEqual(fake.model.state_line(), PRESETS["S4"].expected_state_line())
        # Noise PRNG restarted from the seed, matching a fresh application.
        fresh = MockNanoDriver(fault_profile=PRESETS["S4"])
        for i, case in enumerate(GOLDEN["profiles"]["S4"]["cases"][:60]):
            self.assertEqual(
                driver.execute_test(i, case["codes"], 0).passed,
                fresh.execute_test(i, case["codes"], 0).passed,
            )

    def test_v1_firmware_fails_closed_but_plain_tests_work(self):
        fake = FirmwareBackedSerial(firmware_id="NANO_18PIN_V1")
        driver = _serial_driver(fake)
        driver.connect()
        self.assertIsNone(driver.capabilities())
        self.assertTrue(driver.fault_synced)  # default behaviour is all V1 can do
        for call in (
            lambda: driver.configure_fault_profile(PRESETS["S1"]),
            driver.reset_fault_profile,
            driver.get_fault_state,
        ):
            with self.assertRaises(NanoProtocolError) as ctx:
                call()
            self.assertEqual(str(ctx.exception), "firmware does not support fault profiles")
        self.assertFalse(any(w.startswith("FLT,") for w in fake.written))
        self.assertFalse(driver.execute_test(1, [128] * 17, 0).passed)
        self.assertTrue(driver.execute_test(2, [0] * 17, 0).passed)

    def test_v1_reconnect_with_non_default_desired_profile_is_unsynced(self):
        fake = FirmwareBackedSerial(firmware_id="NANO_18PIN_V1")
        driver = _serial_driver(fake)
        driver._desired_profile = PRESETS["S1"]
        driver.connect()
        self.assertFalse(driver.fault_synced)

    def test_wrong_digest_leaves_unsynced(self):
        fake = FirmwareBackedSerial(wrong_digest=True)
        driver = _serial_driver(fake)
        driver.connect()
        with self.assertRaises(NanoProtocolError):
            driver.configure_fault_profile(PRESETS["S1"])
        self.assertFalse(driver.fault_synced)

    def test_nano_rejection_raises_and_unsyncs(self):
        fake = FirmwareBackedSerial()
        driver = _serial_driver(fake)
        driver.connect()
        out = driver._output_pin  # D10 is the output pin; the Nano must reject it
        bad = FaultProfile.from_dict({
            "mode": "sparse_box", "label": "", "linear": None, "noise": None,
            "boxes": [[{"pin": "D10", "lo": 1, "hi": 2}]],
        })
        self.assertEqual(out, 10)
        with self.assertRaises(NanoProtocolError) as ctx:
            driver.configure_fault_profile(bad)
        self.assertIn("ERR,BAD_FLT_PIN", str(ctx.exception))
        self.assertFalse(driver.fault_synced)

    def test_configure_pins_surfaces_flt_pin_conflict(self):
        fake = FirmwareBackedSerial()
        driver = _serial_driver(fake)
        driver.connect()
        driver.configure_fault_profile(PRESETS["S1"])
        inputs = [parse_arduino_pin(p) for p in ALL_NANO_PINS if p != "D3"]
        with self.assertRaises(NanoProtocolError) as ctx:
            driver.configure_pins(inputs, parse_arduino_pin("D3"))
        self.assertIn("ERR,FLT_PIN_CONFLICT", str(ctx.exception))

    def test_unexpected_ok_reply_is_an_error(self):
        fake = FirmwareBackedSerial()
        driver = _serial_driver(fake)
        driver.connect()
        original = fake._reply
        fake._reply = lambda line: "FLT_OK,BOX,2" if line.startswith("FLT,BOX") else original(line)
        with self.assertRaises(NanoProtocolError):
            driver.configure_fault_profile(PRESETS["S1"])


def _s1_json() -> dict:
    return PRESETS["S1"].to_dict()


class _Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class TestPiFaultEndpoints(unittest.TestCase):
    def setUp(self):
        self.cfg = load_bench_config(BENCH_CONFIG_PATH)
        self.clock = _Clock()

    def _driver(self, **kw) -> MockNanoDriver:
        return MockNanoDriver(
            connected=True,
            input_pins=self.cfg.input_pin_numbers,
            output_pin=self.cfg.output_pin_number,
            **kw,
        )

    def _app(self, driver=None):
        return create_pi_app(self.cfg, driver or self._driver(), clock=self.clock)

    @staticmethod
    def _test_body(campaign: str, exp: int, volts: float = 3.2, out: str = "D10") -> dict:
        return {"campaign_id": campaign, "experiment_id": exp, "inputs": {p: volts for p in ALL_NANO_PINS if p != out}}

    def _wait_idle(self, client: TestClient) -> None:
        deadline = time.monotonic() + 3.0
        while time.monotonic() < deadline:
            if client.get("/api/results").json()["active_experiment_id"] is None:
                return
            time.sleep(0.01)
        self.fail("test did not finish")

    def test_get_default_apply_readback_reset(self):
        with TestClient(self._app()) as client:
            body = client.get("/api/fault-profile").json()
            self.assertEqual(body["source"], "default")
            self.assertTrue(body["synced"])
            self.assertEqual(body["digest"], DEFAULT_PROFILE.digest())
            self.assertIsNone(body["error"])

            resp = client.post("/api/fault-profile", json=_s1_json())
            self.assertEqual(resp.status_code, 200, resp.text)
            applied = resp.json()
            self.assertEqual(applied["source"], "override")
            self.assertTrue(applied["synced"])
            self.assertEqual(applied["digest"], PRESETS["S1"].digest())
            self.assertEqual(applied["profile"], _s1_json())
            self.assertEqual(client.get("/api/fault-profile").json(), applied)

            # A test inside the S1 box now fails, one outside passes.
            inside = {p: 0.0 for p in ALL_NANO_PINS if p != "D10"}
            for pin, code in (("D3", 100), ("D7", 170), ("A4", 80)):
                inside[pin] = code * STEP
            resp = client.post("/api/tests", json={"campaign_id": "c", "experiment_id": 1, "inputs": inside})
            self.assertEqual(resp.status_code, 202, resp.text)
            self._wait_idle(client)
            self.assertEqual(client.get("/api/results", params={"campaign_id": "c"}).json()["items"][0]["verdict"], "FAIL")

            reset = client.delete("/api/fault-profile")
            self.assertEqual(reset.status_code, 200)
            self.assertEqual(reset.json()["source"], "default")
            self.assertEqual(reset.json()["digest"], DEFAULT_PROFILE.digest())

    def test_validation_errors_are_400(self):
        bad_pin = _s1_json()
        bad_pin["boxes"][0][0]["pin"] = "D10"  # the output pin
        unknown_pin = _s1_json()
        unknown_pin["boxes"][0][0]["pin"] = "A0"
        garbage_pin = _s1_json()
        garbage_pin["boxes"][0][0]["pin"] = "Dxx"
        bad_range = _s1_json()
        bad_range["boxes"][0][0].update(lo=200, hi=100)
        too_big = _s1_json()
        too_big["boxes"][0][0]["hi"] = 256
        bad_mode = {**_s1_json(), "mode": "bogus"}
        stray_noise = {**_s1_json(), "noise": {"edge_band": 1, "flip_pct": 1, "seed": 1}}
        dup = _s1_json()
        dup["boxes"][0][1]["pin"] = "D3"
        with TestClient(self._app()) as client:
            for name, body in {
                "output pin": bad_pin, "A0": unknown_pin, "garbage": garbage_pin, "range": bad_range,
                "gt255": too_big, "mode": bad_mode, "noise": stray_noise, "dup": dup,
            }.items():
                with self.subTest(case=name):
                    self.assertEqual(client.post("/api/fault-profile", json=body).status_code, 400)
            self.assertEqual(client.post("/api/fault-profile", json={"mode": "sparse_box", "boxes": "x"}).status_code, 400)
            # Nothing was applied.
            self.assertEqual(client.get("/api/fault-profile").json()["source"], "default")

    def test_409_while_a_test_is_running(self):
        with TestClient(self._app(self._driver(step_delay_s=0.4))) as client:
            self.assertEqual(client.post("/api/tests", json=self._test_body("c", 1)).status_code, 202)
            self.assertEqual(client.post("/api/fault-profile", json=_s1_json()).status_code, 409)
            self.assertEqual(client.delete("/api/fault-profile").status_code, 409)
            self._wait_idle(client)
            self.assertEqual(client.post("/api/fault-profile", json=_s1_json()).status_code, 200)

    def test_503_when_disconnected_and_502_on_nano_rejection(self):
        with TestClient(self._app(self._driver())) as client:
            client.app.state.driver.close()
            self.assertEqual(client.post("/api/fault-profile", json=_s1_json()).status_code, 503)
            self.assertEqual(client.delete("/api/fault-profile").status_code, 503)

        fake = FirmwareBackedSerial(firmware_id="NANO_18PIN_V1")
        driver = _serial_driver(fake)
        driver.connect()
        with TestClient(create_pi_app(self.cfg, driver, clock=self.clock)) as client:
            resp = client.post("/api/fault-profile", json=_s1_json())
            self.assertEqual(resp.status_code, 502)
            self.assertIn("firmware does not support fault profiles", resp.json()["detail"])
            self.assertEqual(client.delete("/api/fault-profile").status_code, 502)

    def test_unsynchronized_profile_blocks_tests_until_reapplied(self):
        fake = FirmwareBackedSerial(wrong_digest=True)
        driver = _serial_driver(fake)
        driver.connect()
        with TestClient(create_pi_app(self.cfg, driver, clock=self.clock)) as client:
            resp = client.post("/api/fault-profile", json=_s1_json())
            self.assertEqual(resp.status_code, 502)
            state = client.get("/api/fault-profile").json()
            self.assertFalse(state["synced"])
            self.assertTrue(state["error"])
            blocked = client.post("/api/tests", json=self._test_body("c", 1))
            self.assertEqual(blocked.status_code, 409)
            self.assertEqual(blocked.json()["detail"], "fault profile not synchronized")
            self.assertFalse(client.get("/api/results").json()["fault_status"]["synced"])

            fake.wrong_digest = False
            self.assertEqual(client.delete("/api/fault-profile").status_code, 200)
            self.assertTrue(client.get("/api/fault-profile").json()["synced"])
            self.assertIsNone(client.get("/api/fault-profile").json()["error"])
            self.assertEqual(client.post("/api/tests", json=self._test_body("c", 2)).status_code, 202)
            self._wait_idle(client)

    def test_lease_acquire_conflict_release(self):
        with TestClient(self._app()) as client:
            self.assertIsNone(client.get("/api/results").json()["lease"])
            got = client.post("/api/lease", json={"holder": "A", "ttl_s": 30})
            self.assertEqual(got.status_code, 200)
            self.assertEqual(got.json()["holder"], "A")
            self.assertEqual(got.json()["expires_in_s"], 30.0)
            self.assertEqual(client.post("/api/lease", json={"holder": "B", "ttl_s": 30}).status_code, 409)
            self.assertEqual(client.delete("/api/lease", params={"holder": "B"}).status_code, 409)
            self.assertEqual(client.post("/api/lease", json={"holder": "A", "ttl_s": 60}).json()["expires_in_s"], 60.0)

            # Everyone but the holder is locked out of config, profile and tests.
            self.assertEqual(client.post("/api/config", json={"output_pin": "D13"}).status_code, 409)
            self.assertEqual(client.post("/api/config", json={"output_pin": "D13", "campaign_id": "B"}).status_code, 409)
            self.assertEqual(client.post("/api/fault-profile", json=_s1_json()).status_code, 409)
            self.assertEqual(client.post("/api/fault-profile", json=_s1_json(), params={"campaign_id": "B"}).status_code, 409)
            self.assertEqual(client.delete("/api/fault-profile").status_code, 409)
            self.assertEqual(client.post("/api/tests", json=self._test_body("B", 1)).status_code, 409)

            # The holder is not locked out.
            self.assertEqual(client.post("/api/fault-profile", json=_s1_json(), params={"campaign_id": "A"}).status_code, 200)
            self.assertEqual(client.post("/api/tests", json=self._test_body("A", 1)).status_code, 202)
            self._wait_idle(client)
            self.assertEqual(client.post("/api/config", json={"output_pin": "D13", "campaign_id": "A"}).status_code, 200)
            lease = client.get("/api/results").json()["lease"]
            self.assertEqual(lease["holder"], "A")

            self.assertTrue(client.delete("/api/lease", params={"holder": "A"}).json()["released"])
            self.assertIsNone(client.get("/api/results").json()["lease"])
            self.assertEqual(client.post("/api/tests", json=self._test_body("B", 1, out="D13")).status_code, 202)
            self._wait_idle(client)

    def test_lease_expiry_and_renewal_by_tests(self):
        with TestClient(self._app()) as client:
            client.post("/api/lease", json={"holder": "A", "ttl_s": 10})
            self.clock.now += 6
            self.assertEqual(client.post("/api/tests", json=self._test_body("A", 1)).status_code, 202)  # renews
            self._wait_idle(client)
            self.clock.now += 6  # 12s since acquire but only 6s since renewal
            self.assertEqual(client.get("/api/results").json()["lease"]["holder"], "A")
            self.assertEqual(client.post("/api/tests", json=self._test_body("B", 1)).status_code, 409)
            self.clock.now += 5  # now expired
            self.assertIsNone(client.get("/api/results").json()["lease"])
            self.assertEqual(client.post("/api/tests", json=self._test_body("B", 1)).status_code, 202)
            self._wait_idle(client)
            self.assertEqual(client.post("/api/lease", json={"holder": "B", "ttl_s": 5}).status_code, 200)

    def test_no_lease_keeps_legacy_callers_working(self):
        with TestClient(self._app()) as client:
            self.assertEqual(client.post("/api/config", json={"output_pin": "D13"}).status_code, 200)
            self.assertEqual(client.post("/api/tests", json=self._test_body("anyone", 1, out="D13")).status_code, 202)
            self._wait_idle(client)

    def test_config_output_pin_collision_with_active_profile(self):
        driver = self._driver()
        with TestClient(self._app(driver)) as client:
            client.post("/api/fault-profile", json=_s1_json())
            sent_before = driver.get_fault_state()
            resp = client.post("/api/config", json={"output_pin": "D3"})
            self.assertEqual(resp.status_code, 409)
            self.assertEqual(
                resp.json()["detail"], "Pin D3 is used by the active fault profile; reset or edit it first"
            )
            # Nothing reached the Nano and the bench is unchanged.
            self.assertEqual(driver.get_fault_state(), sent_before)
            self.assertEqual(client.get("/api/results").json()["bench_config"]["output_pin"], "D10")
            # An unrelated pin is fine; after reset D3 is allowed too.
            self.assertEqual(client.post("/api/config", json={"output_pin": "D13"}).status_code, 200)
            client.delete("/api/fault-profile")
            self.assertEqual(client.post("/api/config", json={"output_pin": "D3"}).status_code, 200)

    def test_profile_must_use_current_input_pins(self):
        with TestClient(self._app()) as client:
            client.post("/api/config", json={"output_pin": "D3"})
            self.assertEqual(client.post("/api/fault-profile", json=_s1_json()).status_code, 400)

    def test_results_expose_fault_status_lease_and_capabilities(self):
        with TestClient(self._app()) as client:
            first = client.get("/api/results").json()
            self.assertEqual(
                first["fault_status"],
                {"source": "default", "mode": "default", "label": "General default",
                 "digest": DEFAULT_PROFILE.digest(), "synced": True},
            )
            self.assertIsNone(first["lease"])
            self.assertEqual(first["capabilities"]["board"], "MOCK")
            self.assertEqual(first["capabilities"]["pins"]["A7"], "P")

            client.post("/api/fault-profile", json=PRESETS["S4"].to_dict())
            status = client.get("/api/results").json()["fault_status"]
            self.assertEqual(status["source"], "override")
            self.assertEqual(status["mode"], "intermittent")
            self.assertEqual(status["label"], "Intermittent edge")
            self.assertEqual(status["digest"], PRESETS["S4"].digest())
            self.assertTrue(status["synced"])

    def test_results_capabilities_null_on_v1(self):
        fake = FirmwareBackedSerial(firmware_id="NANO_18PIN_V1")
        driver = _serial_driver(fake)
        driver.connect()
        with TestClient(create_pi_app(self.cfg, driver, clock=self.clock)) as client:
            body = client.get("/api/results").json()
            self.assertIsNone(body["capabilities"])
            self.assertTrue(body["fault_status"]["synced"])
            self.assertEqual(client.post("/api/tests", json=self._test_body("c", 1)).status_code, 202)
            self._wait_idle(client)


if __name__ == "__main__":
    unittest.main()

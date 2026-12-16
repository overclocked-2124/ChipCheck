"""Exercise the normal Streamlit entry point and its replay controls."""
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch

from streamlit.testing.v1 import AppTest

APP = Path(__file__).with_name("app.py")


def button(app, label):
    return next(item for item in app.button if item.label == label)


class WorkspaceTests(TestCase):
    def test_cached_and_progressive_simulation(self):
        app = AppTest.from_file(str(APP), default_timeout=20).run()
        button(app, "Load cached demonstration").click().run()
        self.assertFalse(app.exception)
        self.assertEqual(app.metric[0].value, "200")
        self.assertTrue(app.get("component_instance"))
        button(app, "Run demonstration").click().run()
        self.assertFalse(app.exception)
        self.assertEqual(app.metric[0].value, "8")
        app.run()
        self.assertEqual(app.metric[0].value, "16")
        button(app, "Stop campaign").click().run()
        self.assertEqual(app.metric[0].value, "16")

    def test_replay_and_live_interlock(self):
        pins = ["D2", "D3", "D4", "D5"]
        summary = dict(campaign_id="demo-run", input_pins=pins, mode="pi", contract_id="nano_18pin_v1")
        specs = {p: {"min": 0.0, "max": 3.3} for p in pins}
        health = dict(pi_reachable=True, device_connected=True, bench_config={"inputs": specs})
        observations = [
            dict(status="COMPLETED", outcome="DUT_FAILURE" if n < 5 else "PASS",
                 inputs={**dict.fromkeys(pins, 1.65), "D2": n/10})
            for n in range(10)
        ]
        with patch("integration.Backend") as backend:
            api = backend.return_value
            api.health.return_value = api.live.return_value = health
            api.campaigns.return_value = [summary]
            api.get.return_value = summary
            api.results.return_value = observations
            app = AppTest.from_file(str(APP), default_timeout=20).run()
            app.sidebar.radio[0].set_value("Campaign Replay").run()
            button(app, "List campaigns").click().run()
            app.sidebar.selectbox[0].set_value("demo-run").run()
            button(app, "Import campaign").click().run()
            button(app, "Reconstruct slice").click().run()
            self.assertFalse(app.exception)
            self.assertEqual(app.metric[0].value, "10")
            self.assertEqual(app.metric[1].value, "5")
            self.assertFalse(app.checkbox)
            app.sidebar.radio[0].set_value("Live Hardware Characterization").run()
            self.assertFalse(app.exception)
            self.assertTrue(button(app, "Start hardware testing").disabled)
            self.assertTrue(button(app, "Stop hardware testing").disabled)
            self.assertTrue(app.warning)

from pathlib import Path
from unittest import TestCase
from unittest.mock import patch

import numpy as np

from demo import DEMO_BUDGET, DEMO_PROFILE, benchmark
from integration import Backend, valid_records
from reconstruction import Campaign, evaluate, fit, predict, sobol
from simulator import PINS, PROFILES, SyntheticChip


class ReconstructionTests(TestCase):
    def setUp(self):
        self.axes = PINS[:3]
        self.anchors = dict.fromkeys(PINS, 1.65)

    def oracle(self, profile, seed=42):
        return SyntheticChip(profile, self.axes, seed).slice_oracle(self.anchors)

    def test_profiles(self):
        points = sobol(4096, 123)
        for profile in PROFILES:
            with self.subTest(profile=profile):
                verdicts = self.oracle(profile)(points)
                np.testing.assert_equal(verdicts, self.oracle(profile)(points))
                self.assertEqual(verdicts.any(), profile != "Healthy")
                self.assertFalse(verdicts.all())

    def test_input_validation(self):
        chip = SyntheticChip(PROFILES[0], self.axes, 42)
        for invalid in (np.zeros((1, 16)), np.full((1, 17), np.nan), np.full((1, 17), 3.31)):
            with self.assertRaises(ValueError):
                chip.failure(invalid)

    def test_adaptive_quantization_and_reproducibility(self):
        a, b = (Campaign(42, "Adaptive") for _ in range(2))
        for size in (8, 8, 8, 8, 8, 8, 2):
            for run in (a, b):
                run.advance(self.oracle(DEMO_PROFILE), size)
        np.testing.assert_equal(a.x, b.x)
        np.testing.assert_equal(a.y, b.y)
        self.assertEqual(len(np.unique(a.x, axis=0)), 50)
        np.testing.assert_allclose(a.x*255, np.rint(a.x*255))

    def test_one_class_and_undefined_metrics(self):
        observe = self.oracle("Healthy")
        x = sobol(32, 23)
        model = fit(x, observe(x), 42)
        p, u = predict(model, x)
        self.assertTrue((p == 0).all())
        self.assertTrue(np.isnan(u).all())
        results = evaluate(model, observe, 21)
        self.assertIsNone(results["IoU"])
        self.assertIsNone(results["Balanced accuracy"])
        self.assertEqual(results["True volume"], 0)

    def test_cached_demo_and_benchmark(self):
        with np.load(Path(__file__).with_name("demo.npz")) as data:
            self.assertEqual(len(data["x"]), DEMO_BUDGET)
            np.testing.assert_equal(data["y"], self.oracle(DEMO_PROFILE)(data["x"]))
            p, u = predict(fit(data["x"], data["y"], 42), sobol(1024, 23))
            self.assertGreater(p.max(), .5)
            self.assertGreater(u.max(), 0)
        rows = benchmark(DEMO_PROFILE, self.axes, self.anchors, 42, 50)
        self.assertEqual([row["Tests"] for row in rows], [50, 50])
        self.assertEqual(rows[0]["True volume"], rows[1]["True volume"])


class ReplayTests(TestCase):
    def test_results_pagination(self):
        backend = Backend()
        page = [{"experiment_id": n} for n in range(500)]
        with patch.object(backend, "get", side_effect=[{"items": page}, {"items": [{"experiment_id": 500}]}]) as get:
            self.assertEqual(len(list(backend.results("campaign/42"))), 501)
        self.assertEqual(get.call_args_list[1].kwargs["since_id"], 499)
        self.assertIn("campaign%2F42", get.call_args.args[0])

    def test_replay_uses_outcome_and_completed_rows(self):
        base = {"status": "COMPLETED", "inputs": {"D2": 1.0}, "passed": False}
        rows = [dict(base, outcome="PASS"), dict(base, outcome="DUT_FAILURE"),
                dict(base, outcome="INCONCLUSIVE"),
                dict(base, status="TIMEOUT", outcome="DUT_FAILURE")]
        self.assertEqual([y for _, y in valid_records(rows, ["D2"])], [False, True])

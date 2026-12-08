"""Software checks for dimension-generic Nano fault search helpers."""

from __future__ import annotations

import contextlib
import io
import unittest

from hardware.arduino_nano_fault_demo import (
    FAULT_HIGH_V,
    FAULT_LOW_V,
    MAX_PINS,
    MIN_PINS,
    SimulatedNano,
    localize_box,
    volts_to_code,
)


class DeterministicFaultFixture:
    def __init__(self, count: int, low: int, high: int):
        self.count = count
        self.low = low
        self.high = high

    def execute(self, test_id: int, codes: list[int]) -> bool:
        return len(codes) == self.count and all(self.low <= code <= self.high for code in codes)


class NanoFaultDemoTests(unittest.TestCase):
    def test_fixed_fault_window_is_on_3v3_grid(self):
        self.assertEqual(volts_to_code(0.0), 0)
        self.assertEqual(volts_to_code(3.3), 255)
        self.assertLess(volts_to_code(FAULT_LOW_V), volts_to_code(FAULT_HIGH_V))

    def test_simulator_matches_all_pin_fault_rule_at_4_to_20_dimensions(self):
        low, high = volts_to_code(FAULT_LOW_V), volts_to_code(FAULT_HIGH_V)
        for dimensions in range(MIN_PINS, MAX_PINS + 1):
            with self.subTest(dimensions=dimensions):
                intervals = [(low, high)] * dimensions
                simulated_nano = SimulatedNano(intervals)
                simulated_nano.configure(intervals)
                self.assertTrue(simulated_nano.execute(1, [128] * dimensions))
                outside = [128] * dimensions
                outside[-1] = 0
                self.assertFalse(simulated_nano.execute(2, outside))

    def test_localizer_recovers_interval_for_each_supported_dimension(self):
        low, high = 77, 154
        for dimensions in range(MIN_PINS, MAX_PINS + 1):
            with self.subTest(dimensions=dimensions):
                fixture = DeterministicFaultFixture(dimensions, low, high)
                anchor = [110] * dimensions
                with contextlib.redirect_stdout(io.StringIO()):
                    localized, _ = localize_box(fixture, anchor, 1)
                self.assertEqual(localized, [(low, high)] * dimensions)

    def test_localizer_recovers_actual_configured_window_for_each_dimension(self):
        low, high = volts_to_code(FAULT_LOW_V), volts_to_code(FAULT_HIGH_V)
        for dimensions in range(MIN_PINS, MAX_PINS + 1):
            with self.subTest(dimensions=dimensions):
                intervals = [(low, high)] * dimensions
                simulated_nano = SimulatedNano(intervals)
                anchor = [128] * dimensions
                with contextlib.redirect_stdout(io.StringIO()):
                    localized, _ = localize_box(simulated_nano, anchor, 1)
                self.assertEqual(localized, intervals)


if __name__ == "__main__":
    unittest.main()

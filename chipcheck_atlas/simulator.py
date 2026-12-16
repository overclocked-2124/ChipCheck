"""Simulator only. Inference receives the instrument observations without the scenario ID."""
from datetime import datetime, timedelta, timezone
import numpy as np

PROBES = {
    "pwm_d9": ["D9"], "pwm_d10": ["D10"], "pwm_d5": ["D5"],
    "gpio_d8_low": ["D8"], "gpio_d8_high": ["D8"], "gpio_d12": ["D12"],
    "bridge_d8_d9": ["D8", "D9"], "adc_a3": ["A3"],
    "repeat": ["D8", "D9"], "logic": ["D8", "D9", "A3"],
}
SCENARIOS = {
    "timer": "Timer 1 duty-cycle fault", "zero": "D8 stuck at zero",
    "one": "D8 stuck at one", "port": "Port B disruption",
    "bridge": "D8–D9 signal bridge", "adc": "ADC conversion error",
    "intermittent": "Intermittent failure", "logic": "Ambiguous multi-input response",
    "unknown": "Unsupported supply-dependent response",
}
PLAN = ("logic", "gpio_d8_high", "pwm_d9", "gpio_d8_low", "pwm_d10", "bridge_d8_d9",
        "logic", "pwm_d5", "gpio_d12", "adc_a3", "repeat", "logic")


def generate(scenario, seed, length=96):
    rng = np.random.default_rng(seed)
    offsets = rng.uniform(-.07, .07, 3)
    rows = []
    for i in range(length):
        probe = PLAN[i % len(PLAN)]
        x, y, z = rng.integers(0, 256, 3) / 255
        if probe == "repeat":
            x, y, z = .3, .7, .5
        cmd = {"D5": .55, "D8": x, "D9": y, "D10": .60, "D12": .8, "A3": z}
        if probe == "gpio_d8_high":
            cmd["D8"] = .85
        elif probe == "gpio_d8_low":
            cmd["D8"] = .15
        anomaly = False
        if scenario not in ("logic", "unknown"):
            anomaly = rng.random() < .025
        if probe in ("pwm_d9", "pwm_d10") and scenario == "timer":
            anomaly = rng.random() < .93
        if (probe, scenario) in (("gpio_d8_high", "zero"), ("gpio_d8_low", "one")):
            anomaly = rng.random() < .96
        if probe in ("gpio_d8_high", "gpio_d8_low", "gpio_d12") and scenario == "port":
            anomaly = rng.random() < .88
        if probe == "bridge_d8_d9" and scenario == "bridge":
            anomaly = rng.random() < .95
        if probe == "adc_a3" and scenario == "adc":
            anomaly = rng.random() < .96
        if probe == "repeat" and scenario == "intermittent":
            anomaly = rng.random() < .78
        observations = {}
        if probe.startswith("pwm") and scenario not in ("logic", "unknown"):
            pin = PROBES[probe][0]
            duty = np.clip(cmd[pin] + (.27 if anomaly else rng.normal(0,.008)),0,1)
            # Nonterminal duty commands ensure the pulse measurement is meaningful.
            if cmd[pin] <= .05 or cmd[pin] >= .95:
                cmd[pin] = .5
                duty = .77 if anomaly else .5
            observations = {"pin": pin, "duty_command": cmd[pin], "duty_measured": float(duty)}
        elif probe.startswith("gpio") and scenario not in ("logic", "unknown"):
            pin = PROBES[probe][0]
            expected = int(cmd[pin]>=.5)
            observations = {"pin":pin,"level_command":expected,"level_measured":expected ^ int(anomaly)}
        elif probe == "adc_a3" and scenario not in ("logic", "unknown"):
            expected = round(z*1023)
            observations = {"adc_expected_code":expected, "adc_measured_code":(expected+230)%1024 if anomaly else expected}
        elif probe == "bridge_d8_d9" and scenario not in ("logic", "unknown"):
            cmd["D8"],cmd["D9"] = .2,.8
            observations = {"drive_D8":0,"drive_D9":1,"read_D8":0,"read_D9":0 if anomaly else 1}
        elif probe == "repeat" and scenario not in ("logic", "unknown"):
            observations = {"replay_verdicts":[False, True, False] if anomaly else [False]*3}
        if scenario == "logic":
            a,b,c = np.array([cmd["D8"],cmd["D9"],cmd["A3"]])-offsets
            failed = .22<a<.8 and .28<b<.84 and .1<c<.91
        elif scenario == "unknown":
            failed = (x+2*z > 1.45) and rng.random()<.64
        else:
            failed = anomaly
        rows.append(dict(id=i+1, inputs={k:round(float(v)*3.3,6) for k,v in cmd.items()},
                         outcome="DUT_FAILURE" if failed else "PASS", probe=probe,
                         observations=observations, completed_at=(datetime(2025,1,1,tzinfo=timezone.utc)+timedelta(seconds=i)).isoformat()))
    return rows

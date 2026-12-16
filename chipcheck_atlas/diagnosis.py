"""Tempered Bayesian evidence model for synthetic instrumentation signatures."""
from collections import defaultdict
import numpy as np
from scipy.special import logsumexp, xlogy

# Probabilities describe the instrument checks, conditional on a fault hypothesis.
HYPOTHESES = {
    "timer": ("Timer 1 duty deviation", ["t1"], ["D9","D10"], {"pwm_d9":.93,"pwm_d10":.93}),
    "zero": ("D8 stuck at zero", ["portb"], ["D8"], {"gpio_d8_high":.96}),
    "one": ("D8 stuck at one", ["portb"], ["D8"], {"gpio_d8_low":.96}),
    "port": ("Port B disruption", ["portb"], ["D8","D12"], {"gpio_d8_low":.88,"gpio_d8_high":.88,"gpio_d12":.88}),
    "bridge": ("D8–D9 bridging signature", ["portb"], ["D8","D9"], {"bridge_d8_d9":.95}),
    "adc": ("ADC conversion deviation", ["adc","mux"], ["A3"], {"adc_a3":.96}),
    "intermittent": ("Intermittent response", [], [], {"repeat":.78}),
    "logic": ("Firmware input interaction", ["logic"], ["D8","D9","A3"], {}),
    "unknown": ("Unknown / unresolved", [], [], {}),
}

PROBE_TEXT = {
    "pwm_d9": "Capture D9 duty at two intermediate commands",
    "pwm_d10": "Capture D10 duty at two intermediate commands",
    "pwm_d5": "Check D5 duty as a different-timer control",
    "gpio_d8_low": "Command D8 low and independently read its level",
    "gpio_d8_high": "Command D8 high and independently read its level",
    "gpio_d12": "Read D12 as a same-port control",
    "bridge_d8_d9": "Drive D8 and D9 differently and read both independently",
    "adc_a3": "Compare A3 conversion against a known reference",
    "repeat": "Repeat an identical vector with the same instrumentation",
}


def evidence(row):
    probe, o = row.get("probe"), row.get("observations") or {}
    if not o or probe not in PROBE_TEXT:
        return None
    if probe.startswith("pwm"):
        bad = abs(o["duty_command"]-o["duty_measured"]) > .1
    elif probe.startswith("gpio"):
        bad = o["level_command"] != o["level_measured"]
    elif probe == "adc_a3":
        bad = abs(o["adc_expected_code"]-o["adc_measured_code"]) > 32
    elif probe == "bridge_d8_d9":
        bad = o["read_D8"] == o["read_D9"] and o["drive_D8"] != o["drive_D9"]
    else:
        bad = len(set(o["replay_verdicts"])) > 1
    return probe, bool(bad)


def likelihood(key, probe):
    return HYPOTHESES[key][3].get(probe, .24 if key == "unknown" else .025)


def entropy(probabilities):
    return float(-np.sum(xlogy(probabilities, probabilities))/np.log(2))


def diagnose(rows, instrumented=False, unknown_prior=.24, priors=None):
    keys = list(HYPOTHESES)
    if not 0 < unknown_prior < 1:
        raise ValueError("Unknown prior must be between zero and one.")
    weights = np.array([priors[k] for k in keys] if priors else
                       [unknown_prior if k=="unknown" else (1-unknown_prior)/(len(keys)-1) for k in keys])
    if np.any(weights<=0) or not np.isfinite(weights).all():
        raise ValueError("Priors must be finite and positive.")
    ll = np.log(weights/weights.sum())
    grouped = defaultdict(lambda: defaultdict(dict))
    for row in rows:
        result = evidence(row) if instrumented else None
        if result:
            probe, bad = result
            # Dedup repeated outcomes at the same commanded configuration.
            vector = tuple(sorted(row["inputs"].items()))
            trial = row.get("id", (vector, bad))
            grouped[probe][vector][trial] = bad
    # A repeated vector affects the estimated anomaly rate without increasing
    # the weight of that vector or its evidence family.
    rates = {p: float(np.mean([np.mean(list(repeats.values()))
                                for repeats in vectors.values()]))
             for p, vectors in grouped.items()}
    families = {"pwm":.8,"gpio":.8,"bridge":1.,"adc":1.,"repeat":1.}
    family_counts = {f:sum(p.startswith(f) for p in rates) for f in families}
    for i,key in enumerate(keys):
        for p, rate in rates.items():
            f = p.split("_")[0]
            prob = likelihood(key,p)
            ll[i] += families[f]/family_counts[f]*(rate*np.log(prob)+(1-rate)*np.log1p(-prob))
    post = np.exp(ll-logsumexp(ll))
    ranking = []
    for i, key in enumerate(keys):
        name, blocks, pins, signature = HYPOTHESES[key]
        ranking.append(dict(id=key, name=name, blocks=blocks, pins=pins,
            probability=float(post[i]) if rates else None,
            supporting=[p for p,r in rates.items() if p in signature and r>=.5],
            contradicting=[p for p,r in rates.items() if (p in signature and r<.5) or
                           (r>=.5 and p not in signature and key not in ("unknown","logic"))],
            missing=[p for p in signature if p not in rates]))
    ranking.sort(key=lambda item: -(item["probability"] or 0))
    scores = []
    prior_entropy = entropy(post)
    for p, text in PROBE_TEXT.items():
        bernoulli = np.asarray([likelihood(k,p) for k in keys])
        m = float(post @ bernoulli)
        gain = prior_entropy-m*entropy(post*bernoulli/m)-(1-m)*entropy(post*(1-bernoulli)/(1-m))
        scores.append(dict(probe=p, title=text, bits=float(max(gain,0)), observed=p in rates))
    scores.sort(key=lambda item: (item["observed"],-item["bits"]))
    return dict(ranking=ranking, evidence=rates, coverage=len(rates)/len(PROBE_TEXT),
                entropy=prior_entropy if rates else None, recommendations=scores,
                unresolved=(not rates or ranking[0]["id"] in ("unknown","logic") or
                            ranking[0]["probability"] < .45))

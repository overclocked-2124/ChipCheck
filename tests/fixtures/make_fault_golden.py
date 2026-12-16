"""Generate tests/fixtures/fault_golden.json from raspberry_code/fault_profile.py.

Run from the repo root:  .venv/bin/python tests/fixtures/make_fault_golden.py
The output is deterministic. Every layer (Nano sketch host build, MockNanoDriver,
backend, web/lib/sim.ts) must reproduce it.
"""

from __future__ import annotations

import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from raspberry_code.fault_profile import (  # noqa: E402
    DEFAULT_INPUT_GPIOS,
    PRESETS,
    BoxTerm,
    FaultEvaluator,
    FaultProfile,
    FirmwareModel,
    Linear,
    LinearTerm,
    fnv1a32,
    gpio_to_pin,
    xorshift32,
)

INPUTS = [gpio_to_pin(g) for g in DEFAULT_INPUT_GPIOS]


def vec(**codes: int) -> list[int]:
    return [codes.get(p, 0) for p in INPUTS]


def edge_vectors(profile: FaultProfile) -> list[list[int]]:
    """lo-1, lo, hi, hi+1 on each box pin with the other box pins at their midpoint."""
    out: list[list[int]] = []
    for box in profile.boxes:
        mids = {t.pin: (t.lo + t.hi) // 2 for t in box}
        out.append(vec(**mids))
        for t in box:
            for c in (t.lo - 1, t.lo, t.hi, t.hi + 1):
                if 0 <= c <= 255:
                    out.append(vec(**{**mids, t.pin: c}))
    return out


def eval_cases(profile: FaultProfile, rnd: random.Random, n_random: int) -> list[dict]:
    ev = FaultEvaluator(profile)
    vectors = [vec(), [255] * 17, [128] * 17, [23] * 17, [232] * 17, [22] * 17, [233] * 17]
    vectors += edge_vectors(profile)
    if profile.linear:
        # vectors straddling the threshold
        for base in (60, 80, 100, 120):
            vectors.append(vec(**{t.pin: base for t in profile.linear.terms}))
    vectors += [[rnd.randrange(256) for _ in range(17)] for _ in range(n_random)]
    # Order matters for noise: the evaluator is stateful and cases are applied in sequence.
    return [{"codes": v, "fails": ev.fails(INPUTS, v)} for v in vectors]


def big_profiles() -> dict[str, FaultProfile]:
    all_box = tuple(BoxTerm(p, 10 + i, 200 + i % 50) for i, p in enumerate(INPUTS))
    return {
        "BOX17": FaultProfile("sparse_box", "17-pin box", (all_box,)),
        "MBOX17": FaultProfile(
            "disjoint_dual",
            "two 17-pin boxes",
            (all_box, tuple(BoxTerm(p, 0, 40) for p in INPUTS)),
        ),
        "LIN17": FaultProfile(
            "linear_droop",
            "17-term signed",
            linear=Linear(-12345, tuple(LinearTerm(p, (-1) ** i * (100 - 5 * i)) for i, p in enumerate(INPUTS))),
        ),
    }


def session(lines: list[str], model: FirmwareModel | None = None) -> list[dict]:
    m = model or FirmwareModel()
    return [{"send": line, "expect": m.handle_line(line)} for line in lines]


def t_line(eid: int, codes: list[int]) -> str:
    return f"T,{eid},{len(codes)}," + ",".join(map(str, codes)) + ",0"


def main() -> None:
    rnd = random.Random(20261216)
    profiles = {**PRESETS, **big_profiles()}
    out: dict = {
        "contract": "docs/handoff/fault-profile-contract.md",
        "input_pins": INPUTS,
        "output_pin": "D10",
        "fnv1a32": [{"hex": b.hex(), "digest": f"{fnv1a32(b):08X}"} for b in (b"", b"\x00", b"chipcheck")],
        "xorshift32_from_42": [],
        "profiles": {},
        "sessions": {},
    }
    x = 42
    for _ in range(10):
        x = xorshift32(x)
        out["xorshift32_from_42"].append(x)

    for name, p in profiles.items():
        p.validate(INPUTS)
        out["profiles"][name] = {
            "profile": p.to_dict(),
            "wire": p.wire_commands(),
            "state_line": p.expected_state_line(),
            "digest": p.digest(),
            "digest_bytes_hex": p.digest_bytes().hex(),
            "cases": eval_cases(p, rnd, 300 if name == "S4" else 120),
        }

    # Line-level sessions from boot. Each starts with a fresh sketch (default config, output D10).
    s1 = profiles["S1"]
    out["sessions"]["boot_default"] = session(
        ["H", "FLT,GET", t_line(1, [128] * 17), t_line(2, [0] * 17), "CAP", "SAFE"]
    )
    for name, p in profiles.items():
        cases = out["profiles"][name]["cases"][:40]
        lines = ["H", *p.wire_commands(), "FLT,GET"]
        lines += [t_line(i + 1, c["codes"]) for i, c in enumerate(cases)]
        lines += ["FLT,DEFAULT", "FLT,GET", t_line(999, [128] * 17)]
        out["sessions"][f"apply_{name}"] = session(lines)

    bad = [
        "FLT,BOX,1,10,0,10",          # output pin D10
        "FLT,BOX,1,14,0,10",          # A0 excluded
        "FLT,BOX,1,1,0,10",           # D1 UART
        "FLT,BOX,2,3,0,10,3,0,10",    # duplicate pin
        "FLT,BOX,1,3,140,60",         # lo > hi
        "FLT,BOX,1,3,0,256",          # hi > 255
        "FLT,BOX,2,3,0,10",           # count mismatch
        "FLT,BOX,1,3,0,10,5",         # trailing field
        "FLT,BOX,1,3,,10",            # empty field
        "FLT,BOX,0",                  # k = 0
        "FLT,BOX,18," + ",".join(["3,0,10"] * 18),  # too many fields
        "FLT,BOX,1,3,a,10",           # non-numeric
        "FLT,LIN,100,1,3,0",          # weight 0
        "FLT,LIN,100,1,3,101",        # weight > 100
        "FLT,LIN,100,1,3,-101",       # weight < -100
        "FLT,LIN,9999999999,1,3,5",   # threshold beyond int32
        "FLT,LIN,--5,1,3,5",          # malformed sign
        "FLT,NOISE,12,20,42",         # noise on DEFAULT
        "FLT,MCOMMIT,2",              # nothing staged
        "FLT,MBOX,2,1,3,0,10",        # bad box index
        "FLT,DEFAULT,1",              # extra field
        "FLT,FOO",
        "FLT",
    ]
    out["sessions"]["rejections_keep_default"] = session(["H", *[x for b in bad for x in (b, "FLT,GET")]])

    out["sessions"]["noise_rules"] = session([
        "FLT,LIN,100,1,3,5", "FLT,NOISE,12,20,42",              # noise on LIN rejected
        "FLT,BOX,1,3,60,140", "FLT,NOISE,12,101,42",            # pct out of range
        "FLT,NOISE,12,20,0", "FLT,NOISE,256,20,42",             # seed 0, band out of range
        "FLT,NOISE,12,20,4294967295", "FLT,GET",
        *[t_line(i, vec(D3=c)) for i, c in enumerate(range(44, 160, 3), start=1)],
        "FLT,BOX,1,3,60,140", "FLT,GET",                         # BOX clears noise
    ])

    out["sessions"]["mbox_staging"] = session([
        "FLT,BOX,1,3,60,140",
        "FLT,MBOX,0,2,3,30,95,4,170,240", "FLT,GET",             # staging does not change the rule
        "FLT,MBOX,1,2,3,175,240,4,25,95", "FLT,MCOMMIT,2", "FLT,GET",
        "FLT,MCOMMIT,2",                                          # staged area cleared after commit
        t_line(1, vec(D3=60, D4=200)), t_line(2, vec(D3=200, D4=60)), t_line(3, vec(D3=120, D4=120)),
    ])

    out["sessions"]["cfg_conflict"] = session([
        *s1.wire_commands(),
        "CFG,17,2,4,5,6,7,8,9,10,11,12,13,16,17,18,19,20,21,3",   # D3 becomes output: conflict
        "FLT,GET",
        "CFG,17,2,3,4,5,6,7,8,9,10,11,12,16,17,18,19,20,21,13",   # D13 output, D10 input: fine
        "FLT,BOX,1,10,0,255", "FLT,GET",                          # D10 is now a legal input
        t_line(1, [0] * 17),
        "FLT,BOX,1,13,0,255",                                      # D13 is the output now
    ])

    out["sessions"]["max_frames"] = session([
        *profiles["BOX17"].wire_commands(), "FLT,GET",
        *profiles["MBOX17"].wire_commands(), "FLT,GET",
        *profiles["LIN17"].wire_commands(), "FLT,GET",
    ])
    for name in ("BOX17", "MBOX17", "LIN17"):
        for w in profiles[name].wire_commands():
            assert len(w) + 1 <= 255, (name, len(w))

    path = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "tests" / "fixtures" / "fault_golden.json"
    path.write_text(json.dumps(out, indent=1) + "\n")
    n_cases = sum(len(v["cases"]) for v in out["profiles"].values())
    n_lines = sum(len(v) for v in out["sessions"].values())
    print(f"wrote {path}: {len(profiles)} profiles, {n_cases} eval cases, {n_lines} session lines")


if __name__ == "__main__":
    main()

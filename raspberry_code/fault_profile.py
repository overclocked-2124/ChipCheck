"""Reference implementation of the ChipCheck fault profile contract v1.

See docs/handoff/fault-profile-contract.md. This module is the single source of
truth for validation, wire framing, evaluation, noise and digest. The Nano
sketch, MockNanoDriver, backend and web/lib/sim.ts must reproduce
tests/fixtures/fault_golden.json, which is generated from this file.

Pure Python, no third-party imports, safe to use on the Pi.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Iterable, Optional, Sequence

MODES = ("default", "sparse_box", "linear_droop", "disjoint_dual", "intermittent", "no_fault")
DEFAULT_LOW = 23
DEFAULT_HIGH = 232
MAX_PINS = 17
INT32_MIN = -(2**31)
INT32_MAX = 2**31 - 1

_MODE_CODES = {"DEFAULT": 0, "NONE": 1, "BOX": 2, "MBOX": 3, "LIN": 4}
_FIRMWARE_MODE = {
    "default": "DEFAULT",
    "no_fault": "NONE",
    "sparse_box": "BOX",
    "intermittent": "BOX",
    "disjoint_dual": "MBOX",
    "linear_droop": "LIN",
}


class FaultProfileError(ValueError):
    """Raised when a profile violates the contract. `code` mirrors the Nano error."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code  # BAD_FLT | BAD_FLT_PIN | BAD_FLT_RANGE


def pin_to_gpio(label: str) -> int:
    text = str(label).strip().upper()
    if text.startswith("D"):
        n = int(text[1:])
    elif text.startswith("A"):
        n = 14 + int(text[1:])
    else:
        raise FaultProfileError("BAD_FLT_PIN", f"Unknown pin {label!r}")
    if not ((2 <= n <= 13) or (16 <= n <= 21)):
        raise FaultProfileError("BAD_FLT_PIN", f"Pin {label!r} is outside D2..D13, A2..A7")
    return n


def gpio_to_pin(n: int) -> str:
    return f"A{n - 14}" if 14 <= n <= 21 else f"D{n}"


@dataclass(frozen=True)
class BoxTerm:
    pin: str
    lo: int
    hi: int


@dataclass(frozen=True)
class LinearTerm:
    pin: str
    weight: int


@dataclass(frozen=True)
class Linear:
    threshold: int
    terms: tuple[LinearTerm, ...]


@dataclass(frozen=True)
class Noise:
    edge_band: int
    flip_pct: int
    seed: int


@dataclass(frozen=True)
class FaultProfile:
    mode: str = "default"
    label: str = "General default"
    boxes: tuple[tuple[BoxTerm, ...], ...] = ()
    linear: Optional[Linear] = None
    noise: Optional[Noise] = None

    # ---------- JSON ----------
    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "FaultProfile":
        if not isinstance(data, dict):
            raise FaultProfileError("BAD_FLT", "Profile must be an object")
        try:
            boxes = tuple(
                tuple(BoxTerm(str(t["pin"]).upper(), _int(t["lo"]), _int(t["hi"])) for t in box)
                for box in (data.get("boxes") or [])
            )
            lin = data.get("linear")
            linear = (
                Linear(
                    _int(lin["threshold"]),
                    tuple(LinearTerm(str(t["pin"]).upper(), _int(t["weight"])) for t in lin["terms"]),
                )
                if lin
                else None
            )
            nz = data.get("noise")
            noise = Noise(_int(nz["edge_band"]), _int(nz["flip_pct"]), _int(nz["seed"])) if nz else None
        except (KeyError, TypeError) as exc:
            raise FaultProfileError("BAD_FLT", f"Malformed profile: {exc}") from exc
        label = str(data.get("label") or "")[:80]
        return cls(str(data.get("mode", "")), label, boxes, linear, noise)

    def to_dict(self) -> dict[str, Any]:
        return {
            "mode": self.mode,
            "label": self.label,
            "boxes": [[{"pin": t.pin, "lo": t.lo, "hi": t.hi} for t in box] for box in self.boxes],
            "linear": (
                {
                    "threshold": self.linear.threshold,
                    "terms": [{"pin": t.pin, "weight": t.weight} for t in self.linear.terms],
                }
                if self.linear
                else None
            ),
            "noise": (
                {"edge_band": self.noise.edge_band, "flip_pct": self.noise.flip_pct, "seed": self.noise.seed}
                if self.noise
                else None
            ),
        }

    # ---------- validation ----------
    def validate(self, input_pins: Sequence[str]) -> "FaultProfile":
        """Raise FaultProfileError unless valid for these input pins. Returns self."""
        inputs = {p.upper() for p in input_pins}
        m = self.mode
        if m not in MODES:
            raise FaultProfileError("BAD_FLT", f"Unknown mode {m!r}")
        want_boxes = {"sparse_box": 1, "intermittent": 1, "disjoint_dual": 2}.get(m, 0)
        if len(self.boxes) != want_boxes:
            raise FaultProfileError("BAD_FLT", f"Mode {m} needs {want_boxes} box(es), got {len(self.boxes)}")
        if (self.linear is not None) != (m == "linear_droop"):
            raise FaultProfileError("BAD_FLT", f"Mode {m} {'needs' if m == 'linear_droop' else 'must not have'} a linear rule")
        if (self.noise is not None) != (m == "intermittent"):
            raise FaultProfileError("BAD_FLT", f"Mode {m} {'needs' if m == 'intermittent' else 'must not have'} noise")
        for box in self.boxes:
            if not 1 <= len(box) <= MAX_PINS:
                raise FaultProfileError("BAD_FLT", f"A box needs 1..{MAX_PINS} pins")
            _check_pins([t.pin for t in box], inputs)
            for t in box:
                if not (0 <= t.lo <= t.hi <= 255):
                    raise FaultProfileError("BAD_FLT_RANGE", f"{t.pin}: need 0 <= lo <= hi <= 255, got {t.lo}..{t.hi}")
        if self.linear is not None:
            if not 1 <= len(self.linear.terms) <= MAX_PINS:
                raise FaultProfileError("BAD_FLT", f"A linear rule needs 1..{MAX_PINS} terms")
            _check_pins([t.pin for t in self.linear.terms], inputs)
            if not INT32_MIN <= self.linear.threshold <= INT32_MAX:
                raise FaultProfileError("BAD_FLT_RANGE", "Threshold must fit in int32")
            for t in self.linear.terms:
                if not (-100 <= t.weight <= 100) or t.weight == 0:
                    raise FaultProfileError("BAD_FLT_RANGE", f"{t.pin}: weight must be -100..100 and not 0")
        if self.noise is not None:
            n = self.noise
            if not (0 <= n.edge_band <= 255 and 0 <= n.flip_pct <= 100 and 1 <= n.seed <= 0xFFFFFFFF):
                raise FaultProfileError("BAD_FLT_RANGE", "Noise needs edge_band 0..255, flip_pct 0..100, seed 1..2^32-1")
        return self

    def referenced_pins(self) -> set[str]:
        pins = {t.pin for box in self.boxes for t in box}
        if self.linear:
            pins |= {t.pin for t in self.linear.terms}
        return pins

    # ---------- wire ----------
    def wire_commands(self) -> list[str]:
        """Serial lines (without newline) that make the Nano commit this profile."""
        m = self.mode
        if m == "default":
            return ["FLT,DEFAULT"]
        if m == "no_fault":
            return ["FLT,NONE"]
        if m in ("sparse_box", "intermittent"):
            cmds = [_box_frame("FLT,BOX", self.boxes[0])]
            if m == "intermittent":
                n = self.noise
                cmds.append(f"FLT,NOISE,{n.edge_band},{n.flip_pct},{n.seed}")
            return cmds
        if m == "disjoint_dual":
            return [
                _box_frame(f"FLT,MBOX,{i}", box) for i, box in enumerate(self.boxes)
            ] + ["FLT,MCOMMIT,2"]
        lin = self.linear
        body = ",".join(f"{pin_to_gpio(t.pin)},{t.weight}" for t in lin.terms)
        return [f"FLT,LIN,{lin.threshold},{len(lin.terms)},{body}"]

    def expected_state_line(self) -> str:
        fm = _FIRMWARE_MODE[self.mode]
        clauses = {"DEFAULT": 0, "NONE": 0, "BOX": len(self.boxes[0]) if self.boxes else 0, "MBOX": 2,
                   "LIN": len(self.linear.terms) if self.linear else 0}[fm]
        pct = self.noise.flip_pct if self.noise else 0
        return f"FLT_STATE,{fm},{clauses},{pct},{self.digest()}"

    # ---------- digest ----------
    def digest_bytes(self) -> bytes:
        fm = _FIRMWARE_MODE[self.mode]
        out = bytearray([_MODE_CODES[fm]])
        if fm == "BOX":
            out += _box_bytes(self.boxes[0])
        elif fm == "MBOX":
            out.append(2)
            for box in self.boxes:
                out += _box_bytes(box)
        elif fm == "LIN":
            out += (self.linear.threshold & 0xFFFFFFFF).to_bytes(4, "little")
            out.append(len(self.linear.terms))
            for t in self.linear.terms:
                out += bytes([pin_to_gpio(t.pin), t.weight & 0xFF])
        if self.noise is not None:
            n = self.noise
            out += bytes([0x4E, n.edge_band, n.flip_pct]) + n.seed.to_bytes(4, "little")
        return bytes(out)

    def digest(self) -> str:
        return f"{fnv1a32(self.digest_bytes()):08X}"


DEFAULT_PROFILE = FaultProfile()


def _int(v: Any) -> int:
    if isinstance(v, bool) or not isinstance(v, int):
        raise FaultProfileError("BAD_FLT", f"Expected an integer, got {v!r}")
    return v


def _check_pins(pins: list[str], inputs: set[str]) -> None:
    if len(set(pins)) != len(pins):
        raise FaultProfileError("BAD_FLT_PIN", f"Duplicate pin in {pins}")
    for p in pins:
        pin_to_gpio(p)
        if p not in inputs:
            raise FaultProfileError("BAD_FLT_PIN", f"Pin {p} is not an active input (it may be the output pin)")


def _box_frame(prefix: str, box: Iterable[BoxTerm]) -> str:
    box = list(box)
    body = ",".join(f"{pin_to_gpio(t.pin)},{t.lo},{t.hi}" for t in box)
    return f"{prefix},{len(box)},{body}"


def _box_bytes(box: Sequence[BoxTerm]) -> bytes:
    out = bytearray([len(box)])
    for t in box:
        out += bytes([pin_to_gpio(t.pin), t.lo, t.hi])
    return bytes(out)


def fnv1a32(data: bytes) -> int:
    h = 0x811C9DC5
    for b in data:
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def xorshift32(x: int) -> int:
    x ^= (x << 13) & 0xFFFFFFFF
    x ^= x >> 17
    x ^= (x << 5) & 0xFFFFFFFF
    return x & 0xFFFFFFFF


def box_margin(box: Sequence[BoxTerm], codes_by_pin: dict[str, int]) -> int:
    return min(min(codes_by_pin[t.pin] - t.lo, t.hi - codes_by_pin[t.pin]) for t in box)


@dataclass
class FaultEvaluator:
    """Stateful evaluator (noise PRNG state lives here), mirroring the Nano."""

    profile: FaultProfile = field(default_factory=FaultProfile)
    noise_state: int = 0

    def __post_init__(self) -> None:
        self.reset_noise()

    def reset_noise(self) -> None:
        self.noise_state = self.profile.noise.seed if self.profile.noise else 0

    def fails(self, input_pins: Sequence[str], codes: Sequence[int]) -> bool:
        p = self.profile
        if p.mode == "default":
            return all(DEFAULT_LOW <= c <= DEFAULT_HIGH for c in codes)
        if p.mode == "no_fault":
            return False
        by_pin = {pin.upper(): int(c) for pin, c in zip(input_pins, codes)}
        if p.mode == "linear_droop":
            s = sum(t.weight * by_pin[t.pin] for t in p.linear.terms)
            return s >= p.linear.threshold
        if p.mode == "disjoint_dual":
            return any(box_margin(box, by_pin) >= 0 for box in p.boxes)
        margin = box_margin(p.boxes[0], by_pin)
        failed = margin >= 0
        if p.mode == "intermittent" and abs(margin) <= p.noise.edge_band:
            self.noise_state = xorshift32(self.noise_state)
            if self.noise_state % 100 < p.noise.flip_pct:
                failed = not failed
        return failed


# ---------- line-level model of the Nano sketch ----------
FIRMWARE_ID = "NANO_18PIN_V2"
DEFAULT_INPUT_GPIOS = (2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 16, 17, 18, 19, 20, 21)
MAX_FIELDS = 56


def _allowed_gpio(n: int) -> bool:
    return 2 <= n <= 13 or 16 <= n <= 21


def _unsigned(tok: str) -> Optional[int]:
    return int(tok) if tok.isdigit() and len(tok) <= 10 else None


def _signed(tok: str) -> Optional[int]:
    body = tok[1:] if tok.startswith("-") else tok
    return int(tok) if body.isdigit() and len(body) <= 10 else None


class FirmwareModel:
    """Reference behaviour of Nano18PinFaultController.ino, one serial line at a time.

    handle_line() takes a line without newline and returns the reply line
    (without newline). MockNanoDriver drives this model with the same wire
    frames the serial driver sends, so the mock exercises the real protocol.
    """

    def __init__(self, board: str = "MOCK", capabilities: Optional[dict[int, str]] = None):
        self.board = board
        self.capabilities = capabilities or {}
        self.inputs: list[int] = list(DEFAULT_INPUT_GPIOS)
        self.output = 10
        self.staged: list[Optional[tuple[BoxTerm, ...]]] = [None, None]
        self.evaluator = FaultEvaluator(DEFAULT_PROFILE)

    @property
    def profile(self) -> FaultProfile:
        return self.evaluator.profile

    def _commit(self, profile: FaultProfile) -> None:
        self.evaluator = FaultEvaluator(profile)
        self.staged = [None, None]

    def _labels(self) -> list[str]:
        return [gpio_to_pin(g) for g in self.inputs]

    def state_line(self) -> str:
        return self.profile.expected_state_line()

    def handle_line(self, line: str) -> str:
        if line == "H":
            return f"READY,{FIRMWARE_ID}"
        if line == "SAFE":
            return "SAFE_OK"
        if line == "CAP":
            pins = ",".join(
                f"{gpio_to_pin(g)}:{self.capabilities.get(g, 'P')}"
                for g in (*range(2, 14), *range(16, 22))
            )
            return f"CAP,{self.board},{pins}"
        fields = line.split(",")
        if len(fields) > MAX_FIELDS:
            return "ERR,FORMAT"
        head = fields[0]
        if head == "FLT":
            return self._flt(fields)
        if any(f == "" for f in fields):
            return "ERR,FORMAT"
        if head == "CFG":
            return self._cfg(fields)
        if head == "T":
            return self._test(fields)
        return "ERR,FORMAT"

    # -- CFG --
    def _cfg(self, f: list[str]) -> str:
        if len(f) < 2:
            return "ERR,FORMAT"
        n = _unsigned(f[1])
        if n is None or not 4 <= n <= 17:
            return "ERR,BAD_PIN"
        if len(f) != 3 + n:
            return "ERR,FORMAT"
        pins = [_unsigned(t) for t in f[2:]]
        if any(p is None or not _allowed_gpio(p) for p in pins) or len(set(pins)) != len(pins):
            return "ERR,BAD_PIN"
        new_inputs, new_out = pins[:n], pins[n]
        used = {pin_to_gpio(p) for p in self.profile.referenced_pins()}
        if any(g not in new_inputs for g in used):
            return "ERR,FLT_PIN_CONFLICT"
        self.inputs, self.output = new_inputs, new_out
        self.staged = [None, None]
        return f"CFG_OK,{n}," + ",".join(str(p) for p in pins)

    # -- T --
    def _test(self, f: list[str]) -> str:
        if len(f) < 4:
            return "ERR,FORMAT"
        eid, n = _unsigned(f[1]), _unsigned(f[2])
        if eid is None or n is None:
            return "ERR,VALUE"
        k = len(self.inputs)
        if n != k or len(f) not in (3 + k, 4 + k):
            return "ERR,FORMAT"
        codes = [_unsigned(t) for t in f[3 : 3 + k]]
        if any(c is None or c > 255 for c in codes):
            return "ERR,VALUE"
        if len(f) == 4 + k:
            settle = _unsigned(f[3 + k])
            if settle is None or settle > 10000:
                return "ERR,VALUE"
        failed = self.evaluator.fails(self._labels(), codes)
        ok = "0" if failed else "1"
        return f"R,{eid},{'F' if failed else 'P'}," + ",".join("1" for _ in codes) + f",{ok},{ok}"

    # -- FLT --
    def _parse_box(self, toks: list[str]) -> tuple[Optional[tuple[BoxTerm, ...]], Optional[str]]:
        nums = [_unsigned(t) for t in toks]
        if any(v is None for v in nums):
            return None, "ERR,BAD_FLT"
        triples = [nums[i : i + 3] for i in range(0, len(nums), 3)]
        seen: set[int] = set()
        for g, _, _ in triples:
            if not _allowed_gpio(g) or g not in self.inputs or g == self.output or g in seen:
                return None, "ERR,BAD_FLT_PIN"
            seen.add(g)
        for _, lo, hi in triples:
            if hi > 255 or lo > hi:
                return None, "ERR,BAD_FLT_RANGE"
        return tuple(BoxTerm(gpio_to_pin(g), lo, hi) for g, lo, hi in triples), None

    def _flt(self, f: list[str]) -> str:
        if len(f) < 2 or any(t == "" for t in f):
            return "ERR,BAD_FLT"
        sub = f[1]
        if sub in ("DEFAULT", "NONE", "GET"):
            if len(f) != 2:
                return "ERR,BAD_FLT"
            if sub == "GET":
                return self.state_line()
            self._commit(DEFAULT_PROFILE if sub == "DEFAULT" else FaultProfile("no_fault", "No fault"))
            return f"FLT_OK,{sub}"
        if sub == "BOX":
            k = _unsigned(f[2]) if len(f) > 2 else None
            if k is None or not 1 <= k <= 17 or len(f) != 3 + 3 * k:
                return "ERR,BAD_FLT"
            box, err = self._parse_box(f[3:])
            if err:
                return err
            self._commit(FaultProfile("sparse_box", "", (box,)))
            return f"FLT_OK,BOX,{k}"
        if sub == "MBOX":
            i = _unsigned(f[2]) if len(f) > 2 else None
            k = _unsigned(f[3]) if len(f) > 3 else None
            if i not in (0, 1) or k is None or not 1 <= k <= 17 or len(f) != 4 + 3 * k:
                return "ERR,BAD_FLT"
            box, err = self._parse_box(f[4:])
            if err:
                return err
            self.staged[i] = box
            return f"FLT_OK,MBOX,{i},{k}"
        if sub == "MCOMMIT":
            if len(f) != 3 or f[2] != "2" or None in self.staged:
                return "ERR,BAD_FLT"
            for box in self.staged:
                for t in box:
                    g = pin_to_gpio(t.pin)
                    if g not in self.inputs or g == self.output:
                        return "ERR,BAD_FLT_PIN"
            self._commit(FaultProfile("disjoint_dual", "", tuple(self.staged)))  # type: ignore[arg-type]
            return "FLT_OK,MCOMMIT,2"
        if sub == "LIN":
            thr = _signed(f[2]) if len(f) > 2 else None
            k = _unsigned(f[3]) if len(f) > 3 else None
            if thr is None or k is None or not 1 <= k <= 17 or len(f) != 4 + 2 * k:
                return "ERR,BAD_FLT"
            pairs = [(_unsigned(f[4 + 2 * j]), _signed(f[5 + 2 * j])) for j in range(k)]
            if any(g is None or w is None for g, w in pairs):
                return "ERR,BAD_FLT"
            seen: set[int] = set()
            for g, _ in pairs:
                if not _allowed_gpio(g) or g not in self.inputs or g == self.output or g in seen:
                    return "ERR,BAD_FLT_PIN"
                seen.add(g)
            if not INT32_MIN <= thr <= INT32_MAX or any(not -100 <= w <= 100 or w == 0 for _, w in pairs):
                return "ERR,BAD_FLT_RANGE"
            lin = Linear(thr, tuple(LinearTerm(gpio_to_pin(g), w) for g, w in pairs))
            self._commit(FaultProfile("linear_droop", "", linear=lin))
            return f"FLT_OK,LIN,{k}"
        if sub == "NOISE":
            if len(f) != 5:
                return "ERR,BAD_FLT"
            band, pct, seed = (_unsigned(t) for t in f[2:5])
            if band is None or pct is None or seed is None or self.profile.mode not in ("sparse_box", "intermittent"):
                return "ERR,BAD_FLT"
            if band > 255 or pct > 100 or not 1 <= seed <= 0xFFFFFFFF:
                return "ERR,BAD_FLT_RANGE"
            box = self.profile.boxes[0]
            self._commit(FaultProfile("intermittent", "", (box,), noise=Noise(band, pct, seed)))
            return f"FLT_OK,NOISE,{band},{pct}"
        return "ERR,BAD_FLT"


# ---------- presets (benchmark parity with Sutej's S0..S5) ----------
def _box(*terms: tuple[str, int, int]) -> tuple[BoxTerm, ...]:
    return tuple(BoxTerm(p, lo, hi) for p, lo, hi in terms)


S1_BOX = _box(("D3", 60, 140), ("D7", 130, 210), ("A4", 40, 120))
PRESETS: dict[str, FaultProfile] = {
    "S0": FaultProfile("default", "General default"),
    "S1": FaultProfile("sparse_box", "Sparse 3-pin", (S1_BOX,)),
    "S2": FaultProfile(
        "linear_droop",
        "Coupled power droop",
        linear=Linear(19705, tuple(LinearTerm(p, w) for p, w in (("D2", 35), ("D5", 30), ("D8", 25), ("A2", 25)))),
    ),
    "S3": FaultProfile(
        "disjoint_dual",
        "Disjoint dual-mode",
        (_box(("D3", 30, 95), ("D4", 170, 240)), _box(("D3", 175, 240), ("D4", 25, 95))),
    ),
    "S4": FaultProfile("intermittent", "Intermittent edge", (S1_BOX,), noise=Noise(12, 20, 42)),
    "S5": FaultProfile("no_fault", "No fault"),
}

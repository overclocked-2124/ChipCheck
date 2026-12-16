"""Serial and mock drivers for communicating with the Arduino Nano over USB."""

from __future__ import annotations

import abc
import json
import logging
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional, Sequence

from raspberry_code.fault_profile import (
    DEFAULT_PROFILE,
    FIRMWARE_ID,
    FaultProfile,
    FirmwareModel,
)

logger = logging.getLogger(__name__)

# Canonical 18-pin Arduino Nano pool: D2..D13 and A2..A7.
# D0/D1 (UART serial) and A0/A1 (GPIO 14/15) are intentionally excluded.
ALL_NANO_PINS: tuple[str, ...] = (
    "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10", "D11", "D12", "D13",
    "A2", "A3", "A4", "A5", "A6", "A7",
)
ALLOWED_PIN_NUMBERS: frozenset[int] = frozenset({*range(2, 14), *range(16, 22)})

MIN_INPUT_PINS = 4
MAX_INPUT_PINS = 17

# Matches Nano18PinFaultController.ino Option A fault box (0.30..3.00 V-eq).
DEFAULT_OPTION_A_LOW = 23
DEFAULT_OPTION_A_HIGH = 232


class NanoProtocolError(RuntimeError):
    """Raised on serial transport, timeout, or framing errors (not DUT failure)."""


def parse_arduino_pin(pin_spec: str | int) -> int:
    """Parse an Arduino pin label ('D2'..'D13', 'A2'..'A7') into a GPIO number.

    Pins D0/D1 (0/1 UART) and A0/A1 (14/15) are excluded and rejected.
    """
    if isinstance(pin_spec, bool):
        raise ValueError(f"Invalid Arduino pin specification: {pin_spec!r}")
    if isinstance(pin_spec, int):
        pin_num = pin_spec
    elif isinstance(pin_spec, str):
        text = pin_spec.strip().upper()
        if not text:
            raise ValueError("Empty Arduino pin specification")
        if text.startswith("D"):
            pin_num = int(text[1:])
        elif text.startswith("A"):
            analog_idx = int(text[1:])
            if analog_idx < 0 or analog_idx > 7:
                raise ValueError(f"Analog pin out of range (A2..A7): {pin_spec!r}")
            pin_num = 14 + analog_idx
        else:
            pin_num = int(text)
    else:
        raise ValueError(f"Unsupported pin type: {type(pin_spec).__name__}")

    if pin_num not in ALLOWED_PIN_NUMBERS:
        raise ValueError(
            f"Arduino pin {pin_spec!r} (GPIO {pin_num}) is not allowed; "
            "supported pins are D2..D13 (2..13) and A2..A7 (16..21); D0/D1 and A0/A1 are excluded"
        )
    return pin_num


def format_arduino_pin(pin_num: int) -> str:
    """Format a GPIO number into a readable Arduino pin label."""
    if 14 <= pin_num <= 21:
        return f"A{pin_num - 14}"
    return f"D{pin_num}"


@dataclass(frozen=True)
class ChannelSpec:
    """Configuration for one logical bench channel mapped to an Arduino pin."""

    name: str
    role: str  # "input" or "output"
    kind: str
    pin: str
    pin_number: int
    mode: str
    unit: str
    min_val: float = 0.0
    max_val: float = 3.3
    raw_max: int = 255
    metric_name: str = ""

    def to_public_dict(self) -> dict[str, Any]:
        data: dict[str, Any] = {
            "name": self.name,
            "role": self.role,
            "kind": self.kind,
            "pin": self.pin,
            "pin_number": self.pin_number,
            "mode": self.mode,
            "unit": self.unit,
        }
        if self.role == "input":
            data["min"] = self.min_val
            data["max"] = self.max_val
            data["raw_max"] = self.raw_max
        else:
            data["metric_name"] = self.metric_name
        return data


@dataclass
class BenchConfig:
    """Complete Raspberry Pi bench wiring and serial configuration."""

    serial_port: str
    baudrate: int
    serial_timeout_s: float
    test_timeout_s: float
    default_settle_ms: int
    inputs: dict[str, ChannelSpec]
    outputs: dict[str, ChannelSpec]
    all_pins: tuple[str, ...] = ALL_NANO_PINS
    output_pin: str = "D10"

    @property
    def input_pin_numbers(self) -> list[int]:
        return [spec.pin_number for spec in self.inputs.values()]

    @property
    def output_pin_number(self) -> int:
        first_output = next(iter(self.outputs.values()))
        return first_output.pin_number

    def with_output_pin(self, output_pin: str | int) -> "BenchConfig":
        """Return a new BenchConfig reassigning output_pin within self.all_pins."""
        out_num = parse_arduino_pin(output_pin)
        out_label = format_arduino_pin(out_num)
        if out_label not in self.all_pins:
            raise ValueError(
                f"Output pin {out_label!r} is not in bench pool {list(self.all_pins)}"
            )

        sample_in = next(iter(self.inputs.values()))
        sample_out = next(iter(self.outputs.values()))
        new_inputs: dict[str, ChannelSpec] = {}
        for pin_label in self.all_pins:
            if pin_label == out_label:
                continue
            pin_num = parse_arduino_pin(pin_label)
            new_inputs[pin_label] = ChannelSpec(
                name=pin_label,
                role="input",
                kind=sample_in.kind,
                pin=pin_label,
                pin_number=pin_num,
                mode=sample_in.mode,
                unit=sample_in.unit,
                min_val=sample_in.min_val,
                max_val=sample_in.max_val,
                raw_max=sample_in.raw_max,
            )

        new_outputs = {
            sample_out.name: ChannelSpec(
                name=sample_out.name,
                role="output",
                kind=sample_out.kind,
                pin=out_label,
                pin_number=out_num,
                mode=sample_out.mode,
                unit=sample_out.unit,
                metric_name=sample_out.metric_name or "output_working",
            )
        }
        return BenchConfig(
            serial_port=self.serial_port,
            baudrate=self.baudrate,
            serial_timeout_s=self.serial_timeout_s,
            test_timeout_s=self.test_timeout_s,
            default_settle_ms=self.default_settle_ms,
            inputs=new_inputs,
            outputs=new_outputs,
            all_pins=self.all_pins,
            output_pin=out_label,
        )

    def to_public_dict(self) -> dict[str, Any]:
        return {
            "serial_port": self.serial_port,
            "baudrate": self.baudrate,
            "default_settle_ms": self.default_settle_ms,
            "all_pins": list(self.all_pins),
            "output_pin": self.output_pin,
            "input_pins": list(self.inputs.keys()),
            "inputs": {k: v.to_public_dict() for k, v in self.inputs.items()},
            "outputs": {k: v.to_public_dict() for k, v in self.outputs.items()},
        }


def _normalize_pin_label(pin_spec: str | int) -> tuple[str, int]:
    pin_num = parse_arduino_pin(pin_spec)
    return format_arduino_pin(pin_num), pin_num


def load_bench_config(
    path: str | Path,
    serial_port_override: Optional[str] = None,
    pin_overrides: Optional[dict[str, str | int]] = None,
    output_pin_override: Optional[str | int] = None,
) -> BenchConfig:
    """Load bench_config.json and validate all configurable Arduino pins."""
    with open(path, "r", encoding="utf-8") as fh:
        raw = json.load(fh)

    overrides = dict(pin_overrides or {})
    inputs: dict[str, ChannelSpec] = {}
    outputs: dict[str, ChannelSpec] = {}

    if "all_pins" in raw:
        pool_labels: list[str] = []
        seen_pool: set[int] = set()
        for entry in raw["all_pins"]:
            label, num = _normalize_pin_label(entry)
            if num in seen_pool:
                raise ValueError(f"Duplicate pin in all_pins: {label}")
            seen_pool.add(num)
            pool_labels.append(label)

        all_pins = tuple(pool_labels)
        raw_out = output_pin_override if output_pin_override is not None else raw.get("output_pin", "D10")
        out_label, out_num = _normalize_pin_label(raw_out)
        if out_label not in all_pins:
            raise ValueError(f"Configured output_pin {out_label!r} is not in all_pins {list(all_pins)}")

        in_def = raw.get("input_defaults", {})
        min_val = float(in_def.get("min", 0.0))
        max_val = float(in_def.get("max", 3.3))
        raw_max = int(in_def.get("raw_max", 255))
        if max_val <= min_val:
            raise ValueError("input_defaults must have max > min")
        if raw_max < 1:
            raise ValueError("input_defaults must have raw_max >= 1")

        for label in all_pins:
            if label == out_label:
                continue
            pin_num = parse_arduino_pin(label)
            inputs[label] = ChannelSpec(
                name=label,
                role="input",
                kind=str(in_def.get("kind", "led")),
                pin=label,
                pin_number=pin_num,
                mode=str(in_def.get("mode", "pwm")),
                unit=str(in_def.get("unit", "V")),
                min_val=min_val,
                max_val=max_val,
                raw_max=raw_max,
            )

        out_def = raw.get("output_defaults", {})
        out_name = str(out_def.get("name", "out_led"))
        outputs[out_name] = ChannelSpec(
            name=out_name,
            role="output",
            kind=str(out_def.get("kind", "led")),
            pin=out_label,
            pin_number=out_num,
            mode=str(out_def.get("mode", "digital")),
            unit=str(out_def.get("unit", "bool")),
            metric_name=str(out_def.get("metric_name", "output_working")),
        )
    else:
        for name, cfg in raw.get("inputs", {}).items():
            pin_raw = overrides.get(name, cfg["pin"])
            pin_label, pin_num = _normalize_pin_label(pin_raw)
            min_val = float(cfg.get("min", 0.0))
            max_val = float(cfg.get("max", 3.3))
            raw_max = int(cfg.get("raw_max", 255))
            if max_val <= min_val:
                raise ValueError(f"Input channel '{name}' must have max > min")
            if raw_max < 1:
                raise ValueError(f"Input channel '{name}' must have raw_max >= 1")
            inputs[name] = ChannelSpec(
                name=name,
                role="input",
                kind=str(cfg.get("kind", "led")),
                pin=pin_label,
                pin_number=pin_num,
                mode=str(cfg.get("mode", "pwm")),
                unit=str(cfg.get("unit", "V")),
                min_val=min_val,
                max_val=max_val,
                raw_max=raw_max,
            )

        for name, cfg in raw.get("outputs", {}).items():
            pin_raw = (
                output_pin_override
                if output_pin_override is not None
                else overrides.get(name, cfg["pin"])
            )
            pin_label, pin_num = _normalize_pin_label(pin_raw)
            outputs[name] = ChannelSpec(
                name=name,
                role="output",
                kind=str(cfg.get("kind", "led")),
                pin=pin_label,
                pin_number=pin_num,
                mode=str(cfg.get("mode", "digital")),
                unit=str(cfg.get("unit", "bool")),
                metric_name=str(cfg.get("metric_name", "output_working")),
            )

        all_pins = tuple([*(spec.pin for spec in inputs.values()), *(spec.pin for spec in outputs.values())])
        out_label = next(iter(outputs.values())).pin if outputs else "D10"

    if not (MIN_INPUT_PINS <= len(inputs) <= MAX_INPUT_PINS):
        raise ValueError(
            f"Expected {MIN_INPUT_PINS}..{MAX_INPUT_PINS} configured input channels, found {len(inputs)}"
        )
    if len(outputs) != 1:
        raise ValueError(f"Expected 1 configured output channel, found {len(outputs)}")

    seen_pins: dict[int, str] = {}
    for ch in [*inputs.values(), *outputs.values()]:
        if ch.pin_number in seen_pins:
            raise ValueError(
                f"Duplicate Arduino pin {ch.pin} ({ch.pin_number}) assigned to "
                f"'{seen_pins[ch.pin_number]}' and '{ch.name}'"
            )
        seen_pins[ch.pin_number] = ch.name

    return BenchConfig(
        serial_port=serial_port_override or str(raw.get("serial_port", "/dev/ttyUSB0")),
        baudrate=int(raw.get("baudrate", 115200)),
        serial_timeout_s=float(raw.get("serial_timeout_s", 1.0)),
        test_timeout_s=float(raw.get("test_timeout_s", 10.0)),
        default_settle_ms=int(raw.get("default_settle_ms", 300)),
        inputs=inputs,
        outputs=outputs,
        all_pins=all_pins,
        output_pin=out_label,
    )


@dataclass(frozen=True)
class NanoReply:
    """Parsed execution response from the Arduino Nano."""

    experiment_id: int
    passed: bool
    input_working: list[bool]
    output_active: bool
    output_working: bool
    raw_line: str


def _parse_nano_reply_line(line: str, expected_id: int, expected_inputs: int) -> NanoReply:
    """Parse `R,<id>,<P|F>,<in1>..,<inN>,<out_active>,<out_working>`."""
    fields = line.split(",")
    expected_len = 5 + expected_inputs
    if len(fields) != expected_len or fields[0] != "R":
        raise NanoProtocolError(f"Malformed Nano reply for test {expected_id}: {line!r}")

    try:
        reply_id = int(fields[1])
    except ValueError as exc:
        raise NanoProtocolError(f"Non-integer experiment_id in Nano reply: {line!r}") from exc

    if reply_id != expected_id:
        raise NanoProtocolError(
            f"Mismatched experiment_id from Nano: expected {expected_id}, got {reply_id}"
        )

    verdict_char = fields[2]
    if verdict_char not in ("P", "F"):
        raise NanoProtocolError(f"Invalid verdict token in Nano reply: {line!r}")

    flag_fields = fields[3:]
    if any(tok not in ("0", "1") for tok in flag_fields):
        raise NanoProtocolError(f"Invalid status bit in Nano reply: {line!r}")

    bits = [tok == "1" for tok in flag_fields]
    input_working = bits[:expected_inputs]
    output_active = bits[expected_inputs]
    output_working = bits[expected_inputs + 1]
    return NanoReply(
        experiment_id=reply_id,
        passed=(verdict_char == "P"),
        input_working=input_working,
        output_active=output_active,
        output_working=output_working,
        raw_line=line,
    )


def _expected_flt_ok(cmd: str) -> str:
    """Exact FLT_OK reply the Nano must give for a FLT command we built."""
    f = cmd.split(",")
    sub = f[1]
    if sub in ("DEFAULT", "NONE"):
        return f"FLT_OK,{sub}"
    if sub == "BOX":
        return f"FLT_OK,BOX,{f[2]}"
    if sub == "LIN":
        return f"FLT_OK,LIN,{f[3]}"
    if sub == "MBOX":
        return f"FLT_OK,MBOX,{f[2]},{f[3]}"
    if sub == "MCOMMIT":
        return "FLT_OK,MCOMMIT,2"
    if sub == "NOISE":
        return f"FLT_OK,NOISE,{f[2]},{f[3]}"
    raise NanoProtocolError(f"Cannot derive expected reply for {cmd!r}")


def parse_cap_line(line: str) -> Optional[dict[str, Any]]:
    """Parse `CAP,<board>,<pin>:<P|D|X>,...`; None when it is not a CAP reply."""
    fields = line.split(",")
    if len(fields) < 3 or fields[0] != "CAP":
        return None
    pins: dict[str, str] = {}
    for tok in fields[2:]:
        name, sep, kind = tok.partition(":")
        if not sep or kind not in ("P", "D", "X"):
            return None
        pins[name] = kind
    return {"board": fields[1], "pins": pins}


class BaseNanoDriver(abc.ABC):
    """Abstract interface for controlling the Arduino Nano pin fixture.

    Fault-profile logic is shared: subclasses provide `_lock`, `_flt_exchange`
    and `_require_fault_ready`; the protocol sequence itself lives here.
    """

    _desired_profile: FaultProfile = DEFAULT_PROFILE
    _fault_synced: bool = True

    @abc.abstractmethod
    def connect(self) -> None:
        ...

    @abc.abstractmethod
    def is_connected(self) -> bool:
        ...

    @abc.abstractmethod
    def configure_pins(self, input_pins: Sequence[int], output_pin: int) -> None:
        ...

    @abc.abstractmethod
    def execute_test(
        self,
        experiment_id: int,
        raw_values: Sequence[int],
        settle_ms: int,
    ) -> NanoReply:
        ...

    @abc.abstractmethod
    def safe(self) -> None:
        ...

    @abc.abstractmethod
    def close(self) -> None:
        ...

    # ---- fault profile (shared protocol sequence) ----
    @property
    def desired_fault_profile(self) -> FaultProfile:
        return self._desired_profile

    @property
    def fault_synced(self) -> bool:
        """True when the desired profile is verified on the Nano (or is the default on V1)."""
        return self._fault_synced

    def capabilities(self) -> Optional[dict[str, Any]]:
        return None

    def _flt_exchange(self, line: str) -> str:  # pragma: no cover - overridden
        raise NotImplementedError

    def _require_fault_ready(self) -> None:  # pragma: no cover - overridden
        raise NotImplementedError

    def _apply_profile(self, profile: FaultProfile) -> str:
        """Send the profile, verify with FLT,GET. Caller holds self._lock."""
        self._desired_profile = profile
        self._fault_synced = False
        for cmd in profile.wire_commands():
            reply = self._flt_exchange(cmd)
            if reply.startswith("ERR,"):
                raise NanoProtocolError(f"Nano rejected {cmd[:48]!r}: {reply}")
            expected = _expected_flt_ok(cmd)
            if reply != expected:
                raise NanoProtocolError(f"Unexpected reply to {cmd[:48]!r}: {reply!r} (expected {expected!r})")
        state = self._flt_exchange("FLT,GET")
        want = profile.expected_state_line()
        if state != want:
            raise NanoProtocolError(f"Fault state mismatch: expected {want!r}, Nano reported {state!r}")
        self._fault_synced = True
        return profile.digest()

    def configure_fault_profile(self, profile: FaultProfile) -> str:
        """Apply and verify a profile on the Nano; returns the verified digest."""
        with self._lock:  # type: ignore[attr-defined]
            self._require_fault_ready()
            return self._apply_profile(profile)

    def reset_fault_profile(self) -> str:
        return self.configure_fault_profile(DEFAULT_PROFILE)

    def get_fault_state(self) -> str:
        with self._lock:  # type: ignore[attr-defined]
            self._require_fault_ready()
            return self._flt_exchange("FLT,GET")


class NanoSerialDriver(BaseNanoDriver):
    """USB serial driver talking to Nano18PinFaultController.ino."""

    def __init__(
        self,
        port: str = "/dev/ttyUSB0",
        baudrate: int = 115200,
        serial_timeout_s: float = 1.0,
        test_timeout_s: float = 10.0,
        boot_delay_s: float = 2.0,
        handshake_timeout_s: float = 8.0,
        input_pins: Optional[Sequence[int]] = None,
        output_pin: int = 10,
        serial_device: Optional[Any] = None,
    ):
        self.port = port
        self.baudrate = baudrate
        self.serial_timeout_s = serial_timeout_s
        self.test_timeout_s = test_timeout_s
        self.boot_delay_s = boot_delay_s
        self.handshake_timeout_s = handshake_timeout_s
        self._input_pins = (
            [int(p) for p in input_pins]
            if input_pins is not None
            else [parse_arduino_pin(p) for p in ALL_NANO_PINS if p != "D10"]
        )
        self._output_pin = int(output_pin)
        self._serial = serial_device
        self._connected = False
        self._lock = threading.Lock()
        self._firmware_id = ""
        self._capabilities: Optional[dict[str, Any]] = None

    @property
    def firmware_id(self) -> str:
        return self._firmware_id

    def capabilities(self) -> Optional[dict[str, Any]]:
        return self._capabilities

    def _require_fault_ready(self) -> None:
        if not self.is_connected():
            raise NanoProtocolError("Nano is not connected")
        if self._firmware_id != FIRMWARE_ID:
            raise NanoProtocolError("firmware does not support fault profiles")

    def _flt_exchange(self, line: str) -> str:
        self._write_line(line)
        deadline = time.monotonic() + max(self.serial_timeout_s * 2.0, 2.0)
        while time.monotonic() < deadline:
            reply = self._read_line()
            if reply:
                return reply
        raise NanoProtocolError(f"Timed out waiting for Nano reply to {line[:48]!r}")

    def _read_capabilities(self) -> None:
        """Send CAP once; any non-CAP answer (e.g. ERR on V1) means no capabilities."""
        with self._lock:
            self._capabilities = None
            try:
                self._write_line("CAP")
                self._capabilities = parse_cap_line(self._read_line())
            except Exception as exc:
                logger.warning("CAP query failed: %s", exc)

    def _reapply_fault_profile(self) -> None:
        """After H and CFG: re-send the desired profile and verify (or fail closed)."""
        profile = self._desired_profile
        if self._firmware_id != FIRMWARE_ID:
            # V1 firmware cannot hold a profile; only the default behaviour is guaranteed.
            self._fault_synced = profile.mode == "default"
            return
        with self._lock:
            try:
                self._apply_profile(profile)
            except NanoProtocolError as exc:
                logger.warning("Could not re-apply fault profile after connect: %s", exc)

    def is_connected(self) -> bool:
        return self._connected and self._serial is not None and getattr(self._serial, "is_open", True)

    def _write_line(self, command: str) -> None:
        assert self._serial is not None
        self._serial.write((command + "\n").encode("ascii"))
        flush = getattr(self._serial, "flush", None)
        if callable(flush):
            flush()

    def _read_line(self) -> str:
        assert self._serial is not None
        raw = self._serial.readline()
        if isinstance(raw, bytes):
            return raw.decode("ascii", errors="replace").strip()
        return str(raw).strip()

    def connect(self) -> None:
        with self._lock:
            if self._serial is None:
                import serial
                self._serial = serial.Serial(
                    self.port,
                    baudrate=self.baudrate,
                    timeout=self.serial_timeout_s,
                    write_timeout=self.serial_timeout_s,
                )

            if self.boot_delay_s > 0:
                time.sleep(self.boot_delay_s)

            reset_input = getattr(self._serial, "reset_input_buffer", None)
            if callable(reset_input):
                reset_input()

            deadline = time.monotonic() + self.handshake_timeout_s
            ready = False
            while time.monotonic() < deadline:
                self._write_line("H")
                reply = self._read_line()
                if reply == "READY" or reply.startswith("READY,"):
                    ready = True
                    self._firmware_id = reply.partition(",")[2].strip()
                    break

            if not ready:
                self._connected = False
                raise NanoProtocolError(
                    f"Nano on {self.port} did not answer READY within {self.handshake_timeout_s:.1f}s"
                )

            self._connected = True

        self.configure_pins(self._input_pins, self._output_pin)
        self._read_capabilities()
        self._reapply_fault_profile()

    def configure_pins(self, input_pins: Sequence[int], output_pin: int) -> None:
        if not (MIN_INPUT_PINS <= len(input_pins) <= MAX_INPUT_PINS):
            raise ValueError(
                f"Expected {MIN_INPUT_PINS}..{MAX_INPUT_PINS} input pins, got {len(input_pins)}"
            )
        pins = [int(p) for p in input_pins]
        out_pin = int(output_pin)
        for p in [*pins, out_pin]:
            if p not in ALLOWED_PIN_NUMBERS:
                raise ValueError(f"Arduino GPIO {p} is not in allowed pins {sorted(ALLOWED_PIN_NUMBERS)}")
        if len(set([*pins, out_pin])) != len(pins) + 1:
            raise ValueError("All configured input and output pins must be distinct")

        with self._lock:
            if not self.is_connected():
                raise NanoProtocolError("Nano is not connected")
            joined = ",".join(str(p) for p in pins)
            cmd = f"CFG,{len(pins)},{joined},{out_pin}"
            self._write_line(cmd)
            deadline = time.monotonic() + max(self.serial_timeout_s * 2.0, 2.0)
            while time.monotonic() < deadline:
                reply = self._read_line()
                if not reply:
                    continue
                expected = f"CFG_OK,{len(pins)},{joined},{out_pin}"
                if reply == expected:
                    self._input_pins = pins
                    self._output_pin = out_pin
                    return
                if reply.startswith("ERR,") or reply.startswith("CFG_OK,"):
                    raise NanoProtocolError(f"Nano pin configuration failed: {reply}")
                raise NanoProtocolError(f"Unexpected reply to CFG: {reply!r}")
            raise NanoProtocolError("Timed out waiting for Nano CFG_OK")

    def execute_test(
        self,
        experiment_id: int,
        raw_values: Sequence[int],
        settle_ms: int,
    ) -> NanoReply:
        if len(raw_values) != len(self._input_pins):
            raise ValueError(
                f"Expected {len(self._input_pins)} PWM values, got {len(raw_values)}"
            )
        values = [int(v) for v in raw_values]

        with self._lock:
            if not self.is_connected():
                raise NanoProtocolError("Nano is not connected")

            joined = ",".join(str(v) for v in values)
            cmd = f"T,{experiment_id},{len(values)},{joined},{int(settle_ms)}"
            self._write_line(cmd)
            deadline = time.monotonic() + max(self.test_timeout_s, settle_ms / 1000.0 + 3.0)
            while time.monotonic() < deadline:
                reply = self._read_line()
                if not reply:
                    continue
                if reply.startswith("ERR,"):
                    raise NanoProtocolError(f"Nano rejected test {experiment_id}: {reply}")
                if reply.startswith("R,"):
                    return _parse_nano_reply_line(reply, experiment_id, len(values))
                raise NanoProtocolError(f"Unexpected serial line during test {experiment_id}: {reply!r}")

            raise NanoProtocolError(f"Timed out waiting for Nano reply for test {experiment_id}")

    def safe(self) -> None:
        with self._lock:
            if not self.is_connected():
                return
            try:
                self._write_line("SAFE")
                self._read_line()
            except Exception as exc:
                logger.warning("Failed sending SAFE to Nano: %s", exc)

    def close(self) -> None:
        self.safe()
        with self._lock:
            self._connected = False
            if self._serial is not None and getattr(self._serial, "is_open", True):
                try:
                    self._serial.close()
                except Exception as exc:
                    logger.warning("Error closing Nano serial port: %s", exc)


class MockNanoDriver(BaseNanoDriver):
    """In-process Nano mock backed by FirmwareModel.

    Every operation (CFG, T, FLT, CAP) goes through the same wire lines the
    serial driver sends, so the mock exercises the real protocol. When
    `fault_boxes` is given and no fault profile has been configured, the old
    explicit-box evaluation is kept for the legacy 4-pin path.
    """

    def __init__(
        self,
        fault_boxes: Optional[Sequence[Sequence[tuple[int, int]]]] = None,
        step_delay_s: float = 0.0,
        connected: bool = True,
        input_pins: Optional[Sequence[int]] = None,
        output_pin: int = 10,
        fault_profile: Optional[FaultProfile] = None,
    ):
        self._explicit_fault_boxes = fault_boxes
        self.step_delay_s = step_delay_s
        self._connected = connected
        self._input_pins = (
            [int(p) for p in input_pins]
            if input_pins is not None
            else [parse_arduino_pin(p) for p in ALL_NANO_PINS if p != "D10"]
        )
        self._output_pin = int(output_pin)
        self.last_pwm: list[int] = [0] * len(self._input_pins)
        self.last_output_active: bool = False
        self.history: list[tuple[int, list[int], int]] = []
        self._lock = threading.Lock()
        self.model = FirmwareModel()
        cfg_reply = self.model.handle_line(self._cfg_line(self._input_pins, self._output_pin))
        if not cfg_reply.startswith("CFG_OK,"):
            # Legacy callers may build mocks outside the 4..17 pin range; keep them working.
            self.model.inputs = list(self._input_pins)
            self.model.output = self._output_pin
        self._capabilities = parse_cap_line(self.model.handle_line("CAP"))
        if fault_profile is not None:
            with self._lock:
                self._apply_profile(fault_profile)

    @staticmethod
    def _cfg_line(pins: Sequence[int], out_pin: int) -> str:
        return f"CFG,{len(pins)},{','.join(str(p) for p in pins)},{out_pin}"

    @property
    def firmware_id(self) -> str:
        return FIRMWARE_ID

    def capabilities(self) -> Optional[dict[str, Any]]:
        return self._capabilities

    def _require_fault_ready(self) -> None:
        if not self._connected:
            raise NanoProtocolError("Mock Nano is disconnected")

    def _flt_exchange(self, line: str) -> str:
        return self.model.handle_line(line)

    def connect(self) -> None:
        self._connected = True

    def is_connected(self) -> bool:
        return self._connected

    def configure_pins(self, input_pins: Sequence[int], output_pin: int) -> None:
        if not (MIN_INPUT_PINS <= len(input_pins) <= MAX_INPUT_PINS):
            raise ValueError(
                f"Expected {MIN_INPUT_PINS}..{MAX_INPUT_PINS} input pins, got {len(input_pins)}"
            )
        pins = [int(p) for p in input_pins]
        out_pin = int(output_pin)
        for p in [*pins, out_pin]:
            if p not in ALLOWED_PIN_NUMBERS:
                raise ValueError(f"Arduino GPIO {p} is not allowed")
        if len(set([*pins, out_pin])) != len(pins) + 1:
            raise ValueError("All configured input and output pins must be distinct")
        with self._lock:
            if not self._connected:
                raise NanoProtocolError("Mock Nano is disconnected")
            cmd = self._cfg_line(pins, out_pin)
            reply = self.model.handle_line(cmd)
            if reply != f"CFG_OK,{cmd[4:]}":
                raise NanoProtocolError(f"Nano pin configuration failed: {reply}")
            self._input_pins = pins
            self._output_pin = out_pin
            self.last_pwm = [0] * len(pins)
            self.last_output_active = False

    def execute_test(
        self,
        experiment_id: int,
        raw_values: Sequence[int],
        settle_ms: int,
    ) -> NanoReply:
        if len(raw_values) != len(self._input_pins):
            raise ValueError(
                f"Expected {len(self._input_pins)} PWM values, got {len(raw_values)}"
            )
        values = [int(v) for v in raw_values]
        if self.step_delay_s > 0:
            time.sleep(self.step_delay_s)

        with self._lock:
            if not self._connected:
                raise NanoProtocolError("Mock Nano is disconnected")
            legacy = self._explicit_fault_boxes is not None and self._desired_profile.mode == "default"
            if legacy:
                failed = any(
                    all(lo <= val <= hi for val, (lo, hi) in zip(values, box))
                    for box in self._explicit_fault_boxes
                )
                out_active = not failed
                out_working = not failed
                raw_line = (
                    f"R,{experiment_id},{'F' if failed else 'P'},"
                    f"{','.join('1' for _ in values)},{1 if out_active else 0},{1 if out_working else 0}"
                )
                reply = NanoReply(
                    experiment_id=experiment_id,
                    passed=not failed,
                    input_working=[True for _ in values],
                    output_active=out_active,
                    output_working=out_working,
                    raw_line=raw_line,
                )
            else:
                line = f"T,{experiment_id},{len(values)},{','.join(str(v) for v in values)},{int(settle_ms)}"
                raw_line = self.model.handle_line(line)
                if raw_line.startswith("ERR,"):
                    raise NanoProtocolError(f"Nano rejected test {experiment_id}: {raw_line}")
                reply = _parse_nano_reply_line(raw_line, experiment_id, len(values))
            self.last_pwm = list(values)
            self.last_output_active = reply.output_active
            self.history.append((experiment_id, list(values), int(settle_ms)))
            return reply

    def safe(self) -> None:
        with self._lock:
            self.last_pwm = [0] * len(self._input_pins)
            self.last_output_active = False

    def close(self) -> None:
        self.safe()
        self._connected = False

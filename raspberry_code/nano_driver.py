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

logger = logging.getLogger(__name__)

# Matches Nano5LedFaultController.ino Option A default fault box (0..255 PWM).
DEFAULT_OPTION_A_FAULT_BOXES: tuple[tuple[tuple[int, int], ...], ...] = (
    ((62, 193), (78, 216), (39, 193), (54, 185)),
)


class NanoProtocolError(RuntimeError):
    """Raised on serial transport, timeout, or framing errors (not DUT failure)."""


def parse_arduino_pin(pin_spec: str | int) -> int:
    """Parse an Arduino pin label ('D3', 'A0', 3) into a GPIO pin number (2..19).

    Pins 0 and 1 are reserved for hardware UART RX/TX and rejected.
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
            if analog_idx < 0 or analog_idx > 5:
                raise ValueError(f"Analog pin out of range (A0..A5): {pin_spec!r}")
            pin_num = 14 + analog_idx
        else:
            pin_num = int(text)
    else:
        raise ValueError(f"Unsupported pin type: {type(pin_spec).__name__}")

    if pin_num < 2 or pin_num > 19:
        raise ValueError(f"Arduino pin {pin_spec!r} (GPIO {pin_num}) must be between 2 and 19")
    return pin_num


def format_arduino_pin(pin_num: int) -> str:
    """Format a GPIO number into a readable Arduino pin label."""
    if 14 <= pin_num <= 19:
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

    @property
    def input_pin_numbers(self) -> list[int]:
        return [spec.pin_number for spec in self.inputs.values()]

    @property
    def output_pin_number(self) -> int:
        first_output = next(iter(self.outputs.values()))
        return first_output.pin_number

    def to_public_dict(self) -> dict[str, Any]:
        return {
            "serial_port": self.serial_port,
            "baudrate": self.baudrate,
            "default_settle_ms": self.default_settle_ms,
            "inputs": {k: v.to_public_dict() for k, v in self.inputs.items()},
            "outputs": {k: v.to_public_dict() for k, v in self.outputs.items()},
        }


def load_bench_config(
    path: str | Path,
    serial_port_override: Optional[str] = None,
    pin_overrides: Optional[dict[str, str | int]] = None,
) -> BenchConfig:
    """Load bench_config.json and validate all configurable Arduino pins."""
    with open(path, "r", encoding="utf-8") as fh:
        raw = json.load(fh)

    overrides = dict(pin_overrides or {})
    inputs: dict[str, ChannelSpec] = {}
    for name, cfg in raw.get("inputs", {}).items():
        pin_raw = overrides.get(name, cfg["pin"])
        pin_num = parse_arduino_pin(pin_raw)
        pin_label = str(pin_raw).upper() if isinstance(pin_raw, str) and pin_raw.strip().upper().startswith(("D", "A")) else format_arduino_pin(pin_num)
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

    outputs: dict[str, ChannelSpec] = {}
    for name, cfg in raw.get("outputs", {}).items():
        pin_raw = overrides.get(name, cfg["pin"])
        pin_num = parse_arduino_pin(pin_raw)
        pin_label = str(pin_raw).upper() if isinstance(pin_raw, str) and pin_raw.strip().upper().startswith(("D", "A")) else format_arduino_pin(pin_num)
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

    if len(inputs) != 4:
        raise ValueError(f"Expected 4 configured input channels, found {len(inputs)}")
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


class BaseNanoDriver(abc.ABC):
    """Abstract interface for controlling the 5-LED Arduino Nano fixture."""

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


class NanoSerialDriver(BaseNanoDriver):
    """USB serial driver talking to Nano5LedFaultController.ino."""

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
        self._input_pins = list(input_pins) if input_pins is not None else [3, 5, 6, 9]
        self._output_pin = int(output_pin)
        self._serial = serial_device
        self._connected = False
        self._lock = threading.Lock()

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
                    break

            if not ready:
                self._connected = False
                raise NanoProtocolError(
                    f"Nano on {self.port} did not answer READY within {self.handshake_timeout_s:.1f}s"
                )

            self._connected = True

        self.configure_pins(self._input_pins, self._output_pin)

    def configure_pins(self, input_pins: Sequence[int], output_pin: int) -> None:
        if len(input_pins) != 4:
            raise ValueError(f"Expected 4 input pins, got {len(input_pins)}")
        pins = [int(p) for p in input_pins]
        out_pin = int(output_pin)

        with self._lock:
            if not self.is_connected():
                raise NanoProtocolError("Nano is not connected")
            cmd = f"CFG,{pins[0]},{pins[1]},{pins[2]},{pins[3]},{out_pin}"
            self._write_line(cmd)
            deadline = time.monotonic() + max(self.serial_timeout_s * 2.0, 2.0)
            while time.monotonic() < deadline:
                reply = self._read_line()
                if not reply:
                    continue
                expected = f"CFG_OK,{pins[0]},{pins[1]},{pins[2]},{pins[3]},{out_pin}"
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
        if len(raw_values) != 4:
            raise ValueError(f"Expected 4 PWM values, got {len(raw_values)}")
        values = [int(v) for v in raw_values]

        with self._lock:
            if not self.is_connected():
                raise NanoProtocolError("Nano is not connected")

            cmd = f"T,{experiment_id},{values[0]},{values[1]},{values[2]},{values[3]},{int(settle_ms)}"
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
    """In-process Option A Nano mock for testing without physical hardware."""

    def __init__(
        self,
        fault_boxes: Optional[Sequence[Sequence[tuple[int, int]]]] = None,
        step_delay_s: float = 0.0,
        connected: bool = True,
        input_pins: Optional[Sequence[int]] = None,
        output_pin: int = 10,
    ):
        self.fault_boxes = fault_boxes if fault_boxes is not None else DEFAULT_OPTION_A_FAULT_BOXES
        self.step_delay_s = step_delay_s
        self._connected = connected
        self._input_pins = list(input_pins) if input_pins is not None else [3, 5, 6, 9]
        self._output_pin = int(output_pin)
        self.last_pwm: list[int] = [0, 0, 0, 0]
        self.last_output_active: bool = False
        self.history: list[tuple[int, list[int], int]] = []
        self._lock = threading.Lock()

    def connect(self) -> None:
        self._connected = True

    def is_connected(self) -> bool:
        return self._connected

    def configure_pins(self, input_pins: Sequence[int], output_pin: int) -> None:
        if len(input_pins) != 4:
            raise ValueError(f"Expected 4 input pins, got {len(input_pins)}")
        with self._lock:
            if not self._connected:
                raise NanoProtocolError("Mock Nano is disconnected")
            self._input_pins = [int(p) for p in input_pins]
            self._output_pin = int(output_pin)

    def execute_test(
        self,
        experiment_id: int,
        raw_values: Sequence[int],
        settle_ms: int,
    ) -> NanoReply:
        if len(raw_values) != 4:
            raise ValueError(f"Expected 4 PWM values, got {len(raw_values)}")
        values = [int(v) for v in raw_values]
        if self.step_delay_s > 0:
            time.sleep(self.step_delay_s)

        with self._lock:
            if not self._connected:
                raise NanoProtocolError("Mock Nano is disconnected")
            failed = any(
                all(lo <= val <= hi for val, (lo, hi) in zip(values, box))
                for box in self.fault_boxes
            )
            out_active = not failed
            out_working = not failed
            self.last_pwm = list(values)
            self.last_output_active = out_active
            self.history.append((experiment_id, list(values), int(settle_ms)))
            raw_line = (
                f"R,{experiment_id},{'F' if failed else 'P'},"
                f"{','.join('1' for _ in values)},{1 if out_active else 0},{1 if out_working else 0}"
            )
            return NanoReply(
                experiment_id=experiment_id,
                passed=not failed,
                input_working=[True for _ in values],
                output_active=out_active,
                output_working=out_working,
                raw_line=raw_line,
            )

    def safe(self) -> None:
        with self._lock:
            self.last_pwm = [0, 0, 0, 0]
            self.last_output_active = False

    def close(self) -> None:
        self.safe()
        self._connected = False

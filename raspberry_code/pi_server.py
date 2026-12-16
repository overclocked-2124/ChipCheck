"""FastAPI bridge server running on the Raspberry Pi.

Exposes the hardware-abstracted APIs between the laptop backend/UI and
the Arduino Nano connected on USB serial (/dev/ttyUSB0):
  1. POST /api/tests   - validate logical inputs, resolve pins, dispatch to Nano
  2. GET  /api/results - return live board channel state and recorded results
  3. POST /api/config  - dynamically select which Nano pin is the testing output
"""

from __future__ import annotations

import argparse
import hmac
import logging
import sys
import threading
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Optional

from fastapi import Body, Depends, FastAPI, Header, HTTPException, Query, status
from pydantic import BaseModel, Field

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from raspberry_code.nano_driver import (
    BaseNanoDriver,
    BenchConfig,
    MockNanoDriver,
    NanoReply,
    NanoSerialDriver,
    NanoProtocolError,
    load_bench_config,
)
from raspberry_code.fault_profile import FaultProfile

logger = logging.getLogger(__name__)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class SubmitTestRequest(BaseModel):
    campaign_id: str = Field(..., min_length=1)
    experiment_id: int = Field(..., ge=0)
    phase: str = Field(default="discovery")
    inputs: dict[str, float | int | bool]
    settle_ms: Optional[int] = Field(default=None, ge=0, le=10000)


class ConfigureOutputPinRequest(BaseModel):
    output_pin: str = Field(..., min_length=1)
    campaign_id: Optional[str] = None


class LeaseRequest(BaseModel):
    holder: str = Field(..., min_length=1)
    ttl_s: float = Field(default=30.0, gt=0, le=3600)


class PiBridgeState:
    """Thread-safe in-memory state for live board visualization and history."""

    def __init__(self, config: BenchConfig):
        self.config = config
        self.lock = threading.Lock()
        self.active_campaign_id: Optional[str] = None
        self.active_experiment_id: Optional[int] = None
        self.campaigns: dict[str, dict[int, dict[str, Any]]] = {}
        self.live_state: dict[str, Any] = {
            "experiment_id": None,
            "status": "IDLE",
            "channels": self.idle_channels(),
            "updated_at": _utc_now_iso(),
        }

    def idle_channels(self, cfg: Optional[BenchConfig] = None) -> list[dict[str, Any]]:
        target = cfg or self.config
        channels = [
            {
                "name": spec.name,
                "role": spec.role,
                "kind": spec.kind,
                "pin": spec.pin,
                "mode": spec.mode,
                "value": 0.0,
                "unit": spec.unit,
                "raw": 0,
                "normalized": 0.0,
                "active": False,
                "working": None,
            }
            for spec in target.inputs.values()
        ]
        for spec in target.outputs.values():
            channels.append({
                "name": spec.name,
                "role": spec.role,
                "kind": spec.kind,
                "pin": spec.pin,
                "mode": spec.mode,
                "value": 0,
                "unit": spec.unit,
                "raw": 0,
                "normalized": 0.0,
                "active": False,
                "working": None,
            })
        return channels


def _quantize_inputs(
    config: BenchConfig,
    raw_inputs: dict[str, float | int | bool],
) -> tuple[dict[str, float], list[int], list[dict[str, Any]], list[dict[str, Any]]]:
    expected_keys = set(config.inputs.keys())
    provided_keys = set(raw_inputs.keys())
    missing = sorted(expected_keys - provided_keys)
    unknown = sorted(provided_keys - expected_keys)
    if missing or unknown:
        parts = []
        if missing:
            parts.append(f"missing inputs: {missing}")
        if unknown:
            parts.append(f"unknown inputs: {unknown}")
        raise HTTPException(status_code=400, detail="; ".join(parts))

    normalized_inputs: dict[str, float] = {}
    raw_values: list[int] = []
    applied_inputs: list[dict[str, Any]] = []
    running_channels: list[dict[str, Any]] = []

    for name, spec in config.inputs.items():
        val = raw_inputs[name]
        if isinstance(val, bool) or not isinstance(val, (int, float)):
            raise HTTPException(
                status_code=400,
                detail=f"Input '{name}' must be a number, got {type(val).__name__}",
            )
        fval = float(val)
        if fval < spec.min_val - 1e-9 or fval > spec.max_val + 1e-9:
            raise HTTPException(
                status_code=400,
                detail=f"Input '{name}'={fval} outside allowed range [{spec.min_val}, {spec.max_val}]",
            )
        clamped = min(max(fval, spec.min_val), spec.max_val)
        span = spec.max_val - spec.min_val
        raw_code = int(round(((clamped - spec.min_val) / span) * spec.raw_max))
        raw_code = min(max(raw_code, 0), spec.raw_max)
        norm = round(raw_code / spec.raw_max, 4)

        normalized_inputs[name] = clamped
        raw_values.append(raw_code)
        applied_inputs.append({
            "name": spec.name,
            "kind": spec.kind,
            "pin": spec.pin,
            "mode": spec.mode,
            "value": clamped,
            "unit": spec.unit,
            "raw": raw_code,
        })
        running_channels.append({
            "name": spec.name,
            "role": "input",
            "kind": spec.kind,
            "pin": spec.pin,
            "mode": spec.mode,
            "value": clamped,
            "unit": spec.unit,
            "raw": raw_code,
            "normalized": norm,
            "active": raw_code > 0,
            "working": None,
        })

    for spec in config.outputs.values():
        running_channels.append({
            "name": spec.name,
            "role": "output",
            "kind": spec.kind,
            "pin": spec.pin,
            "mode": spec.mode,
            "value": 0,
            "unit": spec.unit,
            "raw": 0,
            "normalized": 0.0,
            "active": False,
            "working": None,
        })

    return normalized_inputs, raw_values, applied_inputs, running_channels


def _build_completed_channels(
    config: BenchConfig,
    normalized_inputs: dict[str, float],
    raw_values: list[int],
    reply: NanoReply,
) -> list[dict[str, Any]]:
    channels: list[dict[str, Any]] = []
    for idx, (name, spec) in enumerate(config.inputs.items()):
        raw_code = raw_values[idx]
        in_ok = reply.input_working[idx] if idx < len(reply.input_working) else True
        channels.append({
            "name": spec.name,
            "role": "input",
            "kind": spec.kind,
            "pin": spec.pin,
            "mode": spec.mode,
            "value": normalized_inputs[name],
            "unit": spec.unit,
            "raw": raw_code,
            "normalized": round(raw_code / spec.raw_max, 4),
            "active": raw_code > 0,
            "working": in_ok,
        })

    for spec in config.outputs.values():
        channels.append({
            "name": spec.name,
            "role": "output",
            "kind": spec.kind,
            "pin": spec.pin,
            "mode": spec.mode,
            "value": 1 if reply.output_active else 0,
            "unit": spec.unit,
            "raw": 1 if reply.output_active else 0,
            "normalized": 1.0 if reply.output_active else 0.0,
            "active": reply.output_active,
            "working": reply.output_working,
        })
    return channels


def _build_metrics(
    config: BenchConfig,
    normalized_inputs: dict[str, float],
    reply: NanoReply,
) -> dict[str, Any]:
    metrics: dict[str, Any] = {}
    for spec in config.outputs.values():
        metric_key = spec.metric_name or "output_working"
        metrics[metric_key] = 1 if reply.output_working else 0
    for idx, name in enumerate(config.inputs.keys()):
        in_ok = reply.input_working[idx] if idx < len(reply.input_working) else True
        metrics[f"{name}_working"] = 1 if in_ok else 0
        metrics[name] = normalized_inputs[name]
    return metrics


def create_app(
    config: BenchConfig,
    driver: BaseNanoDriver,
    token: Optional[str] = None,
    clock: Callable[[], float] = time.monotonic,
) -> FastAPI:
    """Create the Raspberry Pi FastAPI bridge application.

    `clock` is a monotonic clock used only for lease expiry (injectable for tests).
    """
    state = PiBridgeState(config)
    lease: dict[str, Any] = {"holder": None, "ttl_s": 0.0, "expires_at": 0.0}
    fault_error: dict[str, Optional[str]] = {"message": None}

    def _lease_holder() -> Optional[str]:
        """Current lease holder, expiring a stale lease. Caller holds state.lock."""
        if lease["holder"] is not None and clock() >= lease["expires_at"]:
            lease["holder"] = None
        return lease["holder"]

    def _lease_view() -> Optional[dict[str, Any]]:
        holder = _lease_holder()
        if holder is None:
            return None
        return {"holder": holder, "expires_in_s": round(max(0.0, lease["expires_at"] - clock()), 3)}

    def _check_lease(caller: Optional[str], renew: bool = False) -> None:
        """409 when a lease is held by someone other than `caller`. Caller holds state.lock."""
        holder = _lease_holder()
        if holder is None:
            return
        if caller != holder:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Bench is leased by campaign '{holder}'",
            )
        if renew:
            lease["expires_at"] = clock() + lease["ttl_s"]

    def _fault_state_view() -> dict[str, Any]:
        profile = driver.desired_fault_profile
        return {
            "source": "default" if profile.mode == "default" else "override",
            "profile": profile.to_dict(),
            "digest": profile.digest(),
            "synced": bool(driver.is_connected() and driver.fault_synced),
            "error": fault_error["message"],
        }

    def _fault_status_view() -> dict[str, Any]:
        view = _fault_state_view()
        return {
            "source": view["source"],
            "mode": view["profile"]["mode"],
            "label": view["profile"]["label"],
            "digest": view["digest"],
            "synced": view["synced"],
        }

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        if not driver.is_connected():
            try:
                driver.connect()
                logger.info("Connected to Arduino Nano on %s", state.config.serial_port)
            except Exception as exc:
                logger.warning("Nano not ready at startup (%s): %s", state.config.serial_port, exc)
        yield
        try:
            driver.safe()
        finally:
            driver.close()

    app = FastAPI(
        title="ChipCheck Raspberry Pi Bridge",
        version="1.1.0",
        lifespan=lifespan,
    )
    app.state.bridge = state
    app.state.driver = driver

    def verify_auth(authorization: Optional[str] = Header(default=None)) -> None:
        if not token:
            return
        expected = f"Bearer {token}"
        if not authorization or not hmac.compare_digest(authorization, expected):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Unauthorized",
            )

    def _run_test_worker(
        cfg_snapshot: BenchConfig,
        campaign_id: str,
        experiment_id: int,
        normalized_inputs: dict[str, float],
        raw_values: list[int],
        settle_ms: int,
        started_monotonic: float,
    ) -> None:
        try:
            reply = driver.execute_test(experiment_id, raw_values, settle_ms)
            duration_ms = int(round((time.monotonic() - started_monotonic) * 1000))
            completed_at = _utc_now_iso()
            channels = _build_completed_channels(cfg_snapshot, normalized_inputs, raw_values, reply)
            metrics = _build_metrics(cfg_snapshot, normalized_inputs, reply)
            with state.lock:
                rec = state.campaigns[campaign_id][experiment_id]
                rec["status"] = "COMPLETED"
                rec["metrics"] = metrics
                rec["channels"] = channels
                rec["passed"] = reply.passed
                rec["verdict"] = "PASS" if reply.passed else "FAIL"
                rec["nano_raw_reply"] = reply.raw_line
                rec["duration_ms"] = duration_ms
                rec["completed_at"] = completed_at
                rec["error"] = None
                state.live_state = {
                    "experiment_id": experiment_id,
                    "status": "COMPLETED",
                    "channels": channels,
                    "updated_at": completed_at,
                }
                if state.active_experiment_id == experiment_id:
                    state.active_experiment_id = None
        except Exception as exc:
            duration_ms = int(round((time.monotonic() - started_monotonic) * 1000))
            completed_at = _utc_now_iso()
            with state.lock:
                rec = state.campaigns[campaign_id][experiment_id]
                rec["status"] = "FAILED"
                rec["metrics"] = {"error": str(exc)}
                rec["passed"] = None
                rec["verdict"] = "ERROR"
                rec["duration_ms"] = duration_ms
                rec["completed_at"] = completed_at
                rec["error"] = str(exc)
                state.live_state = {
                    "experiment_id": experiment_id,
                    "status": "FAILED",
                    "channels": rec["channels"],
                    "updated_at": completed_at,
                }
                if state.active_experiment_id == experiment_id:
                    state.active_experiment_id = None

    @app.post("/api/config")
    def configure_output_pin(
        req: ConfigureOutputPinRequest,
        campaign_id: Optional[str] = Query(default=None),
        x_campaign_id: Optional[str] = Header(default=None),
        _: None = Depends(verify_auth),
    ) -> dict[str, Any]:
        if not driver.is_connected():
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Arduino Nano is disconnected",
            )

        with state.lock:
            _check_lease(req.campaign_id or campaign_id or x_campaign_id)
            if state.active_experiment_id is not None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Cannot reconfigure pins while experiment {state.active_experiment_id} is running",
                )
            try:
                new_config = state.config.with_output_pin(req.output_pin)
            except ValueError as exc:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

            if new_config.output_pin in driver.desired_fault_profile.referenced_pins():
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        f"Pin {new_config.output_pin} is used by the active fault profile; "
                        "reset or edit it first"
                    ),
                )

            try:
                driver.configure_pins(new_config.input_pin_numbers, new_config.output_pin_number)
            except Exception as exc:
                raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

            state.config = new_config
            state.live_state = {
                "experiment_id": None,
                "status": "IDLE",
                "channels": state.idle_channels(new_config),
                "updated_at": _utc_now_iso(),
            }
            return {
                "ok": True,
                "output_pin": new_config.output_pin,
                "input_pins": list(new_config.inputs.keys()),
                "bench_config": new_config.to_public_dict(),
            }

    @app.post("/api/tests", status_code=status.HTTP_202_ACCEPTED)
    def submit_test(
        req: SubmitTestRequest,
        _: None = Depends(verify_auth),
    ) -> dict[str, Any]:
        if not driver.is_connected():
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Arduino Nano is disconnected",
            )

        with state.lock:
            _check_lease(req.campaign_id, renew=True)
            if state.active_experiment_id is not None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Nano is busy running experiment {state.active_experiment_id}",
                )
            if not driver.fault_synced:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="fault profile not synchronized",
                )
            cfg_snapshot = state.config
            normalized_inputs, raw_values, applied_inputs, running_channels = _quantize_inputs(
                cfg_snapshot, req.inputs
            )
            settle_ms = req.settle_ms if req.settle_ms is not None else cfg_snapshot.default_settle_ms
            received_at = _utc_now_iso()
            started_monotonic = time.monotonic()

            campaign_tests = state.campaigns.setdefault(req.campaign_id, {})
            if req.experiment_id in campaign_tests:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Duplicate experiment_id {req.experiment_id} in campaign '{req.campaign_id}'",
                )

            state.active_campaign_id = req.campaign_id
            state.active_experiment_id = req.experiment_id
            campaign_tests[req.experiment_id] = {
                "experiment_id": req.experiment_id,
                "phase": req.phase,
                "status": "RUNNING",
                "inputs": normalized_inputs,
                "metrics": {},
                "channels": running_channels,
                "passed": None,
                "verdict": "PENDING",
                "nano_raw_reply": None,
                "duration_ms": None,
                "started_at": received_at,
                "completed_at": None,
                "error": None,
            }
            state.live_state = {
                "experiment_id": req.experiment_id,
                "status": "RUNNING",
                "channels": running_channels,
                "updated_at": received_at,
            }

        worker = threading.Thread(
            target=_run_test_worker,
            args=(
                cfg_snapshot,
                req.campaign_id,
                req.experiment_id,
                normalized_inputs,
                raw_values,
                settle_ms,
                started_monotonic,
            ),
            daemon=True,
        )
        worker.start()

        return {
            "accepted": True,
            "campaign_id": req.campaign_id,
            "experiment_id": req.experiment_id,
            "status": "RUNNING",
            "applied_inputs": applied_inputs,
            "received_at": received_at,
            "error": None,
        }

    # ---- lease ----
    @app.post("/api/lease")
    def acquire_lease(req: LeaseRequest, _: None = Depends(verify_auth)) -> dict[str, Any]:
        with state.lock:
            holder = _lease_holder()
            if holder is not None and holder != req.holder:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Bench is leased by campaign '{holder}'",
                )
            lease["holder"] = req.holder
            lease["ttl_s"] = float(req.ttl_s)
            lease["expires_at"] = clock() + float(req.ttl_s)
            return _lease_view()  # type: ignore[return-value]

    @app.delete("/api/lease")
    def release_lease(
        holder: str = Query(..., min_length=1),
        _: None = Depends(verify_auth),
    ) -> dict[str, Any]:
        with state.lock:
            current = _lease_holder()
            if current is None:
                return {"released": False, "lease": None}
            if current != holder:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Bench is leased by campaign '{current}'",
                )
            lease["holder"] = None
            return {"released": True, "lease": None}

    # ---- fault profile ----
    @app.get("/api/fault-profile")
    def get_fault_profile(_: None = Depends(verify_auth)) -> dict[str, Any]:
        with state.lock:
            return _fault_state_view()

    def _apply_fault(
        make_profile: Callable[[], Any],
        campaign_id: Optional[str],
        reset: bool,
    ) -> dict[str, Any]:
        if not driver.is_connected():
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Arduino Nano is disconnected",
            )
        with state.lock:
            _check_lease(campaign_id)
            if state.active_experiment_id is not None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Cannot change the fault profile while experiment {state.active_experiment_id} is running",
                )
            profile = None
            if not reset:
                try:
                    profile = make_profile().validate(list(state.config.inputs.keys()))
                except (ValueError, TypeError, KeyError, AttributeError) as exc:  # FaultProfileError is a ValueError
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
            try:
                if reset:
                    driver.reset_fault_profile()
                else:
                    driver.configure_fault_profile(profile)
            except NanoProtocolError as exc:
                fault_error["message"] = str(exc)
                raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
            except Exception as exc:  # serial I/O failures
                fault_error["message"] = str(exc)
                raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
            fault_error["message"] = None
            return _fault_state_view()

    @app.post("/api/fault-profile")
    def set_fault_profile(
        body: dict[str, Any] = Body(...),
        campaign_id: Optional[str] = Query(default=None),
        x_campaign_id: Optional[str] = Header(default=None),
        _: None = Depends(verify_auth),
    ) -> dict[str, Any]:
        return _apply_fault(
            lambda: FaultProfile.from_dict(body), campaign_id or x_campaign_id, reset=False
        )

    @app.delete("/api/fault-profile")
    def reset_fault_profile(
        campaign_id: Optional[str] = Query(default=None),
        x_campaign_id: Optional[str] = Header(default=None),
        _: None = Depends(verify_auth),
    ) -> dict[str, Any]:
        return _apply_fault(lambda: None, campaign_id or x_campaign_id, reset=True)

    @app.get("/api/results")
    def get_results(
        campaign_id: Optional[str] = Query(default=None),
        experiment_id: Optional[int] = Query(default=None, ge=0),
        since_id: Optional[int] = Query(default=None, ge=-1),
        limit: int = Query(default=500, ge=0, le=5000),
        _: None = Depends(verify_auth),
    ) -> dict[str, Any]:
        with state.lock:
            target_campaign = campaign_id or state.active_campaign_id
            items: list[dict[str, Any]] = []
            if target_campaign and target_campaign in state.campaigns:
                tests = state.campaigns[target_campaign]
                if experiment_id is not None:
                    if experiment_id in tests:
                        items = [dict(tests[experiment_id])]
                else:
                    ordered = [
                        dict(tests[eid])
                        for eid in sorted(tests.keys())
                        if since_id is None or eid > since_id
                    ]
                    items = ordered[:limit] if limit > 0 else []

            return {
                "campaign_id": target_campaign,
                "device_connected": driver.is_connected(),
                "active_experiment_id": state.active_experiment_id,
                "bench_config": state.config.to_public_dict(),
                "live_state": dict(state.live_state),
                "fault_status": _fault_status_view(),
                "lease": _lease_view(),
                "capabilities": driver.capabilities(),
                "count": len(items),
                "items": items,
            }

    return app


def main() -> int:
    parser = argparse.ArgumentParser(description="ChipCheck Raspberry Pi Bridge Server")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8001)
    parser.add_argument(
        "--config",
        default=str(Path(__file__).resolve().parent / "bench_config.json"),
        help="Path to bench_config.json",
    )
    parser.add_argument("--serial-port", default=None, help="Override serial port (default from config)")
    parser.add_argument("--output-pin", default=None, help="Override output/testing pin (default from config)")
    parser.add_argument("--mock", action="store_true", help="Use MockNanoDriver instead of serial hardware")
    parser.add_argument("--token", default=None, help="Optional Bearer token")
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
    bench_config = load_bench_config(
        args.config,
        serial_port_override=args.serial_port,
        output_pin_override=args.output_pin,
    )

    if args.mock:
        driver: BaseNanoDriver = MockNanoDriver(
            step_delay_s=0.05,
            connected=True,
            input_pins=bench_config.input_pin_numbers,
            output_pin=bench_config.output_pin_number,
        )
    else:
        driver = NanoSerialDriver(
            port=bench_config.serial_port,
            baudrate=bench_config.baudrate,
            serial_timeout_s=bench_config.serial_timeout_s,
            test_timeout_s=bench_config.test_timeout_s,
            input_pins=bench_config.input_pin_numbers,
            output_pin=bench_config.output_pin_number,
        )

    import uvicorn
    app = create_app(bench_config, driver, token=args.token)
    uvicorn.run(app, host=args.host, port=args.port)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

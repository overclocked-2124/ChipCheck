"""Campaign orchestration manager running ChipCheck's exact algorithm in FastAPI."""

from __future__ import annotations

import copy
import hmac
import json
import logging
import threading
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Optional

import httpx
import numpy as np

from backend.active_search import run_active_ml_search
from backend.algorithm import run_sutej2_search
from backend.config import BackendSettings
from backend.planners import ACTIVE_PLANNERS, predict_with_snapshot
from backend.schemas import ManualTestRequest, StartCampaignRequest
from chipcheck.campaign import CampaignResult, _is_binary_pin_contract, run_campaign
from chipcheck.contract import load_contract, validate_contract
from chipcheck.contract.safety import validate_configuration
from chipcheck.executor import ExperimentExecutor
from chipcheck.executor.raspi_http_executor import RaspiHttpExecutor
from chipcheck.executor.raspi_simulator import RaspiPinSimulator
from chipcheck.models import (
    ExecutionResult,
    ExecutionStatus,
    ExperimentConfig,
    ExperimentContract,
    OracleOutcome,
    ParamType,
    ParameterDef,
    SafetyLimit,
)
from chipcheck.oracle import evaluate
from raspberry_code.fault_profile import DEFAULT_PROFILE, FaultProfile, FaultProfileError
from raspberry_code.nano_driver import (
    ALL_NANO_PINS,
    MockNanoDriver,
    format_arduino_pin,
    parse_arduino_pin,
)

logger = logging.getLogger(__name__)

# Bench lease: held by a pi-mode campaign for its whole run (docs/handoff/fault-profile-contract.md section 5).
LEASE_TTL_S = 30.0
FINISHED_STATUSES = ("completed", "stopped", "failed")

LEGACY_4PIN_FAULT_BOXES: tuple[tuple[tuple[int, int], ...], ...] = (
    ((62, 193), (78, 216), (39, 193), (54, 185)),
)


class FaultLockedError(RuntimeError):
    """The fault profile cannot change while a campaign is running or stopping."""


class StructuredApiError(RuntimeError):
    """Error carrying an HTTP status code and structured {code, message, retryable} detail."""

    def __init__(self, status_code: int, code: str, message: str, retryable: bool = False):
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.retryable = retryable


def pin_conflict_message(pin: str, blind: bool) -> str:
    if blind:
        return "The requested pin is used by the active fault profile; reset or edit it first"
    return f"Pin {pin} is used by the active fault profile; reset or edit it first"


def _pi_detail(exc: httpx.HTTPStatusError) -> str:
    """Readable message from a Pi error reply (`{"detail": ...}` or plain text)."""
    try:
        detail = exc.response.json().get("detail")
    except Exception:
        detail = None
    if isinstance(detail, dict):
        detail = detail.get("message")
    if detail:
        return str(detail)
    return exc.response.text or f"Pi answered {exc.response.status_code}"


def _pi_unreachable(exc: Exception) -> bool:
    """True when the Pi (or its Nano) could not be reached at all, as opposed to rejecting a request."""
    if isinstance(exc, httpx.HTTPStatusError):
        return exc.response.status_code == 503
    return True


def normalize_nano_pin(pin_spec: str) -> str:
    """Validate and normalize an Arduino Nano pin within the 18-pin pool."""
    pin_num = parse_arduino_pin(pin_spec)
    label = format_arduino_pin(pin_num)
    if label not in ALL_NANO_PINS:
        raise ValueError(f"Pin {label!r} is not in allowed pool {list(ALL_NANO_PINS)}")
    return label


def build_18pin_contract(base_contract: ExperimentContract, output_pin: str) -> ExperimentContract:
    """Build a 17-input ExperimentContract excluding the chosen testing/output pin."""
    out_label = normalize_nano_pin(output_pin)
    step = 3.3 / 255
    default_v = 128 * step
    input_pins = [pin for pin in ALL_NANO_PINS if pin != out_label]

    parameters = [
        ParameterDef(
            name=pin,
            param_type=ParamType.CONTINUOUS,
            low=0.0,
            high=3.3,
            step=step,
            default=default_v,
            description=f"Nano pin {pin} (0-3.3 V equivalent)",
        )
        for pin in input_pins
    ]
    safety_limits = [
        SafetyLimit(
            parameter=pin,
            min_value=0.0,
            max_value=3.3,
            description=f"Pin {pin} voltage in safe 0-3.3 V range",
        )
        for pin in input_pins
    ]
    return ExperimentContract(
        contract_id=base_contract.contract_id,
        version=base_contract.version,
        name=base_contract.name,
        description=base_contract.description,
        parameters=parameters,
        constraints=list(base_contract.constraints),
        requirements=list(base_contract.requirements),
        safety_limits=safety_limits,
        required_measurements=list(base_contract.required_measurements),
        budget=base_contract.budget,
        stopping_conditions=dict(base_contract.stopping_conditions),
    )


def _fallback_bench_config(output_pin: str) -> dict[str, Any]:
    out_label = normalize_nano_pin(output_pin)
    input_pins = [pin for pin in ALL_NANO_PINS if pin != out_label]
    return {
        "all_pins": list(ALL_NANO_PINS),
        "output_pin": out_label,
        "input_pins": input_pins,
        "inputs": {
            pin: {
                "name": pin,
                "role": "input",
                "kind": "led",
                "pin": pin,
                "pin_number": parse_arduino_pin(pin),
                "mode": "pwm",
                "unit": "V",
                "min": 0.0,
                "max": 3.3,
                "raw_max": 255,
            }
            for pin in input_pins
        },
        "outputs": {
            "out_led": {
                "name": "out_led",
                "role": "output",
                "kind": "led",
                "pin": out_label,
                "pin_number": parse_arduino_pin(out_label),
                "mode": "digital",
                "unit": "bool",
                "metric_name": "output_working",
            }
        },
    }


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _serialize_localized_regions(
    regions: list[dict[str, tuple[float, float]]],
    contract: ExperimentContract,
) -> list[dict[str, Any]]:
    serialized: list[dict[str, Any]] = []
    for region in regions:
        entry: dict[str, Any] = {}
        for param_name, (low, high) in region.items():
            pdef = contract.get_parameter(param_name)
            if pdef is not None and pdef.step and pdef.low is not None:
                low_code = int(round((low - pdef.low) / pdef.step))
                high_code = int(round((high - pdef.low) / pdef.step))
                pwm_codes = [low_code, high_code]
            else:
                pwm_codes = None
            entry[param_name] = {
                "low": float(low),
                "high": float(high),
                "pwm_codes": pwm_codes,
            }
        serialized.append(entry)
    return serialized


def _synthesize_channels(
    contract: ExperimentContract,
    config: ExperimentConfig,
    exec_result: ExecutionResult,
    verdict_outcome: OracleOutcome,
    output_pin: Optional[str] = None,
) -> list[dict[str, Any]]:
    channels: list[dict[str, Any]] = []
    for pdef in contract.parameters:
        if pdef.name not in config.parameters:
            continue
        val = float(config.parameters[pdef.name])
        span = (pdef.high - pdef.low) if (pdef.high is not None and pdef.low is not None and pdef.high > pdef.low) else 3.3
        low = pdef.low if pdef.low is not None else 0.0
        norm = round(min(max((val - low) / span, 0.0), 1.0), 4)
        raw = int(round(norm * 255))
        channels.append({
            "name": pdef.name,
            "role": "input",
            "kind": "led",
            "pin": pdef.name,
            "mode": "pwm",
            "value": val,
            "unit": "V",
            "raw": raw,
            "normalized": norm,
            "active": raw > 0,
            "working": True,
        })
    passed = verdict_outcome == OracleOutcome.PASS
    for metric in contract.required_measurements:
        val = exec_result.results.get(metric)
        is_on = bool(val == 1) if isinstance(val, (int, float)) else passed
        channels.append({
            "name": metric,
            "role": "output",
            "kind": "led",
            "pin": output_pin or metric,
            "mode": "digital",
            "value": 1 if is_on else 0,
            "unit": "bool",
            "raw": 1 if is_on else 0,
            "normalized": 1.0 if is_on else 0.0,
            "active": is_on,
            "working": passed,
        })
    return channels


class _LocalMockNanoExecutor(ExperimentExecutor):
    """In-process simulator executor for Nano contracts when mode='simulator'."""

    def __init__(
        self,
        contract: ExperimentContract,
        output_pin: str = "D10",
        fault_profile: Optional[FaultProfile] = None,
    ):
        self._contract = contract
        if contract.contract_id == "nano_5led_v1" and len(contract.parameters) == 4:
            self._driver = MockNanoDriver(
                fault_boxes=LEGACY_4PIN_FAULT_BOXES,
                connected=True,
                input_pins=[3, 5, 6, 9],
                output_pin=10,
            )
        else:
            input_pin_nums = [parse_arduino_pin(p.name) for p in contract.parameters]
            self._driver = MockNanoDriver(
                connected=True,
                input_pins=input_pin_nums,
                output_pin=parse_arduino_pin(output_pin),
                fault_profile=fault_profile,
            )
        self.last_pi_item: Optional[dict[str, Any]] = None

    def get_name(self) -> str:
        return f"LocalMockNanoExecutor({self._contract.contract_id})"

    def execute(self, config: ExperimentConfig) -> ExecutionResult:
        raw_vals = []
        for pdef in self._contract.parameters:
            val = float(config.parameters[pdef.name])
            step = pdef.step or (3.3 / 255)
            low = pdef.low if pdef.low is not None else 0.0
            raw_vals.append(int(round((val - low) / step)))
        reply = self._driver.execute_test(config.experiment_id, raw_vals, settle_ms=0)
        return ExecutionResult(
            experiment_id=config.experiment_id,
            status=ExecutionStatus.COMPLETED,
            results={
                "output_working": 1 if reply.output_working else 0,
                **{k: float(v) for k, v in config.parameters.items()},
            },
        )


@dataclass
class ManagedCampaign:
    campaign_id: str
    contract_id: str
    contract_path: str
    contract: ExperimentContract
    algorithm: str
    output_pin: Optional[str]
    input_pins: list[str]
    planner: str
    mode: str
    pi_url: str
    budget: int
    seed: int
    single_region: bool
    localize_pin_ranges: bool
    confirmation_replays: int
    status: str = "running"
    created_at: str = field(default_factory=_utc_now_iso)
    completed_at: Optional[str] = None
    stop_event: threading.Event = field(default_factory=threading.Event)
    experiments: list[dict[str, Any]] = field(default_factory=list)
    live_state: Optional[dict[str, Any]] = None
    summary_data: dict[str, Any] = field(default_factory=dict)
    localized_regions: list[dict[str, Any]] = field(default_factory=list)
    error: Optional[str] = None
    # Server-side only. Never serialised by to_dict(), results, live state or logs (planner blindness).
    fault_snapshot: Optional[dict[str, Any]] = field(default=None, repr=False)
    lease_held: bool = field(default=False, repr=False)
    lease_stop: threading.Event = field(default_factory=threading.Event, repr=False)
    lease_thread: Optional[threading.Thread] = field(default=None, repr=False)
    run_minimization: bool = False
    n_startup_trials: Optional[int] = None
    n_estimators: int = 48
    source: str = "simulator"
    analysis_snapshots: dict[int, dict[str, Any]] = field(default_factory=dict, repr=False)
    analysis_models: dict[int, Any] = field(default_factory=dict, repr=False)
    latest_analysis_revision: int = 0
    analysis_invalidated: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "campaign_id": self.campaign_id,
            "contract_id": self.contract_id,
            "contract_path": self.contract_path,
            "algorithm": self.algorithm,
            "output_pin": self.output_pin,
            "input_pins": list(self.input_pins),
            "planner": self.planner,
            "mode": self.mode,
            "budget": self.budget,
            "seed": self.seed,
            "single_region": self.single_region,
            "localize_pin_ranges": self.localize_pin_ranges,
            "confirmation_replays": self.confirmation_replays,
            "status": self.status,
            "created_at": self.created_at,
            "completed_at": self.completed_at,
            "experiments_executed": self.summary_data.get("experiments_executed", len(self.experiments)),
            "discovery_tests": self.summary_data.get("discovery_tests", 0),
            "valid_observations": self.summary_data.get("valid_observations", 0),
            "invalid_attempts": self.summary_data.get("invalid_attempts", 0),
            "rejected_proposals": self.summary_data.get("rejected_proposals", 0),
            "first_failure_trial": self.summary_data.get("first_failure_trial"),
            "experiments_to_first_failure": self.summary_data.get("experiments_to_first_failure"),
            "confirmed_failures": self.summary_data.get("confirmed_failures", 0),
            "reproduction_rate": self.summary_data.get("reproduction_rate"),
            "boundary_experiments": self.summary_data.get("boundary_experiments", 0),
            "discovery_failures": self.summary_data.get("discovery_failures", []),
            "confirmation_results": self.summary_data.get("confirmation_results", []),
            "localized_regions": self.localized_regions,
            "error": self.error,
        }


class CampaignManager:
    """Thread-safe lifecycle manager for active and completed ChipCheck campaigns."""

    def __init__(
        self,
        settings: BackendSettings,
        pi_http_client_factory: Optional[Callable[[str], httpx.Client]] = None,
    ):
        self.settings = settings
        self.pi_http_client_factory = pi_http_client_factory
        self._lock = threading.Lock()
        self._campaigns: dict[str, ManagedCampaign] = {}
        self._active_campaign_id: Optional[str] = None
        self._latest_live_state: Optional[dict[str, Any]] = None
        self._manual_counter = 1
        self._manual_campaign_id = f"manual_{uuid.uuid4().hex[:8]}"
        self._selected_output_pin: str = "D10"
        # Bench fault profile (contract section 6). _fault_lock serialises profile changes and campaign
        # starts; it is always taken before self._lock and is never held by the worker thread.
        self._fault_lock = threading.RLock()
        self._fault_profile: FaultProfile = DEFAULT_PROFILE
        self._fault_revision = 0
        self._fault_blind = False
        self._fault_sync = "not_applicable"
        self._fault_sync_error: Optional[str] = None
        self._manual_idempotency_cache: dict[str, tuple[str, dict[str, Any]]] = {}

    def _invalidate_all_analyses_locked(self) -> None:
        """Mark prior campaign analyses stale after bench pin/profile changes. Caller holds self._lock."""
        for c in self._campaigns.values():
            c.analysis_invalidated = True

    def _build_http_client(self, pi_url: str) -> Optional[httpx.Client]:
        if self.pi_http_client_factory is not None:
            return self.pi_http_client_factory(pi_url)
        return None

    def get_selected_output_pin(self) -> str:
        with self._lock:
            return self._selected_output_pin

    # ------------------------------------------------------------------
    # Fault profile (contract section 6)
    # ------------------------------------------------------------------
    def _campaign_active_locked(self) -> bool:
        """True while any campaign is running or stopping. Caller holds self._lock."""
        return any(c.status in ("running", "stopping") for c in self._campaigns.values())

    def is_evaluator(self, token: Optional[str]) -> bool:
        expected = self.settings.evaluator_token
        return bool(expected and token and hmac.compare_digest(token, expected))

    def _pi_executor(self, pi_url: Optional[str], campaign_id: str) -> RaspiHttpExecutor:
        target_url = (pi_url or self.settings.pi_url).rstrip("/")
        return RaspiHttpExecutor(
            base_url=target_url,
            campaign_id=campaign_id,
            token=self.settings.pi_token,
            timeout_s=min(self.settings.request_timeout_s, 5.0),
            http_client=self._build_http_client(target_url),
        )

    def _blind_enforcement(self) -> str:
        return "enforced" if self.settings.evaluator_token else "presentation_only"

    def fault_is_blind(self) -> bool:
        with self._lock:
            return self._fault_blind

    def get_fault_view(self, reveal: bool = False) -> dict[str, Any]:
        """GET /api/bench/fault-profile body. `reveal` lifts blind masking (valid evaluator token)."""
        with self._lock:
            profile = self._fault_profile
            blind = self._fault_blind
            show = reveal or not blind
            view: dict[str, Any] = {
                "source": (
                    "hidden" if not show else ("default" if profile.mode == "default" else "override")
                ),
                "revision": self._fault_revision,
                "digest": profile.digest(),
                "sync": self._fault_sync,
                "sync_error": (
                    self._fault_sync_error
                    if show or not self._fault_sync_error
                    else "The Pi could not apply the fault profile"
                ),
                "locked": self._campaign_active_locked(),
                "blind": blind,
            }
            if show:
                view["profile"] = profile.to_dict()
            if blind:
                view["blind_enforcement"] = self._blind_enforcement()
            return view

    def fault_status(self, reveal: bool = False) -> dict[str, Any]:
        """Compact status for /api/health and /api/live. Deliberately has no label or rule fields."""
        with self._lock:
            profile = self._fault_profile
            blind = self._fault_blind
            show = reveal or not blind
            return {
                "source": "hidden" if not show else ("default" if profile.mode == "default" else "override"),
                "mode": profile.mode if show else None,
                "digest": profile.digest(),
                "revision": self._fault_revision,
                "sync": self._fault_sync,
                "synced": self._fault_sync == "acknowledged",
                "blind": blind,
            }

    def _push_fault(
        self,
        profile: FaultProfile,
        reset: bool,
        pi_url: Optional[str] = None,
        campaign_id: Optional[str] = None,
    ) -> tuple[str, Optional[str]]:
        """Send a profile (or a reset) to the Pi. Returns (sync state, error message)."""
        executor = self._pi_executor(pi_url, "fault_sync")
        try:
            if reset:
                data = executor.reset_fault_profile(campaign_id)
            else:
                data = executor.configure_fault_profile(profile.to_dict(), campaign_id)
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code in (409, 503):  # leased by someone else, or Nano not connected
                return "pending", _pi_detail(exc)
            return "failed", _pi_detail(exc)
        except Exception as exc:  # Pi unreachable
            return "pending", f"Pi unreachable: {exc}"
        finally:
            executor.close()
        if not data.get("synced") or data.get("digest") != profile.digest():
            return "failed", "The Pi did not confirm the fault profile (digest mismatch or not synchronised)"
        return "acknowledged", None

    def _commit_fault(
        self, profile: FaultProfile, blind: bool, sync: str, sync_error: Optional[str]
    ) -> None:
        with self._lock:
            self._fault_profile = profile
            self._fault_blind = blind
            self._fault_revision += 1
            self._fault_sync = sync
            self._fault_sync_error = sync_error
            self._invalidate_all_analyses_locked()

    def set_fault_profile(
        self,
        profile_data: dict[str, Any],
        blind: bool = False,
        pi_url: Optional[str] = None,
    ) -> None:
        """Validate, store and push a profile. Raises FaultLockedError or FaultProfileError."""
        with self._fault_lock:
            with self._lock:
                if self._campaign_active_locked():
                    raise FaultLockedError("A campaign is running; the fault profile is locked until it ends")
                out_pin = self._selected_output_pin
            inputs = [p for p in ALL_NANO_PINS if p != out_pin]
            profile = FaultProfile.from_dict(profile_data).validate(inputs)
            sync, error = self._push_fault(profile, reset=False, pi_url=pi_url)
            self._commit_fault(profile, bool(blind), sync, error)

    def reset_fault_profile(self, pi_url: Optional[str] = None) -> None:
        with self._fault_lock:
            with self._lock:
                if self._campaign_active_locked():
                    raise FaultLockedError("A campaign is running; the fault profile is locked until it ends")
            sync, error = self._push_fault(DEFAULT_PROFILE, reset=True, pi_url=pi_url)
            self._commit_fault(DEFAULT_PROFILE, False, sync, error)

    def get_campaign_fixture(self, campaign_id: str, reveal: bool = False) -> Optional[dict[str, Any]]:
        """Frozen start-of-campaign profile snapshot. None if unknown; RuntimeError until the campaign ended."""
        with self._lock:
            c = self._campaigns.get(campaign_id)
            if c is None:
                return None
            if c.status not in FINISHED_STATUSES:
                raise RuntimeError(f"Campaign '{campaign_id}' has not finished; the fixture is sealed until it does")
            snap = c.fault_snapshot or {}
            blind = bool(snap.get("blind"))
            show = reveal or not blind
            profile = snap.get("profile")
            view: dict[str, Any] = {
                "campaign_id": c.campaign_id,
                "source": (
                    "hidden" if not show
                    else ("default" if not profile or profile.get("mode") == "default" else "override")
                ),
                "revision": snap.get("revision", 0),
                "digest": snap.get("digest", DEFAULT_PROFILE.digest()),
                "blind": blind,
            }
            if show:
                view["profile"] = dict(profile) if profile else DEFAULT_PROFILE.to_dict()
            if blind:
                view["blind_enforcement"] = self._blind_enforcement()
            return view

    # ------------------------------------------------------------------
    # Pi lease and pre-campaign profile verification
    # ------------------------------------------------------------------
    def _preflight_pi(
        self,
        campaign_id: str,
        pi_url: str,
        output_pin: Optional[str],
        profile: FaultProfile,
        blind: bool,
        pristine: bool,
    ) -> bool:
        """Take the Pi lease, set the output pin, then push and verify the snapshot profile.

        Returns True when the lease is held. Returns False only when the Pi is unreachable and the profile was
        never touched (the legacy behaviour: the worker reports the Pi failure itself). Raises RuntimeError
        (HTTP 409) on any refusal, with the lease released.
        """
        executor = self._pi_executor(pi_url, campaign_id)
        leased = False
        stage = "pin"

        def refuse(message: str, sync: Optional[str] = None) -> RuntimeError:
            if leased:
                try:
                    executor.release_lease(campaign_id)
                except Exception:
                    logger.warning("Could not release Pi lease for %s after a refused start", campaign_id)
            if sync is not None:
                with self._lock:
                    self._fault_sync = sync
                    self._fault_sync_error = message
            return RuntimeError(message)

        try:
            try:
                executor.acquire_lease(campaign_id, LEASE_TTL_S)
                leased = True
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code == 404:  # older Pi without a lease endpoint
                    pass
                elif _pi_unreachable(exc):
                    if pristine:
                        return False
                    raise refuse("The Pi is unreachable; the fault profile cannot be verified", "pending")
                else:
                    raise refuse(f"The Pi bench is not available: {_pi_detail(exc)}")
            except Exception:
                if pristine:
                    return False
                raise refuse("The Pi is unreachable; the fault profile cannot be verified", "pending")

            try:
                if output_pin:
                    try:
                        executor.configure_output_pin(output_pin, campaign_id=campaign_id)
                    except httpx.HTTPStatusError as exc:
                        if exc.response.status_code == 409 and "fault profile" in exc.response.text:
                            # The Pi's own (stale) profile uses this pin. Clear it; the snapshot is pushed below.
                            executor.reset_fault_profile(campaign_id)
                            executor.configure_output_pin(output_pin, campaign_id=campaign_id)
                        else:
                            raise
                stage = "profile"
                try:
                    current = executor.get_fault_profile()
                    ok = bool(current.get("synced")) and current.get("digest") == profile.digest()
                except httpx.HTTPStatusError as exc:
                    if exc.response.status_code != 404:
                        raise
                    current, ok = {}, profile.mode == "default"  # Pi without fault support only runs the default
                    if not ok:
                        raise refuse("The Pi does not support fault profiles", "failed")
                if not ok:
                    data = executor.configure_fault_profile(profile.to_dict(), campaign_id)
                    if not data.get("synced") or data.get("digest") != profile.digest():
                        raise refuse("The Pi fault profile digest does not match the profile", "failed")
            except RuntimeError:
                raise
            except httpx.HTTPStatusError as exc:
                if _pi_unreachable(exc):
                    if pristine:
                        self._release_quietly(executor, campaign_id, leased)
                        return False
                    raise refuse("The Pi is unreachable; the fault profile cannot be verified", "pending")
                message = "The Pi rejected the bench setup" if blind else f"The Pi rejected the bench setup: {_pi_detail(exc)}"
                raise refuse(message, "failed" if stage == "profile" else None)
            except Exception:
                if pristine:
                    self._release_quietly(executor, campaign_id, leased)
                    return False
                raise refuse("The Pi is unreachable; the fault profile cannot be verified", "pending")
            with self._lock:
                self._fault_sync = "acknowledged"
                self._fault_sync_error = None
            return leased
        finally:
            executor.close()

    @staticmethod
    def _release_quietly(executor: RaspiHttpExecutor, campaign_id: str, leased: bool) -> None:
        if leased:
            try:
                executor.release_lease(campaign_id)
            except Exception:
                logger.warning("Could not release Pi lease for %s", campaign_id)

    def _lease_heartbeat(self, managed: ManagedCampaign) -> None:
        """Renew the Pi lease between tests (tests renew it implicitly) until the campaign ends."""
        executor = self._pi_executor(managed.pi_url, managed.campaign_id)
        try:
            while not managed.lease_stop.wait(LEASE_TTL_S / 3):
                try:
                    executor.acquire_lease(managed.campaign_id, LEASE_TTL_S)
                except Exception as exc:
                    logger.warning("Lease renewal failed for %s: %s", managed.campaign_id, exc)
        finally:
            executor.close()

    def _release_lease(self, managed: ManagedCampaign) -> None:
        """Stop the heartbeat and release the Pi lease. Idempotent."""
        with self._lock:
            held = managed.lease_held
            managed.lease_held = False
        managed.lease_stop.set()
        thread = managed.lease_thread
        if thread is not None and thread is not threading.current_thread():
            thread.join(timeout=2.0)
        if not held:
            return
        executor = self._pi_executor(managed.pi_url, managed.campaign_id)
        try:
            executor.release_lease(managed.campaign_id)
        except Exception as exc:
            logger.warning("Could not release Pi lease for %s: %s", managed.campaign_id, exc)
        finally:
            executor.close()

    # ------------------------------------------------------------------
    # Bench pin
    # ------------------------------------------------------------------
    def configure_bench_output_pin(
        self,
        output_pin: str,
        pi_url: Optional[str] = None,
        reset_conflicting_fault: bool = False,
    ) -> dict[str, Any]:
        pin_label = normalize_nano_pin(output_pin)
        with self._fault_lock:
            fault_reset = False
            with self._lock:
                if self._active_campaign_id is not None:
                    active = self._campaigns.get(self._active_campaign_id)
                    if active is not None and active.status in ("running", "stopping"):
                        raise RuntimeError(
                            f"Cannot change output pin while campaign '{self._active_campaign_id}' is active"
                        )
                conflict = pin_label in self._fault_profile.referenced_pins()
                if conflict and not reset_conflicting_fault:
                    raise RuntimeError(pin_conflict_message(pin_label, self._fault_blind))
            if conflict:
                sync, error = self._push_fault(DEFAULT_PROFILE, reset=True, pi_url=pi_url)
                self._commit_fault(DEFAULT_PROFILE, False, sync, error)
                fault_reset = True
            with self._lock:
                if self._selected_output_pin != pin_label:
                    self._invalidate_all_analyses_locked()
                self._selected_output_pin = pin_label
            result = self._configure_pi_output_pin(pin_label, pi_url)
            if fault_reset:
                result["fault_reset_to_default"] = True
            return result

    def _configure_pi_output_pin(self, pin_label: str, pi_url: Optional[str]) -> dict[str, Any]:
        target_url = (pi_url or self.settings.pi_url).rstrip("/")
        client = self._build_http_client(target_url)
        executor = RaspiHttpExecutor(
            base_url=target_url,
            campaign_id="pin_config",
            token=self.settings.pi_token,
            timeout_s=min(self.settings.request_timeout_s, 5.0),
            http_client=client,
        )
        try:
            res = executor.configure_output_pin(pin_label)
            return {
                "ok": True,
                "pi_synced": True,
                "output_pin": res.get("output_pin", pin_label),
                "input_pins": res.get("input_pins", [p for p in ALL_NANO_PINS if p != pin_label]),
                "all_pins": list(ALL_NANO_PINS),
                "bench_config": res.get("bench_config") or _fallback_bench_config(pin_label),
                "error": None,
            }
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code == 400:
                raise ValueError(exc.response.text) from exc
            if exc.response.status_code == 409:
                raise RuntimeError(exc.response.text) from exc
            fallback = _fallback_bench_config(pin_label)
            return {
                "ok": True,
                "pi_synced": False,
                "output_pin": pin_label,
                "input_pins": fallback["input_pins"],
                "all_pins": list(ALL_NANO_PINS),
                "bench_config": fallback,
                "error": str(exc),
            }
        except Exception as exc:
            fallback = _fallback_bench_config(pin_label)
            return {
                "ok": True,
                "pi_synced": False,
                "output_pin": pin_label,
                "input_pins": fallback["input_pins"],
                "all_pins": list(ALL_NANO_PINS),
                "bench_config": fallback,
                "error": str(exc),
            }
        finally:
            executor.close()

    def query_pi_status(self, pi_url: Optional[str] = None) -> dict[str, Any]:
        target_url = (pi_url or self.settings.pi_url).rstrip("/")
        client = self._build_http_client(target_url)
        executor = RaspiHttpExecutor(
            base_url=target_url,
            campaign_id="status_probe",
            token=self.settings.pi_token,
            timeout_s=min(self.settings.request_timeout_s, 5.0),
            http_client=client,
        )
        try:
            data = executor.get_pi_status()
            return {"reachable": True, **data}
        except Exception as exc:
            return {
                "reachable": False,
                "device_connected": False,
                "bench_config": None,
                "live_state": None,
                "error": str(exc),
            }
        finally:
            executor.close()

    def start_campaign(self, req: StartCampaignRequest) -> ManagedCampaign:
        contract_file = self.settings.resolve_contract_path(req.contract_path)
        if not contract_file.exists():
            raise FileNotFoundError(f"Contract not found: {req.contract_path}")

        contract = load_contract(contract_file)
        errors = validate_contract(contract)
        if errors:
            raise ValueError(f"Invalid contract: {'; '.join(errors)}")

        resolved_output_pin: Optional[str] = None
        if contract.contract_id == "nano_18pin_v1":
            with self._lock:
                candidate_pin = req.output_pin or self._selected_output_pin or "D10"
            resolved_output_pin = normalize_nano_pin(candidate_pin)
            contract = build_18pin_contract(contract, resolved_output_pin)
        elif contract.contract_id == "nano_5led_v1":
            resolved_output_pin = "D10"

        if req.planner == "gp_active":
            raise StructuredApiError(
                422,
                "UNSUPPORTED_PLANNER",
                "Planner 'gp_active' is reserved for measured margin targets and is not implemented yet",
                False,
            )

        is_binary_pin = _is_binary_pin_contract(contract)
        is_active = req.planner in ACTIVE_PLANNERS
        if is_active and not is_binary_pin:
            raise StructuredApiError(
                422,
                "INCOMPATIBLE_PLANNER",
                f"Planner '{req.planner}' requires a stepped pin contract",
                False,
            )

        target_pi_url = (req.pi_url or self.settings.pi_url).rstrip("/")
        campaign_id = f"{req.planner}_{contract.contract_id}_s{req.seed}_{uuid.uuid4().hex[:8]}"
        algorithm_name = (
            f"active_{req.planner}"
            if is_active
            else (f"sutej2_{req.planner}" if is_binary_pin else "chipcheck_legacy")
        )
        eff_localize = False if is_active else req.localize_pin_ranges
        eff_run_minimization = bool(req.run_minimization) if req.run_minimization is not None else False
        eff_startup = min(req.n_startup_trials or 32, req.budget) if is_active else None
        eff_estimators = req.n_estimators or 48
        source_label = "seeded_nano" if req.mode == "pi" else "simulator"
        uses_profile_pins = contract.contract_id == "nano_18pin_v1" and resolved_output_pin is not None

        with self._fault_lock:
            with self._lock:
                if req.mode == "pi" and self._active_campaign_id is not None:
                    active = self._campaigns.get(self._active_campaign_id)
                    if active is not None and active.status == "running":
                        raise RuntimeError(
                            f"Campaign '{self._active_campaign_id}' is already running against the Pi"
                        )
                profile = self._fault_profile
                blind = self._fault_blind
                pristine = self._fault_revision == 0 and profile.mode == "default"
                if uses_profile_pins and resolved_output_pin in profile.referenced_pins():
                    raise RuntimeError(pin_conflict_message(resolved_output_pin, blind))
                # Frozen server-side copy; later profile edits cannot reach this campaign.
                snapshot = {
                    "profile": profile.to_dict(),
                    "revision": self._fault_revision,
                    "digest": profile.digest(),
                    "blind": blind,
                }

            lease_held = False
            if req.mode == "pi":
                lease_held = self._preflight_pi(
                    campaign_id,
                    target_pi_url,
                    resolved_output_pin if uses_profile_pins else None,
                    profile,
                    blind,
                    pristine,
                )

            managed = ManagedCampaign(
                campaign_id=campaign_id,
                contract_id=contract.contract_id,
                contract_path=str(req.contract_path),
                contract=contract,
                algorithm=algorithm_name,
                output_pin=resolved_output_pin,
                input_pins=[p.name for p in contract.parameters],
                planner=req.planner,
                mode=req.mode,
                pi_url=target_pi_url,
                budget=req.budget,
                seed=req.seed,
                single_region=req.single_region,
                localize_pin_ranges=eff_localize,
                confirmation_replays=req.confirmation_replays,
                fault_snapshot=snapshot,
                lease_held=lease_held,
                run_minimization=eff_run_minimization,
                n_startup_trials=eff_startup,
                n_estimators=eff_estimators,
                source=source_label,
            )
            try:
                with self._lock:
                    if resolved_output_pin is not None and contract.contract_id == "nano_18pin_v1":
                        self._selected_output_pin = resolved_output_pin
                    self._campaigns[campaign_id] = managed
                    self._active_campaign_id = campaign_id

                if lease_held:
                    managed.lease_thread = threading.Thread(
                        target=self._lease_heartbeat, args=(managed,), daemon=True
                    )
                    managed.lease_thread.start()
                threading.Thread(
                    target=self._run_campaign_worker,
                    args=(managed, req),
                    daemon=True,
                ).start()
            except Exception:
                self._release_lease(managed)
                with self._lock:
                    self._campaigns.pop(campaign_id, None)
                    if self._active_campaign_id == campaign_id:
                        self._active_campaign_id = None
                raise
        return managed

    def _run_campaign_worker(self, managed: ManagedCampaign, req: StartCampaignRequest) -> None:
        executor: Optional[ExperimentExecutor] = None
        try:
            is_binary_pin = _is_binary_pin_contract(managed.contract)
            if req.mode == "pi":
                client = self._build_http_client(managed.pi_url)
                executor = RaspiHttpExecutor(
                    base_url=managed.pi_url,
                    campaign_id=managed.campaign_id,
                    token=self.settings.pi_token,
                    poll_interval_s=self.settings.poll_interval_s,
                    timeout_s=self.settings.request_timeout_s,
                    settle_ms=req.settle_ms,
                    http_client=client,
                )
                if managed.contract_id == "nano_18pin_v1" and managed.output_pin:
                    executor.configure_output_pin(managed.output_pin, campaign_id=managed.campaign_id)
            elif is_binary_pin:
                if managed.contract_id.startswith("nano_"):
                    sim_profile: Optional[FaultProfile] = None
                    if managed.contract_id == "nano_18pin_v1" and managed.fault_snapshot:
                        candidate = FaultProfile.from_dict(managed.fault_snapshot["profile"])
                        if candidate.mode != "default":
                            sim_profile = candidate
                    executor = _LocalMockNanoExecutor(
                        managed.contract,
                        output_pin=managed.output_pin or "D10",
                        fault_profile=sim_profile,
                    )
                else:
                    executor = RaspiPinSimulator(scenario=req.benchmark, seed=req.seed)

            def on_experiment(event: dict[str, Any]) -> None:
                cfg: ExperimentConfig = event["config"]
                exec_res: ExecutionResult = event["exec_result"]
                verdict = event["verdict"]
                pi_item = getattr(executor, "last_pi_item", None) if executor is not None else None
                channels = (
                    list(pi_item["channels"])
                    if pi_item and "channels" in pi_item
                    else _synthesize_channels(
                        managed.contract,
                        cfg,
                        exec_res,
                        verdict.outcome,
                        output_pin=managed.output_pin,
                    )
                )
                passed = (
                    pi_item.get("passed")
                    if pi_item is not None
                    else (verdict.outcome == OracleOutcome.PASS)
                )
                verdict_label = (
                    pi_item.get("verdict")
                    if pi_item is not None
                    else (
                        "PASS" if verdict.outcome == OracleOutcome.PASS
                        else "FAIL" if verdict.outcome == OracleOutcome.DUT_FAILURE
                        else "ERROR"
                    )
                )
                completed_at = (
                    pi_item.get("completed_at")
                    if pi_item and pi_item.get("completed_at")
                    else _utc_now_iso()
                )
                record = {
                    "experiment_id": cfg.experiment_id,
                    "trial_index": event["trial_index"],
                    "phase": event["phase"],
                    "status": exec_res.status.value,
                    "outcome": verdict.outcome.value,
                    "robustness": verdict.robustness,
                    "inputs": dict(cfg.parameters),
                    "metrics": dict(exec_res.results),
                    "channels": channels,
                    "passed": passed,
                    "verdict": verdict_label,
                    "nano_raw_reply": pi_item.get("nano_raw_reply") if pi_item else None,
                    "duration_ms": pi_item.get("duration_ms") if pi_item else None,
                    "completed_at": completed_at,
                }
                for extra_key in ("predicted_before", "model_revision", "elapsed_ms", "repeat_of"):
                    if extra_key in event:
                        record[extra_key] = event[extra_key]
                live_snapshot = (
                    dict(executor.last_live_state)
                    if isinstance(executor, RaspiHttpExecutor) and executor.last_live_state
                    else {
                        "experiment_id": cfg.experiment_id,
                        "status": exec_res.status.value,
                        "channels": channels,
                        "updated_at": completed_at,
                    }
                )
                with self._lock:
                    managed.experiments.append(record)
                    managed.live_state = live_snapshot
                    managed.summary_data["experiments_executed"] = len(managed.experiments)
                    if event.get("localized_regions"):
                        managed.localized_regions = _serialize_localized_regions(
                            event["localized_regions"], managed.contract
                        )
                    self._latest_live_state = live_snapshot

            def on_analysis_snapshot(public_snapshot: dict[str, Any], model_bundle: dict[str, Any]) -> None:
                rev = int(public_snapshot["revision"])
                with self._lock:
                    managed.analysis_snapshots[rev] = public_snapshot
                    managed.analysis_models[rev] = model_bundle
                    managed.latest_analysis_revision = rev

            if managed.planner in ACTIVE_PLANNERS:
                assert executor is not None
                persist_dir = Path(self.settings.output_dir) / "campaigns" / managed.campaign_id
                result = run_active_ml_search(
                    contract=managed.contract,
                    executor=executor,
                    campaign_id=managed.campaign_id,
                    planner_type=req.planner,
                    budget=req.budget,
                    seed=req.seed,
                    n_startup_trials=managed.n_startup_trials or min(32, req.budget),
                    n_estimators=managed.n_estimators,
                    confirmation_replays=req.confirmation_replays,
                    run_minimization=managed.run_minimization,
                    source=managed.source,
                    on_experiment=on_experiment,
                    on_analysis_snapshot=on_analysis_snapshot,
                    stop_event=managed.stop_event,
                    persist_dir=persist_dir,
                )
            elif is_binary_pin:
                assert executor is not None
                result = run_sutej2_search(
                    contract=managed.contract,
                    executor=executor,
                    campaign_id=managed.campaign_id,
                    planner_type=req.planner,
                    budget=req.budget,
                    seed=req.seed,
                    localize_pin_ranges=req.localize_pin_ranges,
                    confirmation_replays=req.confirmation_replays,
                    on_experiment=on_experiment,
                    stop_event=managed.stop_event,
                )
            else:
                result = run_campaign(
                    contract=managed.contract,
                    planner_type=req.planner,
                    benchmark=req.benchmark,
                    budget=req.budget,
                    seed=req.seed,
                    confirmation_replays=req.confirmation_replays,
                    output_dir=self.settings.output_dir,
                    console_only=True,
                    single_region_search=req.single_region,
                    localize_pin_ranges=req.localize_pin_ranges,
                    executor_override=executor,
                    on_experiment=on_experiment,
                    stop_event=managed.stop_event,
                    campaign_id_override=managed.campaign_id,
                )

            # Free the bench before the campaign shows as finished so a follow-up profile push is not refused.
            self._release_lease(managed)
            discovery_count = max(
                0,
                result.experiments_executed
                - result.boundary_experiments
                - len(result.confirmation_results),
            )
            with self._lock:
                managed.summary_data = {
                    "experiments_executed": result.experiments_executed,
                    "discovery_tests": discovery_count,
                    "valid_observations": result.valid_observations,
                    "invalid_attempts": result.invalid_attempts,
                    "rejected_proposals": result.rejected_proposals,
                    "first_failure_trial": result.first_failure_trial,
                    "experiments_to_first_failure": result.experiments_to_first_failure,
                    "confirmed_failures": result.confirmed_failures,
                    "reproduction_rate": result.reproduction_rate,
                    "boundary_experiments": result.boundary_experiments,
                    "discovery_failures": result.discovery_failures,
                    "confirmation_results": result.confirmation_results,
                }
                managed.localized_regions = _serialize_localized_regions(
                    result.localized_regions, managed.contract
                )
                managed.status = "stopped" if result.status == "stopped" else "completed"
                managed.completed_at = _utc_now_iso()
                if self._active_campaign_id == managed.campaign_id:
                    self._active_campaign_id = None
        except Exception as exc:
            logger.exception("Campaign %s failed", managed.campaign_id)
            self._release_lease(managed)
            with self._lock:
                managed.status = "failed"
                managed.error = str(exc)
                managed.completed_at = _utc_now_iso()
                if self._active_campaign_id == managed.campaign_id:
                    self._active_campaign_id = None
        finally:
            self._release_lease(managed)
            if executor is not None and hasattr(executor, "close"):
                executor.close()

    def list_campaigns(self) -> list[dict[str, Any]]:
        with self._lock:
            return [c.to_dict() for c in self._campaigns.values()]

    def get_campaign(self, campaign_id: str) -> Optional[dict[str, Any]]:
        with self._lock:
            c = self._campaigns.get(campaign_id)
            return c.to_dict() if c is not None else None

    def stop_campaign(self, campaign_id: str) -> Optional[dict[str, Any]]:
        with self._lock:
            c = self._campaigns.get(campaign_id)
            if c is None:
                return None
            c.stop_event.set()
            if c.status == "running":
                c.status = "stopping"
            return c.to_dict()

    def get_campaign_results(
        self,
        campaign_id: str,
        since_id: Optional[int] = None,
        limit: int = 500,
    ) -> Optional[dict[str, Any]]:
        with self._lock:
            c = self._campaigns.get(campaign_id)
            if c is None:
                return None
            filtered = [
                dict(item)
                for item in c.experiments
                if since_id is None or item["experiment_id"] > since_id
            ]
            items = filtered[:limit] if limit > 0 else []
            return {
                "campaign_id": c.campaign_id,
                "status": c.status,
                "live_state": c.live_state,
                "localized_regions": c.localized_regions,
                "count": len(items),
                "items": items,
            }

    def get_live_snapshot(self, pi_url: Optional[str] = None, reveal: bool = False) -> dict[str, Any]:
        pi_info = self.query_pi_status(pi_url)
        with self._lock:
            active_id = self._active_campaign_id
            live_state = pi_info.get("live_state") or self._latest_live_state
            selected_out = self._selected_output_pin
        bench_cfg = pi_info.get("bench_config") or _fallback_bench_config(selected_out)
        return {
            "active_campaign_id": active_id,
            "pi_reachable": pi_info.get("reachable", False),
            "device_connected": pi_info.get("device_connected", False),
            "all_pins": bench_cfg.get("all_pins", list(ALL_NANO_PINS)),
            "output_pin": bench_cfg.get("output_pin", selected_out),
            "input_pins": bench_cfg.get("input_pins", [p for p in ALL_NANO_PINS if p != selected_out]),
            "bench_config": bench_cfg,
            "live_state": live_state,
            "capabilities": pi_info.get("capabilities"),
            "fault_status": self.fault_status(reveal),
            "error": pi_info.get("error"),
        }

    def get_campaign_analysis(self, campaign_id: str) -> dict[str, Any]:
        with self._lock:
            c = self._campaigns.get(campaign_id)
            if c is None:
                raise StructuredApiError(404, "CAMPAIGN_NOT_FOUND", f"Campaign '{campaign_id}' not found", False)
            if c.latest_analysis_revision > 0 and c.latest_analysis_revision in c.analysis_snapshots:
                snap = copy.deepcopy(c.analysis_snapshots[c.latest_analysis_revision])
                snap["invalidated"] = bool(c.analysis_invalidated)
                return snap
            state = (
                "error" if c.status == "failed"
                else "stopped" if c.status == "stopped"
                else "ready" if c.status == "completed"
                else "collecting"
            )
            return {
                "campaign_id": c.campaign_id,
                "revision": c.latest_analysis_revision,
                "through_experiment_id": c.experiments[-1]["experiment_id"] if c.experiments else 0,
                "source": c.source,
                "state": state,
                "calls_used": len(c.experiments),
                "budget": c.budget,
                "ordered_pins": list(c.input_pins),
                "effective_levels": [256] * len(c.input_pins),
                "ranking": None,
                "reduction": None,
                "metrics": {
                    "validation_n": 0,
                    "average_precision": None,
                    "brier": None,
                    "calibrated": False,
                    "fit_ms": None,
                    "ask_ms": None,
                },
                "invalidated": bool(c.analysis_invalidated),
            }

    def _get_active_model_bundle(self, campaign_id: str, revision: int) -> tuple[dict[str, Any], dict[str, Any]]:
        with self._lock:
            c = self._campaigns.get(campaign_id)
            if c is None:
                raise StructuredApiError(404, "CAMPAIGN_NOT_FOUND", f"Campaign '{campaign_id}' not found", False)
            if c.analysis_invalidated:
                raise StructuredApiError(
                    409,
                    "STALE_REVISION",
                    "Campaign analysis was invalidated by a bench configuration or profile change",
                    False,
                )
            if c.latest_analysis_revision <= 0 or revision != c.latest_analysis_revision:
                raise StructuredApiError(
                    409,
                    "STALE_REVISION",
                    f"Requested revision {revision} does not match latest revision {c.latest_analysis_revision}",
                    False,
                )
            bundle = c.analysis_models.get(revision)
            pub_snap = c.analysis_snapshots.get(revision)
            if bundle is None or pub_snap is None:
                raise StructuredApiError(
                    409,
                    "ANALYSIS_UNAVAILABLE",
                    "Model snapshot is not available for this campaign revision",
                    False,
                )
            return bundle, pub_snap

    def get_campaign_slice(
        self,
        campaign_id: str,
        revision: int,
        x_pin: str,
        y_pin: str,
        anchor_id: int,
    ) -> dict[str, Any]:
        bundle, _ = self._get_active_model_bundle(campaign_id, revision)
        ordered_pins: list[str] = bundle["pin_names"]
        allowed_levels: list[list[int]] = bundle["allowed_levels"]
        records_by_id: dict[int, tuple[tuple[int, ...], bool]] = bundle["valid_records_by_id"]
        surrogate = bundle["surrogate"]

        if x_pin not in ordered_pins or y_pin not in ordered_pins or x_pin == y_pin:
            raise StructuredApiError(
                422,
                "INVALID_PIN",
                f"Pins x={x_pin!r} and y={y_pin!r} must be distinct pins in {ordered_pins}",
                False,
            )
        if anchor_id not in records_by_id:
            raise StructuredApiError(
                404,
                "ANCHOR_NOT_FOUND",
                f"Anchor trial experiment_id={anchor_id} was not found in snapshot {revision}",
                False,
            )

        anchor_codes, _ = records_by_id[anchor_id]
        x_idx = ordered_pins.index(x_pin)
        y_idx = ordered_pins.index(y_pin)

        def sample_32(lvls: list[int]) -> list[int]:
            if len(lvls) <= 32:
                return list(lvls)
            indices = np.linspace(0, len(lvls) - 1, 32).round().astype(int)
            return [int(lvls[int(i)]) for i in indices]

        x_codes = sample_32(allowed_levels[x_idx])
        y_codes = sample_32(allowed_levels[y_idx])
        fixed_codes = {
            pin: int(anchor_codes[i])
            for i, pin in enumerate(ordered_pins)
            if i not in (x_idx, y_idx)
        }

        nx, ny = len(x_codes), len(y_codes)
        base = np.tile(np.asarray(anchor_codes, dtype=np.float32), (ny * nx, 1))
        xs = np.tile(np.asarray(x_codes, dtype=np.float32), ny)
        ys = np.repeat(np.asarray(y_codes, dtype=np.float32), nx)
        base[:, x_idx] = xs
        base[:, y_idx] = ys

        scores, disagreements = predict_with_snapshot(surrogate, base)
        score_grid = [
            [round(float(scores[yi * nx + xi]), 6) for xi in range(nx)]
            for yi in range(ny)
        ]
        disagreement_grid = [
            [round(float(disagreements[yi * nx + xi]), 6) for xi in range(nx)]
            for yi in range(ny)
        ]

        matching_trial_ids = sorted(
            eid
            for eid, (codes, _) in records_by_id.items()
            if all(codes[i] == anchor_codes[i] for i in range(len(ordered_pins)) if i not in (x_idx, y_idx))
        )

        return {
            "campaign_id": campaign_id,
            "revision": revision,
            "x": x_pin,
            "y": y_pin,
            "anchor_id": anchor_id,
            "x_codes": x_codes,
            "y_codes": y_codes,
            "fixed_codes": fixed_codes,
            "score": score_grid,
            "disagreement": disagreement_grid,
            "matching_trial_ids": matching_trial_ids,
        }

    def predict_campaign(self, campaign_id: str, revision: int, codes: list[int]) -> dict[str, Any]:
        bundle, pub_snap = self._get_active_model_bundle(campaign_id, revision)
        ordered_pins: list[str] = bundle["pin_names"]
        allowed_levels: list[list[int]] = bundle["allowed_levels"]
        surrogate = bundle["surrogate"]

        if len(codes) != len(ordered_pins):
            raise StructuredApiError(
                422,
                "INVALID_CODES",
                f"Expected {len(ordered_pins)} codes, got {len(codes)}",
                False,
            )
        clean_codes: list[int] = []
        for idx, (val, lvls) in enumerate(zip(codes, allowed_levels)):
            if isinstance(val, bool) or not isinstance(val, int) or val not in lvls:
                raise StructuredApiError(
                    422,
                    "INVALID_CODES",
                    f"Code {val!r} for pin {ordered_pins[idx]} is outside allowed levels",
                    False,
                )
            clean_codes.append(int(val))

        scores, disagreements = predict_with_snapshot(
            surrogate,
            np.asarray([clean_codes], dtype=np.float32),
        )
        return {
            "revision": revision,
            "codes": clean_codes,
            "score": round(float(scores[0]), 6),
            "disagreement": round(float(disagreements[0]), 6),
            "calibrated": bool((pub_snap.get("metrics") or {}).get("calibrated", False)),
        }

    def run_manual_test(self, req: ManualTestRequest) -> dict[str, Any]:
        req_fingerprint: Optional[str] = None
        if req.request_id is not None:
            req_fingerprint = json.dumps(
                {
                    "contract_path": req.contract_path,
                    "output_pin": req.output_pin,
                    "campaign_id": req.campaign_id,
                    "revision": req.revision,
                    "mode": req.mode,
                    "inputs": {k: req.inputs[k] for k in sorted(req.inputs)},
                },
                sort_keys=True,
            )
            with self._lock:
                cached = self._manual_idempotency_cache.get(req.request_id)
                if cached is not None:
                    cached_fp, cached_resp = cached
                    if cached_fp != req_fingerprint:
                        raise StructuredApiError(
                            409,
                            "IDEMPOTENCY_CONFLICT",
                            f"request_id '{req.request_id}' was already used with a different payload",
                            False,
                        )
                    return copy.deepcopy(cached_resp)

        contract_file = self.settings.resolve_contract_path(req.contract_path)
        if not contract_file.exists():
            raise FileNotFoundError(f"Contract not found: {req.contract_path}")
        contract = load_contract(contract_file)
        with self._lock:
            if self._campaign_active_locked():
                raise RuntimeError("A campaign is running; manual tests are disabled until it ends")
            if req.mode != "simulator" and self._fault_sync in ("pending", "failed"):
                raise RuntimeError(
                    f"The fault profile is {self._fault_sync} on the Pi; re-apply or reset it before a manual test"
                )
            current_profile = self._fault_profile
        if contract.contract_id == "nano_18pin_v1":
            with self._lock:
                candidate = req.output_pin or self._selected_output_pin or "D10"
            out_pin = normalize_nano_pin(candidate)
            contract = build_18pin_contract(contract, out_pin)
        else:
            out_pin = None

        frozen_pred: Optional[dict[str, Any]] = None
        if req.revision is not None:
            if not req.campaign_id:
                raise StructuredApiError(
                    422,
                    "MISSING_CAMPAIGN_ID",
                    "campaign_id is required when revision is provided",
                    False,
                )
            bundle, pub_snap = self._get_active_model_bundle(req.campaign_id, req.revision)
            pred_codes: list[int] = []
            for pdef in contract.parameters:
                if pdef.name not in req.inputs:
                    raise StructuredApiError(422, "INVALID_CODES", f"Missing pin {pdef.name!r}", False)
                val = float(req.inputs[pdef.name])
                step = pdef.step or (3.3 / 255)
                low = pdef.low if pdef.low is not None else 0.0
                pred_codes.append(int(round((val - low) / step)))
            frozen_pred = self.predict_campaign(req.campaign_id, req.revision, pred_codes)

        with self._lock:
            exp_id = self._manual_counter
            self._manual_counter += 1
            campaign_id = req.campaign_id or self._manual_campaign_id

        config = ExperimentConfig(
            experiment_id=exp_id,
            command="RUN_PIN_TEST",
            parameters=dict(req.inputs),
        )
        reasons = validate_configuration(config, contract)
        if reasons:
            raise ValueError("; ".join(reasons))

        if req.mode == "simulator":
            sim_profile = current_profile if current_profile.mode != "default" else None
            local_exec = _LocalMockNanoExecutor(
                contract,
                output_pin=out_pin or "D10",
                fault_profile=sim_profile,
            )
            exec_res = local_exec.execute(config)
            verdict = evaluate(exec_res, contract, config=config)
            channels = _synthesize_channels(
                contract, config, exec_res, verdict.outcome, output_pin=out_pin
            )
            response = {
                "campaign_id": campaign_id,
                "experiment_id": exp_id,
                "status": exec_res.status.value,
                "outcome": verdict.outcome.value,
                "passed": verdict.outcome == OracleOutcome.PASS,
                "verdict": "PASS" if verdict.outcome == OracleOutcome.PASS else "FAIL",
                "inputs": dict(config.parameters),
                "metrics": dict(exec_res.results),
                "channels": channels,
                "nano_raw_reply": None,
                "duration_ms": None,
                "live_state": {
                    "experiment_id": exp_id,
                    "status": exec_res.status.value,
                    "channels": channels,
                    "updated_at": _utc_now_iso(),
                },
            }
        else:
            target_pi_url = (req.pi_url or self.settings.pi_url).rstrip("/")
            client = self._build_http_client(target_pi_url)
            executor = RaspiHttpExecutor(
                base_url=target_pi_url,
                campaign_id=self._manual_campaign_id,
                token=self.settings.pi_token,
                poll_interval_s=self.settings.poll_interval_s,
                timeout_s=self.settings.request_timeout_s,
                settle_ms=req.settle_ms,
                http_client=client,
            )
            executor.set_phase("manual")
            try:
                if out_pin is not None:
                    executor.configure_output_pin(out_pin)
                exec_res = executor.execute(config)
                verdict = evaluate(exec_res, contract, config=config)
                pi_item = executor.last_pi_item or {}
                live_state = executor.last_live_state
                if live_state:
                    with self._lock:
                        self._latest_live_state = dict(live_state)
                response = {
                    "campaign_id": campaign_id,
                    "experiment_id": exp_id,
                    "status": exec_res.status.value,
                    "outcome": verdict.outcome.value,
                    "passed": pi_item.get("passed", verdict.outcome == OracleOutcome.PASS),
                    "verdict": pi_item.get("verdict"),
                    "inputs": dict(config.parameters),
                    "metrics": dict(exec_res.results),
                    "channels": pi_item.get("channels", []),
                    "nano_raw_reply": pi_item.get("nano_raw_reply"),
                    "duration_ms": pi_item.get("duration_ms"),
                    "live_state": live_state,
                }
            finally:
                executor.close()

        if frozen_pred is not None:
            response["verification"] = {
                "request_id": req.request_id,
                "revision": req.revision,
                "predicted_before": frozen_pred["score"],
                "disagreement_before": frozen_pred["disagreement"],
                "calibrated": frozen_pred["calibrated"],
                "observed_failed": response["outcome"] == OracleOutcome.DUT_FAILURE.value,
            }

        if req.request_id is not None and req_fingerprint is not None:
            with self._lock:
                self._manual_idempotency_cache[req.request_id] = (req_fingerprint, copy.deepcopy(response))

        return response

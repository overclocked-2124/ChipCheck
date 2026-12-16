"""FastAPI laptop backend for ChipCheck.

Runs the exact existing ChipCheck algorithm (Optuna TPE/Random + safety
validation + oracle + confirmation + N-pin range localization) and
communicates with the Raspberry Pi 2-API bridge over HTTP.
"""

from __future__ import annotations

import logging
import sys
from pathlib import Path
from typing import Any, Callable, Optional

import httpx
from fastapi import Body, FastAPI, Header, HTTPException, Query, status
from fastapi.middleware.cors import CORSMiddleware

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.campaign_manager import (
    ALL_NANO_PINS,
    CampaignManager,
    FaultLockedError,
    StructuredApiError,
    _fallback_bench_config,
)
from backend.config import BackendSettings
from backend.schemas import (
    BenchPinConfigRequest,
    ManualTestRequest,
    PredictRequest,
    StartCampaignRequest,
)
from chipcheck.contract import load_contract, validate_contract
from raspberry_code.fault_profile import FaultProfileError

logger = logging.getLogger(__name__)


def create_app(
    settings: Optional[BackendSettings] = None,
    pi_http_client_factory: Optional[Callable[[str], httpx.Client]] = None,
) -> FastAPI:
    """Create the ChipCheck laptop FastAPI backend."""
    cfg = settings or BackendSettings.from_env()
    manager = CampaignManager(cfg, pi_http_client_factory=pi_http_client_factory)

    app = FastAPI(
        title="ChipCheck FastAPI Backend",
        version="1.0.0",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(cfg.cors_origins),
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.state.settings = cfg
    app.state.manager = manager

    def fault_error(status_code: int, code: str, message: str, retryable: bool, **extra: Any) -> HTTPException:
        detail = {"code": code, "message": message, "retryable": retryable, **extra}
        return HTTPException(status_code=status_code, detail=detail)

    @app.get("/api/health")
    def health(
        pi_url: Optional[str] = Query(default=None),
        x_evaluator_token: Optional[str] = Header(default=None),
    ) -> dict[str, Any]:
        pi_status = manager.query_pi_status(pi_url)
        selected_out = manager.get_selected_output_pin()
        bench_cfg = pi_status.get("bench_config") or _fallback_bench_config(selected_out)
        return {
            "status": "ok",
            "pi_url": (pi_url or cfg.pi_url).rstrip("/"),
            "pi_reachable": pi_status.get("reachable", False),
            "device_connected": pi_status.get("device_connected", False),
            "all_pins": bench_cfg.get("all_pins", list(ALL_NANO_PINS)),
            "output_pin": bench_cfg.get("output_pin", selected_out),
            "input_pins": bench_cfg.get("input_pins", [p for p in ALL_NANO_PINS if p != selected_out]),
            "bench_config": bench_cfg,
            # Pi `CAP` answer; null when the Pi is unreachable (the backend simulator reports no capabilities).
            "capabilities": pi_status.get("capabilities"),
            "fault_status": manager.fault_status(manager.is_evaluator(x_evaluator_token)),
            "pi_error": pi_status.get("error"),
        }

    def require_evaluator_when_enforced(token: Optional[str]) -> None:
        """With an evaluator token configured, a blind profile can only be changed by the evaluator."""
        if manager.fault_is_blind() and cfg.evaluator_token and not manager.is_evaluator(token):
            raise fault_error(
                403, "EVALUATOR_REQUIRED", "The blind fault profile can only be changed by the evaluator", False
            )

    @app.post("/api/bench/config")
    def configure_bench(
        req: BenchPinConfigRequest,
        x_evaluator_token: Optional[str] = Header(default=None),
    ) -> dict[str, Any]:
        if req.reset_conflicting_fault:
            require_evaluator_when_enforced(x_evaluator_token)
        try:
            return manager.configure_bench_output_pin(
                req.output_pin,
                pi_url=req.pi_url,
                reset_conflicting_fault=req.reset_conflicting_fault,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except RuntimeError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    # ---- fault profile (docs/handoff/fault-profile-contract.md section 6) ----
    @app.get("/api/bench/fault-profile")
    def get_fault_profile(x_evaluator_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
        return manager.get_fault_view(manager.is_evaluator(x_evaluator_token))

    @app.post("/api/bench/fault-profile")
    def set_fault_profile(
        body: dict[str, Any] = Body(...),
        pi_url: Optional[str] = Query(default=None),
        x_evaluator_token: Optional[str] = Header(default=None),
    ) -> dict[str, Any]:
        blind = body.get("blind", False)
        profile = body.get("profile")
        if not isinstance(blind, bool) or not isinstance(profile, dict):
            raise fault_error(
                422, "BAD_FLT", 'Body must be {"profile": <object>, "blind": <bool>}', False
            )
        require_evaluator_when_enforced(x_evaluator_token)
        try:
            manager.set_fault_profile(profile, blind=blind, pi_url=pi_url)
        except FaultLockedError as exc:
            raise fault_error(409, "LOCKED", str(exc), True, locked=True) from exc
        except FaultProfileError as exc:
            # Blind requests never echo pins or ranges back.
            if blind or manager.fault_is_blind():
                message = f"The fault profile was rejected ({exc.code}); details are hidden in blind mode"
            else:
                message = str(exc)
            raise fault_error(422, exc.code, message, False) from exc
        return manager.get_fault_view(manager.is_evaluator(x_evaluator_token))

    @app.delete("/api/bench/fault-profile")
    def reset_fault_profile(
        pi_url: Optional[str] = Query(default=None),
        x_evaluator_token: Optional[str] = Header(default=None),
    ) -> dict[str, Any]:
        require_evaluator_when_enforced(x_evaluator_token)
        try:
            manager.reset_fault_profile(pi_url=pi_url)
        except FaultLockedError as exc:
            raise fault_error(409, "LOCKED", str(exc), True, locked=True) from exc
        return manager.get_fault_view(manager.is_evaluator(x_evaluator_token))

    @app.get("/api/campaigns/{campaign_id}/fixture")
    def get_campaign_fixture(
        campaign_id: str,
        x_evaluator_token: Optional[str] = Header(default=None),
    ) -> dict[str, Any]:
        try:
            data = manager.get_campaign_fixture(campaign_id, manager.is_evaluator(x_evaluator_token))
        except RuntimeError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        if data is None:
            raise HTTPException(status_code=404, detail=f"Campaign '{campaign_id}' not found")
        return data

    @app.get("/api/contracts")
    def list_contracts() -> dict[str, Any]:
        contracts_dir = REPO_ROOT / "contracts"
        items: list[dict[str, Any]] = []
        if contracts_dir.exists():
            for path in sorted(contracts_dir.glob("*.yaml")):
                try:
                    c = load_contract(path)
                    errs = validate_contract(c)
                    items.append({
                        "path": f"contracts/{path.name}",
                        "contract_id": c.contract_id,
                        "version": c.version,
                        "name": c.name,
                        "description": c.description.strip(),
                        "budget": c.budget,
                        "valid": len(errs) == 0,
                        "errors": errs,
                        "parameters": [
                            {
                                "name": p.name,
                                "type": p.param_type.value,
                                "low": p.low,
                                "high": p.high,
                                "step": p.step,
                                "default": p.default,
                                "choices": p.choices,
                            }
                            for p in c.parameters
                        ],
                        "required_measurements": c.required_measurements,
                    })
                except Exception as exc:
                    items.append({
                        "path": f"contracts/{path.name}",
                        "valid": False,
                        "errors": [str(exc)],
                    })
        return {"count": len(items), "items": items}

    @app.post("/api/campaigns", status_code=status.HTTP_202_ACCEPTED)
    def start_campaign(req: StartCampaignRequest) -> dict[str, Any]:
        try:
            managed = manager.start_campaign(req)
        except StructuredApiError as exc:
            raise fault_error(exc.status_code, exc.code, exc.message, exc.retryable) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except RuntimeError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        return managed.to_dict()

    @app.get("/api/campaigns")
    def list_campaigns() -> dict[str, Any]:
        items = manager.list_campaigns()
        return {"count": len(items), "items": items}

    @app.get("/api/campaigns/{campaign_id}")
    def get_campaign(campaign_id: str) -> dict[str, Any]:
        data = manager.get_campaign(campaign_id)
        if data is None:
            raise HTTPException(status_code=404, detail=f"Campaign '{campaign_id}' not found")
        return data

    @app.post("/api/campaigns/{campaign_id}/stop")
    def stop_campaign(campaign_id: str) -> dict[str, Any]:
        data = manager.stop_campaign(campaign_id)
        if data is None:
            raise HTTPException(status_code=404, detail=f"Campaign '{campaign_id}' not found")
        return data

    @app.get("/api/campaigns/{campaign_id}/results")
    def get_campaign_results(
        campaign_id: str,
        since_id: Optional[int] = Query(default=None, ge=-1),
        limit: int = Query(default=500, ge=0, le=5000),
    ) -> dict[str, Any]:
        data = manager.get_campaign_results(campaign_id, since_id=since_id, limit=limit)
        if data is None:
            raise HTTPException(status_code=404, detail=f"Campaign '{campaign_id}' not found")
        return data

    @app.get("/api/campaigns/{campaign_id}/analysis")
    def get_campaign_analysis(campaign_id: str) -> dict[str, Any]:
        try:
            return manager.get_campaign_analysis(campaign_id)
        except StructuredApiError as exc:
            raise fault_error(exc.status_code, exc.code, exc.message, exc.retryable) from exc

    @app.get("/api/campaigns/{campaign_id}/slice")
    def get_campaign_slice(
        campaign_id: str,
        revision: int = Query(..., ge=1),
        x: str = Query(..., min_length=1),
        y: str = Query(..., min_length=1),
        anchor_id: int = Query(..., ge=1),
    ) -> dict[str, Any]:
        try:
            return manager.get_campaign_slice(
                campaign_id,
                revision=revision,
                x_pin=x,
                y_pin=y,
                anchor_id=anchor_id,
            )
        except StructuredApiError as exc:
            raise fault_error(exc.status_code, exc.code, exc.message, exc.retryable) from exc

    @app.post("/api/campaigns/{campaign_id}/predict")
    def predict_campaign(campaign_id: str, req: PredictRequest) -> dict[str, Any]:
        try:
            return manager.predict_campaign(campaign_id, revision=req.revision, codes=req.codes)
        except StructuredApiError as exc:
            raise fault_error(exc.status_code, exc.code, exc.message, exc.retryable) from exc

    @app.get("/api/live")
    def get_live(
        pi_url: Optional[str] = Query(default=None),
        x_evaluator_token: Optional[str] = Header(default=None),
    ) -> dict[str, Any]:
        return manager.get_live_snapshot(pi_url=pi_url, reveal=manager.is_evaluator(x_evaluator_token))

    @app.post("/api/manual-test")
    def run_manual_test(req: ManualTestRequest) -> dict[str, Any]:
        try:
            return manager.run_manual_test(req)
        except StructuredApiError as exc:
            raise fault_error(exc.status_code, exc.code, exc.message, exc.retryable) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except RuntimeError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    return app


app = create_app()


if __name__ == "__main__":
    import uvicorn

    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
    uvicorn.run("backend.app:app", host="0.0.0.0", port=8000)

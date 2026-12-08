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
from fastapi import FastAPI, HTTPException, Query, status
from fastapi.middleware.cors import CORSMiddleware

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.campaign_manager import ALL_NANO_PINS, CampaignManager, _fallback_bench_config
from backend.config import BackendSettings
from backend.schemas import BenchPinConfigRequest, ManualTestRequest, StartCampaignRequest
from chipcheck.contract import load_contract, validate_contract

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

    @app.get("/api/health")
    def health(pi_url: Optional[str] = Query(default=None)) -> dict[str, Any]:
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
            "pi_error": pi_status.get("error"),
        }

    @app.post("/api/bench/config")
    def configure_bench(req: BenchPinConfigRequest) -> dict[str, Any]:
        try:
            return manager.configure_bench_output_pin(req.output_pin, pi_url=req.pi_url)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except RuntimeError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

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

    @app.get("/api/live")
    def get_live(pi_url: Optional[str] = Query(default=None)) -> dict[str, Any]:
        return manager.get_live_snapshot(pi_url=pi_url)

    @app.post("/api/manual-test")
    def run_manual_test(req: ManualTestRequest) -> dict[str, Any]:
        try:
            return manager.run_manual_test(req)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    return app


app = create_app()


if __name__ == "__main__":
    import uvicorn

    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
    uvicorn.run("backend.app:app", host="0.0.0.0", port=8000)

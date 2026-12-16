"""Configuration settings for the ChipCheck laptop FastAPI backend."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

REPO_ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class BackendSettings:
    """Environment-configurable settings for the FastAPI backend."""

    pi_url: str = "http://127.0.0.1:8001"
    pi_token: Optional[str] = None
    default_contract: str = "contracts/nano_18pin.yaml"
    cors_origins: tuple[str, ...] = ("*",)
    output_dir: str = "output"
    poll_interval_s: float = 0.05
    request_timeout_s: float = 15.0
    # Shared secret that lifts blind-mode masking (X-Evaluator-Token header). None = nobody can lift it.
    evaluator_token: Optional[str] = None

    @classmethod
    def from_env(cls) -> "BackendSettings":
        raw_origins = os.environ.get("CHIPCHECK_CORS_ORIGINS", "*")
        origins = tuple(
            item.strip() for item in raw_origins.split(",") if item.strip()
        ) or ("*",)
        return cls(
            pi_url=os.environ.get("CHIPCHECK_PI_URL", "http://127.0.0.1:8001"),
            pi_token=os.environ.get("CHIPCHECK_PI_TOKEN") or None,
            default_contract=os.environ.get("CHIPCHECK_DEFAULT_CONTRACT", "contracts/nano_18pin.yaml"),
            cors_origins=origins,
            output_dir=os.environ.get("CHIPCHECK_OUTPUT_DIR", "output"),
            poll_interval_s=float(os.environ.get("CHIPCHECK_POLL_INTERVAL_S", "0.05")),
            request_timeout_s=float(os.environ.get("CHIPCHECK_REQUEST_TIMEOUT_S", "15.0")),
            evaluator_token=os.environ.get("CHIPCHECK_EVALUATOR_TOKEN") or None,
        )

    def resolve_contract_path(self, contract_path: str) -> Path:
        p = Path(contract_path)
        if p.is_absolute():
            return p
        if p.exists():
            return p.resolve()
        return (REPO_ROOT / p).resolve()

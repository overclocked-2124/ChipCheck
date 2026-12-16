"""Pydantic schemas for the ChipCheck laptop FastAPI backend."""

from __future__ import annotations

from typing import Any, Literal, Optional
from pydantic import BaseModel, Field


class StartCampaignRequest(BaseModel):
    contract_path: str = Field(default="contracts/nano_18pin.yaml")
    output_pin: Optional[str] = Field(default=None)
    planner: Literal["tpe", "random", "sobol", "local", "extra_trees", "subspace_gp", "gp_active"] = Field(default="tpe")
    benchmark: str = Field(default="R1")
    budget: int = Field(default=1000, ge=1, le=5000)
    seed: int = Field(default=42)
    single_region: bool = Field(default=True)
    localize_pin_ranges: bool = Field(default=True)
    confirmation_replays: int = Field(default=0, ge=0, le=50)
    mode: Literal["pi", "simulator"] = Field(default="pi")
    pi_url: Optional[str] = Field(default=None)
    settle_ms: Optional[int] = Field(default=None, ge=0, le=10000)
    n_startup_trials: Optional[int] = Field(default=None, ge=1, le=500)
    run_minimization: Optional[bool] = Field(default=None)
    n_estimators: Optional[int] = Field(default=None, ge=8, le=512)


class PredictRequest(BaseModel):
    revision: int = Field(..., ge=1)
    codes: list[int]


class BenchPinConfigRequest(BaseModel):
    output_pin: str = Field(..., min_length=1)
    pi_url: Optional[str] = Field(default=None)
    reset_conflicting_fault: bool = Field(default=False)


class ManualTestRequest(BaseModel):
    inputs: dict[str, float | int | bool]
    campaign_id: Optional[str] = Field(default=None)
    pi_url: Optional[str] = Field(default=None)
    settle_ms: Optional[int] = Field(default=None, ge=0, le=10000)
    contract_path: str = Field(default="contracts/nano_18pin.yaml")
    output_pin: Optional[str] = Field(default=None)
    request_id: Optional[str] = Field(default=None)
    revision: Optional[int] = Field(default=None, ge=1)
    mode: Optional[Literal["pi", "simulator"]] = Field(default=None)


class CampaignSummary(BaseModel):
    campaign_id: str
    contract_id: str
    contract_path: str
    algorithm: str = "sutej2_tpe"
    output_pin: Optional[str] = None
    input_pins: list[str] = Field(default_factory=list)
    planner: str
    mode: str
    budget: int
    seed: int
    single_region: bool
    localize_pin_ranges: bool
    confirmation_replays: int
    status: str
    created_at: str
    completed_at: Optional[str] = None
    experiments_executed: int = 0
    discovery_tests: int = 0
    valid_observations: int = 0
    invalid_attempts: int = 0
    rejected_proposals: int = 0
    first_failure_trial: Optional[int] = None
    experiments_to_first_failure: Optional[int] = None
    confirmed_failures: int = 0
    reproduction_rate: Optional[float] = None
    boundary_experiments: int = 0
    discovery_failures: list[dict[str, Any]] = Field(default_factory=list)
    confirmation_results: list[dict[str, Any]] = Field(default_factory=list)
    localized_regions: list[dict[str, Any]] = Field(default_factory=list)
    error: Optional[str] = None

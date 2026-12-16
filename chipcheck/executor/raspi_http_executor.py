"""HTTP executor that drives the Raspberry Pi bridge APIs from ChipCheck."""

from __future__ import annotations

import logging
import time
from typing import Any, Optional

import httpx

from chipcheck.executor import ExperimentExecutor
from chipcheck.models import ExecutionResult, ExecutionStatus, ExperimentConfig

logger = logging.getLogger(__name__)


class RaspiHttpExecutor(ExperimentExecutor):
    """ExperimentExecutor communicating with the Raspberry Pi 2-API service.

    Lifecycle per experiment:
      1. POST /api/tests with campaign_id, experiment_id, phase, inputs
      2. Poll GET /api/results?campaign_id=...&experiment_id=... until completed
      3. Return ExecutionResult whose .results maps directly to oracle metrics
    """

    def __init__(
        self,
        base_url: str,
        campaign_id: str,
        token: Optional[str] = None,
        poll_interval_s: float = 0.05,
        timeout_s: float = 15.0,
        settle_ms: Optional[int] = None,
        http_client: Optional[httpx.Client] = None,
    ):
        self.base_url = base_url.rstrip("/")
        self.campaign_id = campaign_id
        self.token = token
        self.poll_interval_s = poll_interval_s
        self.timeout_s = timeout_s
        self.settle_ms = settle_ms
        self._phase = "discovery"
        self._owns_client = http_client is None
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        self._client = http_client or httpx.Client(
            base_url=self.base_url,
            headers=headers,
            timeout=max(timeout_s, 10.0),
        )
        self.last_pi_item: Optional[dict[str, Any]] = None
        self.last_live_state: Optional[dict[str, Any]] = None

    def get_name(self) -> str:
        return f"RaspiHttpExecutor(url={self.base_url}, campaign={self.campaign_id})"

    def set_phase(self, phase: str) -> None:
        self._phase = phase

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.token}"} if self.token else {}

    def get_pi_status(self) -> dict[str, Any]:
        """Fetch live connectivity, bench_config, and live_state from the Pi."""
        resp = self._client.get("/api/results", params={"limit": 0}, headers=self._headers())
        resp.raise_for_status()
        data = resp.json()
        self.last_live_state = data.get("live_state")
        return data

    def configure_output_pin(self, output_pin: str, campaign_id: Optional[str] = None) -> dict[str, Any]:
        """Reconfigure which Nano pin is the testing/output pin via POST /api/config.

        `campaign_id` identifies the lease holder; the Pi answers 409 to other callers while a lease is held.
        """
        body: dict[str, Any] = {"output_pin": output_pin}
        if campaign_id is not None:
            body["campaign_id"] = campaign_id
        resp = self._client.post("/api/config", json=body, headers=self._headers())
        resp.raise_for_status()
        return resp.json()

    # ---- fault profile and lease (Pi bridge, contract section 5) ----
    @staticmethod
    def _campaign_params(campaign_id: Optional[str]) -> Optional[dict[str, str]]:
        return {"campaign_id": campaign_id} if campaign_id is not None else None

    def get_fault_profile(self) -> dict[str, Any]:
        """GET /api/fault-profile (never blocked by a lease)."""
        resp = self._client.get("/api/fault-profile", headers=self._headers())
        resp.raise_for_status()
        return resp.json()

    def configure_fault_profile(
        self, profile: dict[str, Any], campaign_id: Optional[str] = None
    ) -> dict[str, Any]:
        """POST /api/fault-profile; raises httpx.HTTPStatusError on 4xx/5xx."""
        resp = self._client.post(
            "/api/fault-profile",
            json=profile,
            params=self._campaign_params(campaign_id),
            headers=self._headers(),
        )
        resp.raise_for_status()
        return resp.json()

    def reset_fault_profile(self, campaign_id: Optional[str] = None) -> dict[str, Any]:
        """DELETE /api/fault-profile (back to the Nano default rule)."""
        resp = self._client.delete(
            "/api/fault-profile",
            params=self._campaign_params(campaign_id),
            headers=self._headers(),
        )
        resp.raise_for_status()
        return resp.json()

    def acquire_lease(self, holder: str, ttl_s: float = 30.0) -> dict[str, Any]:
        """POST /api/lease: acquire or renew the bench lease for `holder`."""
        resp = self._client.post(
            "/api/lease", json={"holder": holder, "ttl_s": ttl_s}, headers=self._headers()
        )
        resp.raise_for_status()
        return resp.json()

    def release_lease(self, holder: str) -> dict[str, Any]:
        """DELETE /api/lease?holder=...; `{"released": false}` when nothing was held."""
        resp = self._client.delete("/api/lease", params={"holder": holder}, headers=self._headers())
        resp.raise_for_status()
        return resp.json()

    def execute(self, config: ExperimentConfig) -> ExecutionResult:
        """Submit one configuration to POST /api/tests and poll GET /api/results."""
        self.last_pi_item = None
        payload: dict[str, Any] = {
            "campaign_id": self.campaign_id,
            "experiment_id": config.experiment_id,
            "phase": self._phase,
            "inputs": dict(config.parameters),
        }
        if self.settle_ms is not None:
            payload["settle_ms"] = self.settle_ms

        try:
            submit_resp = self._client.post(
                "/api/tests",
                json=payload,
                headers=self._headers(),
            )
            submit_resp.raise_for_status()
        except Exception as exc:
            logger.error("Failed submitting experiment %d to Pi: %s", config.experiment_id, exc)
            return ExecutionResult(
                experiment_id=config.experiment_id,
                status=ExecutionStatus.FAILED,
                results={"error": f"Pi submit failed: {exc}"},
            )

        deadline = time.monotonic() + self.timeout_s
        while time.monotonic() < deadline:
            try:
                poll_resp = self._client.get(
                    "/api/results",
                    params={
                        "campaign_id": self.campaign_id,
                        "experiment_id": config.experiment_id,
                    },
                    headers=self._headers(),
                )
                poll_resp.raise_for_status()
                data = poll_resp.json()
            except Exception as exc:
                logger.error("Failed polling result for experiment %d: %s", config.experiment_id, exc)
                return ExecutionResult(
                    experiment_id=config.experiment_id,
                    status=ExecutionStatus.FAILED,
                    results={"error": f"Pi poll failed: {exc}"},
                )

            if data.get("live_state") is not None:
                self.last_live_state = dict(data["live_state"])

            items = data.get("items") or []
            if items:
                item = items[0]
                item_status = item.get("status", "RUNNING")
                if item_status != "RUNNING":
                    self.last_pi_item = dict(item)
                    try:
                        status_enum = ExecutionStatus(item_status)
                    except ValueError:
                        status_enum = ExecutionStatus.FAILED
                    metrics = dict(item.get("metrics") or {})
                    if item.get("error") and "error" not in metrics:
                        metrics["error"] = item["error"]
                    return ExecutionResult(
                        experiment_id=config.experiment_id,
                        status=status_enum,
                        results=metrics,
                    )

            time.sleep(self.poll_interval_s)

        return ExecutionResult(
            experiment_id=config.experiment_id,
            status=ExecutionStatus.FAILED,
            results={"error": f"Timed out after {self.timeout_s:.1f}s waiting for Pi test {config.experiment_id}"},
        )

    def close(self) -> None:
        if self._owns_client:
            self._client.close()

# ChipCheck Laptop FastAPI Backend (18-Pin: 17 Inputs + 1 Selectable Testing Pin)

Runs the Sutej-2 variable-dimension (4–20 pin) Optuna TPE / Random fault discovery + binary-search `localize_box` algorithm as a FastAPI service for the frontend, communicating with the Raspberry Pi bridge over HTTP (with fallback to ChipCheck's timing campaign runner for non-pin contracts like `esp32_timing.yaml`).

## 1. Install Dependencies

```bash
pip install -r requirements.txt
```

## 2. Run the Full 3-Tier Stack

1. **Flash Arduino Nano** with [Nano18PinFaultController.ino](../nano_code/Nano18PinFaultController/Nano18PinFaultController.ino) (18-pin pool `D2..D13, A2..A7`, Option A fault injection; `A0`/`A1` excluded).
2. **Start Raspberry Pi Bridge** (on the Pi wired to Nano over USB serial):
   ```bash
   ./raspberry_code/raspberry_script.sh
   ```
   *(Or run locally with `--mock` for hardware-free testing, or `--pi-only` to run only `:8001` on the Pi.)*
3. **Start Laptop FastAPI Backend** *(if not using `raspberry_script.sh` all-in-one)*:
   ```bash
   CHIPCHECK_PI_URL=http://<pi-ip>:8001 uvicorn backend.app:app --host 0.0.0.0 --port 8000
   ```

## 3. Endpoints for the Frontend

- `GET  /api/health` — Backend status + Pi connectivity + `all_pins`, `output_pin`, `input_pins`, and `bench_config`.
- `POST /api/bench/config` — Select which pin (`D2..D13`, `A2..A7`) is the testing/output pin (forwards `POST /api/config` to the Pi when connected).
- `GET  /api/contracts` — Available experiment contracts (including `contracts/nano_18pin.yaml` and `contracts/nano_5led.yaml`).
- `POST /api/campaigns` — Start a campaign (`202 Accepted`; supports optional `output_pin` override and defaults to `contracts/nano_18pin.yaml`).
- `GET  /api/campaigns` — List campaigns.
- `GET  /api/campaigns/{campaign_id}` — Campaign progress, `output_pin`, `input_pins`, failures, confirmations, and `localized_regions` (voltages + 8-bit PWM codes).
- `POST /api/campaigns/{campaign_id}/stop` — Stop a running campaign cleanly.
- `GET  /api/campaigns/{campaign_id}/results?since_id=0` — Incremental test history + `channels[]` + `live_state` for the UI.
- `GET  /api/live` — Current Pi bench status, `output_pin`, `input_pins`, and live channel states.
- `POST /api/manual-test` — Execute one manual 17-pin input vector via the Pi and return the Nano result (`409` while a campaign is running).

### Fault profile (docs/handoff/fault-profile-contract.md section 6)

- `GET /api/bench/fault-profile` — `{source, profile, revision, digest, sync, sync_error, locked, blind}`. `sync` is `acknowledged` (Pi digest verified), `pending` (stored, Pi unreachable or busy), `failed` (Pi rejected it) or `not_applicable` (default profile never changed). `revision` counts accepted changes.
- `POST /api/bench/fault-profile` `{"profile": {...}, "blind": false}` and `DELETE /api/bench/fault-profile` — store and push to the Pi. `409` `{"detail": {"code": "LOCKED", ..., "locked": true}}` while a campaign runs or stops; `422` `{"detail": {"code", "message", "retryable"}}` on validation (`BAD_FLT`, `BAD_FLT_PIN`, `BAD_FLT_RANGE`).
- `POST /api/bench/config` accepts `reset_conflicting_fault`. Without it, an output pin used by the profile answers `409`; with it the profile is reset to default and the reply has `fault_reset_to_default: true`.
- `POST /api/campaigns` snapshots the profile server-side (never returned by campaign, results or live endpoints). In `mode="pi"` the backend takes the Pi lease (`holder = campaign_id`), pushes and verifies the profile digest (`409` on mismatch or an unreachable Pi with a pending profile) and releases the lease when the run ends. In `mode="simulator"` the in-process mock Nano uses the snapshot.
- `GET /api/campaigns/{id}/fixture` — the frozen start-of-campaign profile; `409` until the campaign is completed, stopped or failed.
- `GET /api/health` and `GET /api/live` carry `capabilities` (Pi `CAP`, `null` when the Pi is unreachable) and `fault_status` (`source, mode, digest, revision, sync, synced, blind`; no label or rule).
- **Blind mode:** with `blind: true`, GET returns `source: "hidden"` and no `profile`/`label`, plus `blind_enforcement` (`"enforced"` when `CHIPCHECK_EVALUATOR_TOKEN` is set, else `"presentation_only"`). Send `X-Evaluator-Token: <token>` to see the profile, the fixture and unmasked `fault_status`. Error messages in blind mode never echo pins or ranges.

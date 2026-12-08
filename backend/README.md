# ChipCheck Laptop FastAPI Backend

Runs the ChipCheck adaptive experiment algorithm (Optuna TPE / Random, safety validation, measurement oracle, failure confirmation, and 4D pin range localization) as a FastAPI service for the frontend and talks to the Raspberry Pi bridge over HTTP.

## 1. Install Dependencies

```bash
pip install -r requirements.txt
```

## 2. Run the Full 3-Tier Stack

1. **Flash Arduino Nano** with [Nano5LedFaultController.ino](../nano_code/Nano5LedFaultController/Nano5LedFaultController.ino) (Option A fault injection + configurable 5-pin mapping).
2. **Start Raspberry Pi Bridge** (on the Pi wired to Nano on `/dev/ttyUSB0`):
   ```bash
   python raspberry_code/pi_server.py --host 0.0.0.0 --port 8001 --serial-port /dev/ttyUSB0
   ```
   *(Or run locally with `--mock` for hardware-free testing.)*
3. **Start Laptop FastAPI Backend**:
   ```bash
   CHIPCHECK_PI_URL=http://<pi-ip>:8001 uvicorn backend.app:app --host 0.0.0.0 --port 8000
   ```

## 3. Endpoints for the Frontend

- `GET  /api/health` — Backend status + Pi connectivity + Pi `bench_config` (exact pin numbers).
- `GET  /api/contracts` — Available experiment contracts (including `contracts/nano_5led.yaml`).
- `POST /api/campaigns` — Start a campaign using ChipCheck's algorithm (`202 Accepted`).
- `GET  /api/campaigns` — List campaigns.
- `GET  /api/campaigns/{campaign_id}` — Campaign progress, failures, confirmations, and `localized_regions` (voltages + 8-bit PWM codes).
- `POST /api/campaigns/{campaign_id}/stop` — Stop a running campaign cleanly.
- `GET  /api/campaigns/{campaign_id}/results?since_id=0` — Incremental test history + `channels[]` + `live_state` for the 3D UI.
- `GET  /api/live` — Current Pi bench status & live channel states (`active`, `working`, `normalized`, `pin`).
- `POST /api/manual-test` — Execute one manual 4-LED input vector via the Pi and return the Nano result.

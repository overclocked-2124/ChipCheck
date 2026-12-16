# ChipCheck Raspberry Pi Bridge (18-Pin: 17 Inputs + 1 Selectable Testing Pin)

Runs on the Raspberry Pi connected to the Arduino Nano over USB serial (`/dev/ttyUSB0` or `/dev/ttyACM0`) and exposes the abstracted HTTP APIs consumed by the laptop FastAPI backend and UI.

## One-Command Setup & Run

Assuming the Pi's static Ethernet IP is already configured, run [raspberry_script.sh](raspberry_script.sh) from anywhere inside or outside the repo to create `.venv` if needed, install dependencies if missing, verify the Nano serial port, and start both the Pi bridge (`:8001`) and the FastAPI algorithm backend (`:8000`):

```bash
# Real Arduino Nano on /dev/ttyUSB0 (runs both :8001 and :8000)
./raspberry_code/raspberry_script.sh

# Nano 33 IoT / BLE often enumerates as /dev/ttyACM0, optionally choose initial testing pin
./raspberry_code/raspberry_script.sh --serial-port /dev/ttyACM0 --output-pin D10

# Without physical hardware (mock Nano)
./raspberry_code/raspberry_script.sh --mock

# Run only the Pi bridge (:8001) when the FastAPI backend runs on the laptop
./raspberry_code/raspberry_script.sh --pi-only
```

---

## 1. Setup on Raspberry Pi (Manual)

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r raspberry_code/requirements.txt
```

## 2. Configure the 18-Pin Pool (`D2..D13`, `A2..A7`)

[bench_config.json](bench_config.json) defines the 18 active Nano pins (`D0`/`D1` UART and `A0`/`A1` excluded) and the initial testing/output pin (`D10`):

```json
{
  "serial_port": "/dev/ttyUSB0",
  "all_pins": [
    "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10", "D11", "D12", "D13",
    "A2", "A3", "A4", "A5", "A6", "A7"
  ],
  "output_pin": "D10"
}
```

- Whichever pin is selected as `output_pin` (from [bench_config.json](bench_config.json), `--output-pin`, or the UI via `POST /api/config`) becomes the 1 testing/output pin, and the remaining **17 pins** automatically become the inputs.
- On startup or `POST /api/config`, `pi_server.py` sends `CFG,17,<in1..in17>,<out_pin>` over USB serial so [Nano18PinFaultController.ino](../nano_code/Nano18PinFaultController/Nano18PinFaultController.ino) updates pin modes dynamically without reflashing.

## 3. Run the Pi Bridge Server Manually

```bash
python raspberry_code/pi_server.py --host 0.0.0.0 --port 8001 --serial-port /dev/ttyUSB0
```

Without hardware (in-process Option A mock Nano):

```bash
python raspberry_code/pi_server.py --host 0.0.0.0 --port 8001 --mock
```

## 4. APIs

### `POST /api/config` (`200 OK`)
Reassigns the 1 testing/output pin (`D2..D13`, `A2..A7`; `A0`/`A1` rejected with `400`) and updates the remaining 17 input pins:
```json
{
  "output_pin": "D13"
}
```

### `POST /api/tests` (`202 Accepted`)
Accepts all 17 active input pin voltages (`0.0–3.3 V`):
```json
{
  "campaign_id": "camp_01",
  "experiment_id": 1,
  "phase": "discovery",
  "inputs": {
    "D2": 1.6565, "D3": 1.6565, "...": "..."
  },
  "settle_ms": 300
}
```

### `GET /api/results?campaign_id=camp_01&since_id=0` (`200 OK`)
Returns `device_connected`, `active_experiment_id`, `bench_config` (including `all_pins`, `output_pin`, `input_pins`), `live_state.channels[]` (all 17 inputs + 1 output), and completed `items[]`.

### Fault profile and lease (contract: [fault-profile-contract.md](../docs/handoff/fault-profile-contract.md), section 5)

The Nano holds one committed fault rule (default Option A box, none, box, dual box, or linear droop, optionally with noise). The bridge sends it with `FLT,...` lines, verifies with `FLT,GET` (digest compare) and re-applies it after every `connect()`/reconnect. Firmware that does not answer `READY,NANO_18PIN_V2` still runs plain tests, but every fault-profile call fails closed (`502`, `firmware does not support fault profiles`).

All three fault-profile routes answer the same shape: `{"source": "default|override", "profile": {...}, "digest": "8 hex", "synced": bool, "error": str|null}`.

| Route | Behaviour |
|---|---|
| `GET /api/fault-profile` | Desired profile and whether it is verified on the Nano. Never blocked by a lease. |
| `POST /api/fault-profile` | Body is the profile object. Validated against the current input pins. `400` invalid, `409` lease held by another campaign or a test is running, `502` Nano rejected, timed out or lacks V2 firmware, `503` disconnected. |
| `DELETE /api/fault-profile` | Sends `FLT,DEFAULT`. Same errors as POST except `400`. |
| `POST /api/lease` | `{"holder": "<campaign_id>", "ttl_s": 30}` acquires or renews (`409` if someone else holds it). Returns `{"holder", "expires_in_s"}`. |
| `DELETE /api/lease?holder=<id>` | Releases (`409` if another holder; no lease is a no-op `{"released": false}`). |

Identifying the caller: `POST /api/tests` uses the body `campaign_id`. `POST /api/config` takes an optional body field `campaign_id`. `POST`/`DELETE /api/fault-profile` take `?campaign_id=<id>` (or an `X-Campaign-Id` header). While a lease is held, any other caller (or one that sends no id) gets `409` on `/api/config`, `/api/fault-profile` and `/api/tests`. Every `POST /api/tests` from the holder renews the lease; an un-renewed lease expires after `ttl_s` (monotonic clock). With no lease held, behaviour is unchanged.

Other behaviour:
- `POST /api/tests` answers `409 fault profile not synchronized` while the desired profile is not verified on the Nano, until a successful re-apply or `DELETE /api/fault-profile`.
- `POST /api/config` answers `409 Pin <X> is used by the active fault profile; reset or edit it first` when the new output pin is referenced by the active profile (nothing is sent to the Nano).
- `GET /api/results` additionally returns `fault_status` (`source`, `mode`, `label`, `digest`, `synced`), `lease` (`{"holder", "expires_in_s"}` or `null`) and `capabilities` (`{"board", "pins": {"D2": "P|D|X", ...}}` from `CAP` at connect, or `null` on V1 firmware).
- The mock (`--mock`) is backed by the same firmware model and speaks the same wire lines, so every profile behaves as on the Nano.

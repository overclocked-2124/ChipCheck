# ChipCheck Raspberry Pi Bridge

Runs on the Raspberry Pi connected to the Arduino Nano over USB serial (`/dev/ttyUSB0`) and exposes the 2 abstracted HTTP APIs consumed by the laptop FastAPI backend and 3D UI.

## One-Command Setup & Run

Assuming the Pi's static Ethernet IP is already configured, run [raspberry_script.sh](raspberry_script.sh) from anywhere inside or outside the repo to create `.venv` if needed, install dependencies if missing, verify the Nano serial port, and start both the Pi bridge (`:8001`) and the FastAPI algorithm backend (`:8000`):

```bash
# Real Arduino Nano on /dev/ttyUSB0 (runs both :8001 and :8000)
./raspberry_code/raspberry_script.sh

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

## 2. Configure the 5 LEDs (Without Changing Backend or Firmware)

Edit [bench_config.json](bench_config.json) to match where you wired the 4 dependent input LEDs and the 1 output status LED on the Nano:

```json
{
  "serial_port": "/dev/ttyUSB0",
  "inputs": {
    "led1": { "kind": "led", "pin": "D3", "mode": "pwm", "unit": "V", "min": 0.0, "max": 3.3, "raw_max": 255 },
    "led2": { "kind": "led", "pin": "D5", "mode": "pwm", "unit": "V", "min": 0.0, "max": 3.3, "raw_max": 255 },
    "led3": { "kind": "led", "pin": "D6", "mode": "pwm", "unit": "V", "min": 0.0, "max": 3.3, "raw_max": 255 },
    "led4": { "kind": "led", "pin": "D9", "mode": "pwm", "unit": "V", "min": 0.0, "max": 3.3, "raw_max": 255 }
  },
  "outputs": {
    "out_led": { "kind": "led", "pin": "D10", "mode": "digital", "unit": "bool", "metric_name": "output_working" }
  }
}
```

On startup, `pi_server.py` sends `CFG,<p1>,<p2>,<p3>,<p4>,<out_pin>` over USB serial so [Nano5LedFaultController.ino](../nano_code/Nano5LedFaultController/Nano5LedFaultController.ino) applies the configured pins automatically.

## 3. Run the Pi Bridge Server

With a real Arduino Nano on `/dev/ttyUSB0`:

```bash
python raspberry_code/pi_server.py --host 0.0.0.0 --port 8001 --serial-port /dev/ttyUSB0
```

Without hardware (in-process Option A mock Nano):

```bash
python raspberry_code/pi_server.py --host 0.0.0.0 --port 8001 --mock
```

## 4. The 2 APIs

### `POST /api/tests` (202 Accepted)
```json
{
  "campaign_id": "camp_01",
  "experiment_id": 1,
  "phase": "discovery",
  "inputs": {
    "led1": 1.6565,
    "led2": 1.6565,
    "led3": 1.6565,
    "led4": 1.6565
  },
  "settle_ms": 300
}
```

### `GET /api/results?campaign_id=camp_01&since_id=0` (200 OK)
Returns `device_connected`, `active_experiment_id`, `bench_config`, `live_state.channels[]`, and completed `items[]` with `inputs`, `metrics` (`output_working: 0|1`), `channels[]` (`active`, `working`, `normalized`, `pin`), `passed`, and `verdict`.

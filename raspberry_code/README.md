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

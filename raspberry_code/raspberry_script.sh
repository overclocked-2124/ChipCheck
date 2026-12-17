#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"

SERIAL_PORT="/dev/ttyUSB0"
SERIAL_PORT_SET=0
CONFIG_PATH="$REPO_ROOT/raspberry_code/bench_config.json"
PI_PORT="8001"
BACKEND_PORT="8000"
OUTPUT_PIN=""
MOCK_MODE=0
PI_ONLY=0
REINSTALL=0
SCREEN=1
SCREEN_DRIVER=""

usage() {
    cat <<'EOF'
Usage: raspberry_script.sh [options]

Sets up the Python environment on the Raspberry Pi (assuming Ethernet IP is
already configured) and starts the Raspberry Pi bridge (:8001) and laptop
FastAPI algorithm backend (:8000) in one command.

Options:
  --serial-port <path>   Arduino Nano serial port (default: /dev/ttyUSB0)
  --config <path>        Path to bench_config.json
  --output-pin <pin>     Initial testing/output pin from D2..D13, A2..A7 (default: D10)
  --pi-port <port>       Raspberry Pi bridge port (default: 8001)
  --backend-port <port>  FastAPI backend port (default: 8000)
  --mock                 Run Pi bridge with --mock (no physical Nano needed)
  --pi-only              Start only pi_server.py (skip FastAPI backend)
  --reinstall            Force pip install -r requirements.txt
  --no-screen            Do not open the live bench display on the Pi TFT
  --screen-driver <drv>  SDL driver for the display (x11, wayland, kmsdrm, fbcon; default auto)
  -h, --help             Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --serial-port)
            SERIAL_PORT="${2:?Missing value for --serial-port}"
            SERIAL_PORT_SET=1
            shift 2
            ;;
        --config)
            CONFIG_PATH="${2:?Missing value for --config}"
            shift 2
            ;;
        --output-pin)
            OUTPUT_PIN="${2:?Missing value for --output-pin}"
            shift 2
            ;;
        --pi-port)
            PI_PORT="${2:?Missing value for --pi-port}"
            shift 2
            ;;
        --backend-port)
            BACKEND_PORT="${2:?Missing value for --backend-port}"
            shift 2
            ;;
        --mock)
            MOCK_MODE=1
            shift
            ;;
        --pi-only)
            PI_ONLY=1
            shift
            ;;
        --reinstall)
            REINSTALL=1
            shift
            ;;
        --no-screen)
            SCREEN=0
            shift
            ;;
        --screen-driver)
            SCREEN_DRIVER="${2:?Missing value for --screen-driver}"
            shift 2
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            echo "Unknown option: $1" >&2
            usage >&2
            exit 2
            ;;
    esac
done

# USB serial names (ttyUSB0/1) swap between boots; pick the Nano by its USB vendor unless a port was given.
if [[ "$SERIAL_PORT_SET" -eq 0 && "$MOCK_MODE" -eq 0 ]]; then
    for dev in /dev/ttyUSB* /dev/ttyACM*; do
        [[ -e "$dev" ]] || continue
        vendor="$(udevadm info -q property -n "$dev" 2>/dev/null | sed -n 's/^ID_VENDOR_ID=//p')"
        case "$vendor" in
            1a86|2341|2a03|0403)
                if [[ "$vendor" != "0403" ]]; then SERIAL_PORT="$dev"; echo "[setup] Nano detected on $dev (USB $vendor)"; break; fi
                ;;
        esac
    done
fi

VENV_DIR="$REPO_ROOT/.venv"
VENV_PY="$VENV_DIR/bin/python"

if [[ ! -x "$VENV_PY" ]]; then
    echo "[setup] Creating Python virtual environment in $VENV_DIR..."
    python3 -m venv "$VENV_DIR"
fi

check_deps() {
    "$VENV_PY" -c "import fastapi, uvicorn, serial, optuna, yaml, httpx" >/dev/null 2>&1
}

if [[ "$REINSTALL" -eq 1 ]] || ! check_deps; then
    echo "[setup] Installing dependencies from $REPO_ROOT/requirements.txt..."
    "$VENV_PY" -m pip install --upgrade pip >/dev/null 2>&1 || true
    "$VENV_PY" -m pip install -r "$REPO_ROOT/requirements.txt"
else
    echo "[setup] Python dependencies already installed in $VENV_DIR (skipping pip install)."
fi

if [[ "$MOCK_MODE" -eq 0 ]]; then
    if [[ ! -e "$SERIAL_PORT" ]]; then
        echo "[warn] Serial device '$SERIAL_PORT' does not exist." >&2
        detected="$(ls /dev/ttyUSB* /dev/ttyACM* 2>/dev/null || true)"
        if [[ -n "$detected" ]]; then
            echo "[warn] Detected serial devices: $detected" >&2
        else
            echo "[warn] No /dev/ttyUSB* or /dev/ttyACM* devices found yet." >&2
        fi
    elif [[ ! -r "$SERIAL_PORT" || ! -w "$SERIAL_PORT" ]]; then
        echo "[warn] No read/write permission on '$SERIAL_PORT'." >&2
        echo "[warn] Run: sudo usermod -aG dialout \$USER  (then log out and back in)" >&2
    fi
fi

echo ""
echo "=== ChipCheck Raspberry Pi Network Info (read-only) ==="
if command -v ip >/dev/null 2>&1; then
    ip -4 -br addr
else
    hostname -I || true
fi
PRIMARY_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
if [[ -n "$PRIMARY_IP" ]]; then
    echo "Pi Bridge URL:    http://${PRIMARY_IP}:${PI_PORT}"
    if [[ "$PI_ONLY" -eq 0 ]]; then
        echo "Backend API URL:  http://${PRIMARY_IP}:${BACKEND_PORT}  (Docs: /docs)"
    fi
fi
echo "======================================================"
echo ""

PI_PID=""
BACKEND_PID=""
SCREEN_PID=""
CLEANED_UP=0

cleanup() {
    local exit_code=$?
    if [[ "$CLEANED_UP" -eq 1 ]]; then
        return
    fi
    CLEANED_UP=1
    trap - INT TERM EXIT
    echo ""
    echo "[shutdown] Stopping ChipCheck servers..."
    if [[ -n "$SCREEN_PID" ]] && kill -0 "$SCREEN_PID" 2>/dev/null; then
        kill -TERM "$SCREEN_PID" 2>/dev/null || true
    fi
    if [[ -n "$BACKEND_PID" ]] && kill -0 "$BACKEND_PID" 2>/dev/null; then
        kill -TERM "$BACKEND_PID" 2>/dev/null || true
        wait "$BACKEND_PID" 2>/dev/null || true
    fi
    if [[ -n "$PI_PID" ]] && kill -0 "$PI_PID" 2>/dev/null; then
        kill -TERM "$PI_PID" 2>/dev/null || true
        wait "$PI_PID" 2>/dev/null || true
    fi
    echo "[shutdown] Cleanly stopped."
    exit "$exit_code"
}
trap cleanup INT TERM EXIT

cd "$REPO_ROOT"

PI_ARGS=(
    "$REPO_ROOT/raspberry_code/pi_server.py"
    --host 0.0.0.0
    --port "$PI_PORT"
    --config "$CONFIG_PATH"
)
if [[ -n "$OUTPUT_PIN" ]]; then
    PI_ARGS+=(--output-pin "$OUTPUT_PIN")
fi
if [[ "$MOCK_MODE" -eq 1 ]]; then
    PI_ARGS+=(--mock)
else
    PI_ARGS+=(--serial-port "$SERIAL_PORT")
fi

echo "[start] Launching Raspberry Pi bridge on 0.0.0.0:${PI_PORT}..."
"$VENV_PY" "${PI_ARGS[@]}" &
PI_PID=$!

start_screen() {
    [[ "$SCREEN" -eq 1 ]] || return 0
    if ! "$VENV_PY" -c "import pygame" >/dev/null 2>&1; then
        echo "[screen] Installing pygame (one-time)..."
        "$VENV_PY" -m pip install -q pygame >/dev/null 2>&1 || {
            echo "[warn] pygame install failed; continuing without the live display." >&2
            return 0
        }
    fi
    local args=("$REPO_ROOT/raspberry_code/pi_screen.py" --url "http://127.0.0.1:${PI_PORT}/api/results?limit=1000")
    if [[ -n "$SCREEN_DRIVER" ]]; then
        args+=(--driver "$SCREEN_DRIVER")
    fi
    echo "[start] Opening live bench display on the Pi screen..."
    "$VENV_PY" "${args[@]}" &
    SCREEN_PID=$!
}
start_screen

if [[ "$PI_ONLY" -eq 1 ]]; then
    echo "[ready] Pi bridge running (PID $PI_PID). Press Ctrl+C to stop."
    wait "$PI_PID"
    exit 0
fi

# Wait up to 12s for the Pi bridge HTTP server to answer before starting FastAPI backend
PI_READY=0
for _ in $(seq 1 60); do
    if ! kill -0 "$PI_PID" 2>/dev/null; then
        echo "[error] Raspberry Pi bridge exited unexpectedly." >&2
        wait "$PI_PID" || true
        exit 1
    fi
    if "$VENV_PY" -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:${PI_PORT}/api/results?limit=0', timeout=1).read()" >/dev/null 2>&1; then
        PI_READY=1
        break
    fi
    sleep 0.2
done

if [[ "$PI_READY" -ne 1 ]]; then
    echo "[error] Timed out waiting for Pi bridge on port ${PI_PORT}." >&2
    exit 1
fi

echo "[start] Launching FastAPI algorithm backend on 0.0.0.0:${BACKEND_PORT} -> http://127.0.0.1:${PI_PORT}..."
CHIPCHECK_PI_URL="http://127.0.0.1:${PI_PORT}" \
    "$VENV_PY" -m uvicorn backend.app:app --host 0.0.0.0 --port "$BACKEND_PORT" &
BACKEND_PID=$!

echo "[ready] Both servers running (Pi PID=$PI_PID, Backend PID=$BACKEND_PID). Press Ctrl+C to stop."
wait "$BACKEND_PID"

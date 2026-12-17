#!/usr/bin/env bash
# Stop or start only the TFT display; the Pi bridge keeps running.
#   ./raspberry_code/screen_ctl.sh stop    # blanks the TFT and frees the Pi's own screen
#   ./raspberry_code/screen_ctl.sh start
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
PORT="${PI_PORT:-8001}"
case "${1:-}" in
  stop)
    pids="$(pgrep -f "raspberry_code/pi_screen.py" | grep -vx "$$" || true)"
    if [[ -z "$pids" ]]; then echo "[screen] not running"; exit 0; fi
    kill -TERM $pids          # pi_screen clears the TFT on SIGTERM
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      pgrep -f "raspberry_code/pi_screen.py" >/dev/null || { echo "[screen] stopped"; exit 0; }
      sleep 0.3
    done
    kill -KILL $pids 2>/dev/null; echo "[screen] force-stopped"
    ;;
  start)
    pgrep -f "raspberry_code/pi_screen.py" >/dev/null && { echo "[screen] already running"; exit 0; }
    cd "$REPO_ROOT"
    setsid nohup "$REPO_ROOT/.venv/bin/python" raspberry_code/pi_screen.py \
      --url "http://127.0.0.1:${PORT}/api/results?limit=1000" >/tmp/screen.log 2>&1 </dev/null &
    echo "[screen] started"
    ;;
  *) echo "usage: $0 stop|start" >&2; exit 2 ;;
esac

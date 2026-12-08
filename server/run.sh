#!/usr/bin/env bash
# Start, stop or check the CellGemma API on a GPU machine.   ./run.sh start|stop|status|logs
set -euo pipefail
ROOT="${CELLGEMMA_HOME:-$HOME/cellgemma}"
PORT="${CELLGEMMA_PORT:-8811}"
BIND="${CELLGEMMA_BIND:-0.0.0.0}"   # on a shared network set this to the private address, for example the Tailscale one
PID="$ROOT/logs/server.pid"
LOG="$ROOT/logs/server.log"
case "${1:-status}" in
  start)
    if [ -f "$PID" ] && kill -0 "$(cat "$PID")" 2>/dev/null; then echo "already running (pid $(cat "$PID"))"; exit 0; fi
    cd "$ROOT/app"
    HF_HOME="$ROOT/hf" HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 PYTHONUNBUFFERED=1 \
      nohup "$ROOT/venv/bin/python" -m uvicorn server:app --host "$BIND" --port "$PORT" --workers 1 >> "$LOG" 2>&1 < /dev/null &
    echo $! > "$PID"; echo "started pid $(cat "$PID") on :$PORT, log $LOG" ;;
  stop)
    if [ -f "$PID" ] && kill -0 "$(cat "$PID")" 2>/dev/null; then kill "$(cat "$PID")"; rm -f "$PID"; echo stopped; else echo "not running"; fi ;;
  status)
    if [ -f "$PID" ] && kill -0 "$(cat "$PID")" 2>/dev/null; then echo "running (pid $(cat "$PID"))"; curl -s -m 5 "localhost:$PORT/health" || true; echo; else echo "not running"; fi ;;
  logs) tail -n 60 "$LOG" ;;
  *) echo "usage: $0 start|stop|status|logs"; exit 2 ;;
esac

#!/usr/bin/env bash
# Start the CellGemma API on any machine with an NVIDIA GPU.   ./start.sh
# Makes a private Python folder (.venv) next to this file, installs what the server needs, and starts it on port 8811.
# Settings are environment variables: CELLGEMMA_PORT, CELLGEMMA_API_KEY, CELLGEMMA_CORS, CELLGEMMA_RATE_PER_MIN,
# CELLGEMMA_MAX_QUEUE, CELLGEMMA_SHARE_DIR, CELLGEMMA_BIND. See docs/CONNECT.md.
set -euo pipefail
cd "$(dirname "$0")"
PORT="${CELLGEMMA_PORT:-8811}"
BIND="${CELLGEMMA_BIND:-0.0.0.0}"   # use 127.0.0.1 for this computer only, or a private address (Tailscale, VPC) for a team
if [ "$BIND" != "127.0.0.1" ] && [ -z "${CELLGEMMA_API_KEY:-}" ]; then echo "Warning: the server will answer anyone who can reach $BIND:$PORT and no CELLGEMMA_API_KEY is set. Set a key, or set CELLGEMMA_BIND=127.0.0.1."; fi
PY="${PYTHON:-python3}"

command -v "$PY" >/dev/null 2>&1 || { echo "Python 3 was not found. Install Python 3.10 or newer, then run this again."; exit 1; }
"$PY" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' || { echo "Python 3.10 or newer is needed. Found: $("$PY" -V 2>&1)"; exit 1; }

if [ ! -d .venv ]; then
  echo "Making a private Python folder (.venv)..."
  # --system-site-packages lets an existing PyTorch (the one built for your GPU) be reused instead of downloaded again
  "$PY" -m venv --system-site-packages .venv
fi
# shellcheck disable=SC1091
. .venv/bin/activate

if ! python -c 'import torch' >/dev/null 2>&1; then
  cat <<'MSG'
PyTorch is not installed. The server needs the build that matches your GPU, and only you know which.
Open https://pytorch.org/get-started/locally/ , choose your system, copy the pip command it shows, run it, then run ./start.sh again.
MSG
  exit 1
fi

pip install --quiet -r requirements.txt
python - <<'PY'
import torch
if not torch.cuda.is_available():
    print("Warning: PyTorch cannot see a GPU. The model is about 16 GB and will be very slow or fail on CPU.")
PY

echo "Starting CellGemma on port $PORT. The first start downloads the model (about 16 GB); watch for the line 'Application startup complete'."
echo "Check it with:  curl http://localhost:$PORT/health"
exec python -m uvicorn server:app --host "$BIND" --port "$PORT" --workers 1

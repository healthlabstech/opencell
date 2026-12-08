"""An anonymous log of what was asked and what the model answered, for learning how it is used.
Nothing here says who asked: no account, no device, no network address, and the time is only the day."""
from __future__ import annotations

import json
import os
import threading
import time

_lock = threading.Lock()


def record(directory: str, request: dict, result: dict, backend_seconds: float | None = None, day: str | None = None) -> None:
    p = request.get("perturbation") or {}
    row = {
        "day": day or time.strftime("%Y-%m-%d", time.gmtime()),
        "dataset": request.get("dataset"), "cell_idx": request.get("cell_idx"),
        "perturbation": {k: p.get(k) for k in ("kind", "name", "smiles", "concentration", "genes", "gene", "text") if p.get(k) is not None},
        "sampling": {k: request.get(k) for k in ("temperature", "max_new_tokens") if request.get(k) is not None},
        "model": result.get("model"), "text": result.get("text"), "up": result.get("up"), "down": result.get("down"),
        "truncated": result.get("truncated"), "seconds": backend_seconds,
    }
    d = os.path.join(directory, "learnings")
    os.makedirs(d, mode=0o700, exist_ok=True)
    path = os.path.join(d, f"{row['day']}.jsonl")
    with _lock:
        fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
        with os.fdopen(fd, "a", encoding="utf-8") as f:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")

"""Protection for a server that other people can reach: an optional key, a rate limit, a queue cap,
and opt-in sharing of runs. Everything is off unless an environment variable turns it on, so a server
on your own desk behaves exactly as before.

    CELLGEMMA_API_KEY=...        every route except /health needs  Authorization: Bearer <key>
    CELLGEMMA_CORS=https://a.com,https://b.com   sites allowed to call the server from a browser (default: any)
    CELLGEMMA_RATE_PER_MIN=6     predictions per minute per visitor address (default: no limit)
    CELLGEMMA_MAX_QUEUE=4        runs waiting or running at once; more get "busy, try again" (default: no cap)
    CELLGEMMA_TRUST_PROXY=1      take the visitor address from X-Forwarded-For (only behind your own proxy)
    CELLGEMMA_SHARE_DIR=/data    let visitors choose to send one run back; saved as one line in shares.jsonl
"""
from __future__ import annotations

import hmac
import json
import os
import threading
import time
from collections import defaultdict, deque
from typing import Optional

SHARE_MAX_BYTES = 64_000
SHARE_BODY_MAX = 200_000
SHARE_NOTE_MAX = 500


def _int(name: str) -> int:
    try:
        return max(0, int(os.environ.get(name, "0") or 0))
    except ValueError:
        return 0


def api_key() -> str:
    return os.environ.get("CELLGEMMA_API_KEY", "").strip()


def cors_origins() -> list[str]:
    raw = os.environ.get("CELLGEMMA_CORS", "").strip()
    if not raw or raw == "*":
        return ["*"]
    return [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]


def rate_per_min() -> int:
    return _int("CELLGEMMA_RATE_PER_MIN")


def max_queue() -> int:
    return _int("CELLGEMMA_MAX_QUEUE")


def share_dir() -> str:
    return os.environ.get("CELLGEMMA_SHARE_DIR", "").strip()


def key_ok(header: Optional[str], expected: str) -> bool:
    """True when no key is required, or the Bearer token matches. Constant-time compare."""
    if not expected:
        return True
    if not header or not header.lower().startswith("bearer "):
        return False
    return hmac.compare_digest(header[7:].strip().encode(), expected.encode())


def client_ip(headers, peer: Optional[str], trust_proxy: Optional[bool] = None) -> str:
    if trust_proxy is None:
        trust_proxy = os.environ.get("CELLGEMMA_TRUST_PROXY") == "1"
    if trust_proxy:
        fwd = headers.get("x-forwarded-for", "")
        first = fwd.split(",")[0].strip()
        if first:
            return first
    return peer or "unknown"


class RateLimiter:
    """Sliding one-minute window per visitor. Memory is bounded: idle visitors are dropped."""

    def __init__(self, clock=time.monotonic, window: float = 60.0, max_visitors: int = 5000):
        self.clock, self.window, self.max_visitors = clock, window, max_visitors
        self.hits: dict[str, deque] = defaultdict(deque)
        self.lock = threading.Lock()

    def allow(self, who: str, limit: int) -> tuple[bool, int]:
        """(allowed, seconds_to_wait). limit 0 means no limit."""
        if limit <= 0:
            return True, 0
        now = self.clock()
        with self.lock:
            q = self.hits[who]
            while q and now - q[0] >= self.window:
                q.popleft()
            if len(q) >= limit:
                return False, max(1, int(self.window - (now - q[0])) + 1)
            q.append(now)
            if len(self.hits) > self.max_visitors:
                for k in [k for k, v in self.hits.items() if not v or now - v[-1] >= self.window]:
                    self.hits.pop(k, None)
            return True, 0


class QueueGate:
    """Counts runs that are waiting or running. The GPU does one at a time, so a long line only makes people wait."""

    def __init__(self):
        self.n = 0
        self.lock = threading.Lock()

    def enter(self, cap: int) -> bool:
        with self.lock:
            if cap > 0 and self.n >= cap:
                return False
            self.n += 1
            return True

    def leave(self) -> None:
        with self.lock:
            self.n = max(0, self.n - 1)


def clean_share(payload: dict) -> dict:
    """Keep only what a run needs to be understood later. Anything else the visitor sent is dropped."""
    run = payload.get("run") or {}
    pert = run.get("perturbation") or {}
    keep_p = {k: pert.get(k) for k in ("kind", "name", "smiles", "concentration", "genes", "gene", "text") if pert.get(k) is not None}

    def names(v):
        return [str(x.get("gene", x) if isinstance(x, dict) else x)[:30] for x in (v or [])][:60]

    return {
        "dataset": str(run.get("dataset", ""))[:40],
        "perturbation": keep_p,
        "up": names(run.get("up")),
        "down": names(run.get("down")),
        "text": str(run.get("text", ""))[:4000],
        "note": str(payload.get("note", "") or "")[:SHARE_NOTE_MAX],
        "model": str(run.get("model", ""))[:80],
    }


_share_lock = threading.Lock()


def save_share(directory: str, payload: dict, now: Optional[float] = None) -> dict:
    """Append one cleaned run. No address, no headers, no cookies: only the cleaned run and the time."""
    rec = clean_share(payload)
    rec["received"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now if now is not None else time.time()))
    line = json.dumps(rec, ensure_ascii=False)
    if len(line.encode()) > SHARE_MAX_BYTES:
        raise ValueError("That run is too large to share.")
    os.makedirs(directory, exist_ok=True)
    with _share_lock, open(os.path.join(directory, "shares.jsonl"), "a", encoding="utf-8") as f:
        f.write(line + "\n")
    return rec

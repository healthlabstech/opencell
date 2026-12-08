"""Settings for the CellGemma gateway, all from environment variables (see gateway/README.md)."""
from __future__ import annotations

import logging
import os
import secrets
from dataclasses import dataclass, field

log = logging.getLogger("gateway")


def _int(name: str, default: int) -> int:
    try:
        return max(0, int(os.environ.get(name, "") or default))
    except ValueError:
        return default


def _list(name: str) -> list[str]:
    return [x.strip().rstrip("/") for x in os.environ.get(name, "").split(",") if x.strip()]


@dataclass
class Settings:
    google_client_id: str = ""              # GATEWAY_GOOGLE_CLIENT_ID  (the OAuth web client id; not a secret)
    secret: str = ""                        # GATEWAY_SECRET  (signs sessions, scrambles ids; keep private)
    backends: list = field(default_factory=list)   # GATEWAY_BACKENDS  http://gpu1:8811,http://gpu2:8811,...
    backend_key: str = ""                   # GATEWAY_BACKEND_KEY  (the CELLGEMMA_API_KEY set on each GPU machine)
    allowed_origins: list = field(default_factory=list)  # GATEWAY_ORIGINS  https://your-site.example
    free_runs: int = 5                      # GATEWAY_FREE_RUNS  per Google account
    device_runs: int = 5                    # GATEWAY_DEVICE_RUNS  per device id
    ip_runs_per_day: int = 30               # GATEWAY_IP_RUNS_PER_DAY  per network address, a backstop
    queue_max: int = 60                     # GATEWAY_QUEUE_MAX  runs waiting at once
    session_hours: int = 12                 # GATEWAY_SESSION_HOURS
    run_timeout: float = 300.0              # seconds one run may take on a GPU machine
    queue_timeout: float = 600.0            # seconds a run may wait before it is dropped
    result_keep: float = 900.0              # seconds a finished result stays available
    ip_header: str = ""                     # GATEWAY_IP_HEADER  cf-connecting-ip, or x-forwarded-for behind your own proxy
    data_dir: str = "./data"                # GATEWAY_DATA_DIR
    poll_per_min: int = 90                  # how often one person may check on a run
    learn: bool = True                      # GATEWAY_LEARN=0 turns the anonymous run log off

    @classmethod
    def from_env(cls) -> "Settings":
        secret = os.environ.get("GATEWAY_SECRET", "").strip()
        if len(secret) < 32:
            secret = secrets.token_hex(32)
            log.warning("GATEWAY_SECRET is missing or shorter than 32 characters: using a random one. Sessions end when the gateway restarts and usage counts are not comparable across restarts.")
        return cls(
            google_client_id=os.environ.get("GATEWAY_GOOGLE_CLIENT_ID", "").strip(),
            secret=secret,
            backends=_list("GATEWAY_BACKENDS"),
            backend_key=os.environ.get("GATEWAY_BACKEND_KEY", "").strip(),
            allowed_origins=_list("GATEWAY_ORIGINS"),
            free_runs=_int("GATEWAY_FREE_RUNS", 5), device_runs=_int("GATEWAY_DEVICE_RUNS", 5),
            ip_runs_per_day=_int("GATEWAY_IP_RUNS_PER_DAY", 30), queue_max=_int("GATEWAY_QUEUE_MAX", 60),
            session_hours=_int("GATEWAY_SESSION_HOURS", 12),
            ip_header=os.environ.get("GATEWAY_IP_HEADER", "").strip().lower(),
            data_dir=os.environ.get("GATEWAY_DATA_DIR", "./data"),
            learn=os.environ.get("GATEWAY_LEARN", "1") != "0",
        )

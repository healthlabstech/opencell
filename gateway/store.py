"""Usage counts. Only scrambled ids and numbers are stored: no name, no email, no network address, no run content."""
from __future__ import annotations

import os
import sqlite3
import threading
import time


class Usage:
    def __init__(self, path: str):
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        self.db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.lock = threading.Lock()
        with self.lock:
            self.db.executescript("""
              PRAGMA journal_mode=WAL;
              CREATE TABLE IF NOT EXISTS users   (hid TEXT PRIMARY KEY, runs INTEGER NOT NULL DEFAULT 0);
              CREATE TABLE IF NOT EXISTS devices (did TEXT PRIMARY KEY, runs INTEGER NOT NULL DEFAULT 0);
              CREATE TABLE IF NOT EXISTS ips     (day TEXT, ip TEXT, runs INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, ip));
            """)
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass

    @staticmethod
    def today() -> str:
        return time.strftime("%Y-%m-%d", time.gmtime())

    def _get(self, sql, args) -> int:
        row = self.db.execute(sql, args).fetchone()
        return row[0] if row else 0

    def left(self, hid: str, did: str, free: int, per_device: int) -> int:
        with self.lock:
            return max(0, min(free - self._get("SELECT runs FROM users WHERE hid=?", (hid,)),
                              per_device - self._get("SELECT runs FROM devices WHERE did=?", (did,))))

    def reserve(self, hid: str, did: str, ip: str, free: int, per_device: int, per_ip_day: int, day: str | None = None):
        """Take one run from all three counters, or none. Returns (ok, reason)."""
        day = day or self.today()
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                if self._get("SELECT runs FROM users WHERE hid=?", (hid,)) >= free:
                    self.db.execute("ROLLBACK"); return False, "account"
                if self._get("SELECT runs FROM devices WHERE did=?", (did,)) >= per_device:
                    self.db.execute("ROLLBACK"); return False, "device"
                if per_ip_day and self._get("SELECT runs FROM ips WHERE day=? AND ip=?", (day, ip)) >= per_ip_day:
                    self.db.execute("ROLLBACK"); return False, "network"
                self.db.execute("INSERT INTO users(hid,runs) VALUES(?,1) ON CONFLICT(hid) DO UPDATE SET runs=runs+1", (hid,))
                self.db.execute("INSERT INTO devices(did,runs) VALUES(?,1) ON CONFLICT(did) DO UPDATE SET runs=runs+1", (did,))
                self.db.execute("INSERT INTO ips(day,ip,runs) VALUES(?,?,1) ON CONFLICT(day,ip) DO UPDATE SET runs=runs+1", (day, ip))
                self.db.execute("COMMIT")
                return True, ""
            except Exception:
                self.db.execute("ROLLBACK")
                raise

    def refund(self, hid: str, did: str, ip: str, day: str | None = None):
        """A run that never reached the model is given back."""
        day = day or self.today()
        with self.lock:
            self.db.execute("UPDATE users SET runs=MAX(0,runs-1) WHERE hid=?", (hid,))
            self.db.execute("UPDATE devices SET runs=MAX(0,runs-1) WHERE did=?", (did,))
            self.db.execute("UPDATE ips SET runs=MAX(0,runs-1) WHERE day=? AND ip=?", (day, ip))

    def prune(self, keep_days: int = 3):
        with self.lock:
            cutoff = time.strftime("%Y-%m-%d", time.gmtime(time.time() - keep_days * 86400))
            self.db.execute("DELETE FROM ips WHERE day < ?", (cutoff,))

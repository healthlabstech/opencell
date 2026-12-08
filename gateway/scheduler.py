"""The line in front of the GPU machines. One run at a time per machine, first come first served, in memory.
A run that never reached the model is given back to the visitor's allowance."""
from __future__ import annotations

import asyncio
import collections
import secrets
import time
from dataclasses import dataclass, field
from typing import Optional

import httpx

import learn


class QueueFull(Exception):
    pass


class AlreadyActive(Exception):
    def __init__(self, run_id: str):
        self.run_id = run_id


@dataclass
class Job:
    owner: str
    did: str
    ip: str
    day: str
    body: dict
    id: str = field(default_factory=lambda: secrets.token_urlsafe(18))
    status: str = "queued"          # queued | running | done | error | cancelled
    result: Optional[dict] = None
    error: Optional[str] = None
    created: float = 0.0
    started: float = 0.0
    finished: float = 0.0
    attempts: int = 0
    backend: str = ""


@dataclass
class Backend:
    url: str
    ok: bool = False
    cooldown: float = 0.0
    last_error: str = ""


class Scheduler:
    def __init__(self, settings, http: httpx.AsyncClient, usage, clock=time.monotonic):
        self.s, self.http, self.usage, self.clock = settings, http, usage, clock
        self.backends = [Backend(u) for u in settings.backends]
        self.jobs: dict[str, Job] = {}
        self.q: collections.deque[Job] = collections.deque()
        self.active: dict[str, str] = {}
        self.cv = asyncio.Condition()
        self.avg = 60.0                       # seconds per run, learned as runs finish
        self.closing = False
        self.tasks: list[asyncio.Task] = []
        self.done_count = self.fail_count = 0

    # ------------------------------------------------------------ lifecycle
    async def start(self):
        await self.check_health()
        self.tasks = [asyncio.create_task(self._worker(b)) for b in self.backends]
        self.tasks += [asyncio.create_task(self._health_loop()), asyncio.create_task(self._sweeper())]

    async def stop(self):
        self.closing = True
        async with self.cv:
            self.cv.notify_all()
        for t in self.tasks:
            t.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)

    # ------------------------------------------------------------ public
    def online(self) -> int:
        return sum(1 for b in self.backends if b.ok)

    def position(self, job: Job) -> int:
        if job.status != "queued":
            return 0
        try:
            return list(self.q).index(job) + 1
        except ValueError:
            return 0

    def wait_seconds(self, job: Optional[Job] = None) -> int:
        ahead = self.position(job) if job else len(self.q) + 1
        return int(round(max(1, ahead) * self.avg / max(1, self.online())))

    def status(self) -> dict:
        running = sum(1 for j in self.jobs.values() if j.status == "running")
        return {"online": self.online(), "total": len(self.backends), "queued": len(self.q), "running": running, "wait_seconds": self.wait_seconds() if self.online() else None}

    async def submit(self, job: Job) -> Job:
        if job.owner in self.active:
            raise AlreadyActive(self.active[job.owner])
        if len(self.q) >= self.s.queue_max:
            raise QueueFull()
        job.created = self.clock()
        self.jobs[job.id] = job
        self.active[job.owner] = job.id
        self.q.append(job)
        async with self.cv:
            self.cv.notify_all()
        return job

    def cancel(self, job: Job) -> bool:
        if job.status != "queued":
            return False
        try:
            self.q.remove(job)
        except ValueError:
            pass
        self._finish(job, "cancelled", error="Cancelled. This run was not counted.", refund=True)
        return True

    # ------------------------------------------------------------ internals
    def _finish(self, job: Job, status: str, result=None, error=None, refund=False):
        job.status, job.result, job.error, job.finished = status, result, error, self.clock()
        if self.active.get(job.owner) == job.id:
            del self.active[job.owner]
        if refund:
            self.usage.refund(job.owner, job.did, job.ip, job.day)

    def _headers(self) -> dict:
        return {"Authorization": f"Bearer {self.s.backend_key}"} if self.s.backend_key else {}

    async def check_health(self):
        async def one(b: Backend):
            try:
                r = await self.http.get(b.url + "/health", timeout=8)
                h = r.json()
                b.ok, b.last_error = bool(r.status_code == 200 and h.get("ok")), "" if h.get("ok") else "model not ready"
            except Exception as e:
                b.ok, b.last_error = False, type(e).__name__
        await asyncio.gather(*(one(b) for b in self.backends))

    async def _poke(self):
        async with self.cv:
            self.cv.notify_all()

    async def _health_loop(self):
        while not self.closing:
            await asyncio.sleep(5 if any(not b.ok for b in self.backends) else 20)
            await self.check_health()
            async with self.cv:
                self.cv.notify_all()

    async def _sweeper(self):
        while not self.closing:
            await asyncio.sleep(30)
            self.sweep()

    def sweep(self):
        now = self.clock()
        for j in list(self.q):
            if now - j.created > self.s.queue_timeout:
                self.q.remove(j)
                self._finish(j, "error", error="The wait was too long, so this run was dropped. It was not counted. Try again later.", refund=True)
        for jid, j in list(self.jobs.items()):
            if j.status in ("done", "error", "cancelled") and now - j.finished > self.s.result_keep:
                del self.jobs[jid]
        self.usage.prune()

    def _ready(self, b: Backend) -> bool:
        return b.ok and self.clock() >= b.cooldown

    async def _worker(self, b: Backend):
        while not self.closing:
            async with self.cv:
                await self.cv.wait_for(lambda: self.closing or (self.q and self._ready(b)))
                if self.closing:
                    return
                job = self.q.popleft()
            await self._run(b, job)

    async def _run(self, b: Backend, job: Job):
        job.status, job.started, job.backend = "running", self.clock(), b.url
        transient = ""
        try:
            r = await self.http.post(b.url + "/predict", json=job.body, headers=self._headers(), timeout=self.s.run_timeout)
            if r.status_code == 200:
                res = r.json()
                res.pop("prompt", None)
                secs = self.clock() - job.started
                self.avg = 0.7 * self.avg + 0.3 * secs
                self.done_count += 1
                if self.s.learn:
                    try:
                        learn.record(self.s.data_dir, job.body, res, round(secs, 1))
                    except OSError:
                        pass
                self._finish(job, "done", result=res)
                return
            if r.status_code in (401, 429, 500, 502, 503, 504):
                transient = f"HTTP {r.status_code}"
            else:
                try:
                    detail = r.json().get("detail")
                except Exception:
                    detail = None
                self.fail_count += 1
                self._finish(job, "error", error=str(detail)[:300] if isinstance(detail, str) else "The model could not run this request.", refund=True)
                return
        except (httpx.TransportError, httpx.TimeoutException) as e:
            transient = type(e).__name__
        # the machine is busy, loading or unreachable: rest it, and try this run once more elsewhere
        b.ok, b.cooldown, b.last_error = False, self.clock() + 20, transient
        asyncio.get_running_loop().call_later(20.5, lambda: asyncio.ensure_future(self._poke()))
        if job.attempts < 1:
            job.attempts += 1
            job.status = "queued"
            self.q.appendleft(job)
            async with self.cv:
                self.cv.notify_all()
        else:
            self.fail_count += 1
            self._finish(job, "error", error="The model servers could not run this right now. This run was not counted. Try again in a minute.", refund=True)

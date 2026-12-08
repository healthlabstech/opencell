"""The CellGemma gateway: Google sign-in, a free allowance per account and per device, a queue over the GPU machines.
The GPU machines are never exposed to visitors. Only this service talks to them, with a key."""
from __future__ import annotations

import asyncio
import os
import ipaddress
import re
import time
from contextlib import asynccontextmanager
from typing import Annotated, Literal, Optional

import httpx
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, StringConstraints

import auth
from config import Settings
from scheduler import AlreadyActive, Job, QueueFull, Scheduler
from store import Usage

NOTICE = "Research use only. Predictions are hypotheses to test in the lab, not clinical advice."
def network_of(ip: str) -> str:
    """The network a visitor sits on. An IPv6 home or phone network hands every device thousands of addresses,
    so IPv6 is grouped by its /64 block. Without this, one person could rotate addresses to dodge the limit.
    IPv4 stays as it is. A value that is not an address is returned unchanged."""
    try:
        a = ipaddress.ip_address(ip.split("%")[0])
    except ValueError:
        return ip
    if a.version == 6:
        if a.ipv4_mapped:
            return str(a.ipv4_mapped)
        return str(ipaddress.ip_network((int(a) >> 64 << 64, 64)))
    return str(a)


SYMBOL = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$")   # no leading dot: "..", "." and hidden names never reach a GPU machine path
MAX_BODY = 16_000


class Perturbation(BaseModel):
    kind: Literal["drug", "gene", "cytokine", "clinical"]
    name: Optional[str] = Field(None, max_length=120)
    smiles: Optional[str] = Field(None, max_length=600)
    concentration: Optional[str] = Field(None, max_length=40)
    genes: Optional[list[Annotated[str, StringConstraints(max_length=30)]]] = Field(None, max_length=4)
    gene: Optional[str] = Field(None, max_length=30)
    text: Optional[str] = Field(None, max_length=300)


class RunRequest(BaseModel):
    dataset: str = Field(pattern=r"^[a-z0-9_]{2,24}$")
    perturbation: Perturbation
    cell_idx: int = Field(0, ge=0, le=100000)
    temperature: float = Field(0.7, ge=0.05, le=1.5)
    max_new_tokens: int = Field(512, ge=16, le=1024)
    seed: Optional[int] = Field(None, ge=0, le=2**31 - 1)
    top_n: int = Field(12, ge=1, le=30)


class Credential(BaseModel):
    credential: str = Field(max_length=4000)
    device: str = Field(max_length=64)


class Limiter:
    """A sliding one-minute window per key."""

    def __init__(self, clock=time.monotonic):
        self.hits: dict[str, list] = {}
        self.clock = clock

    def allow(self, key: str, limit: int, window: float = 60.0) -> bool:
        now = self.clock()
        q = [t for t in self.hits.get(key, []) if now - t < window]
        if len(q) >= limit:
            self.hits[key] = q
            return False
        q.append(now)
        self.hits[key] = q
        if len(self.hits) > 20000:
            self.hits = {k: v for k, v in self.hits.items() if v and now - v[-1] < window}
        return True


def create_app(settings: Optional[Settings] = None, http: Optional[httpx.AsyncClient] = None, google_http: Optional[httpx.AsyncClient] = None, clock=time.time) -> FastAPI:
    s = settings or Settings.from_env()
    ctx: dict = {}
    limiter = Limiter()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        client = http or httpx.AsyncClient()
        gclient = google_http or httpx.AsyncClient()
        os.makedirs(s.data_dir, mode=0o700, exist_ok=True)
        ctx["usage"] = usage = Usage(os.path.join(s.data_dir, "usage.db"))
        ctx["sched"] = sched = Scheduler(s, client, usage)
        ctx["sessions"] = auth.Sessions(s.secret, s.session_hours, clock)
        ctx["google"] = auth.GoogleVerifier(s.google_client_id, gclient, clock=clock)
        ctx["cache"] = {}
        await sched.start()
        yield
        await sched.stop()
        if http is None:
            await client.aclose()
        if google_http is None:
            await gclient.aclose()

    app = FastAPI(title="CellGemma gateway", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)

    # ------------------------------------------------------------ helpers
    def ip_of(request: Request) -> str:
        raw = request.headers.get(s.ip_header, "") if s.ip_header else ""
        if raw:
            ip = raw.split(",")[-1].strip() if s.ip_header == "x-forwarded-for" else raw.split(",")[0].strip()
        else:
            ip = request.client.host if request.client else "unknown"
        return network_of(ip)

    def need_user(request: Request) -> str:
        h = request.headers.get("authorization", "")
        try:
            return ctx["sessions"].check(h[7:].strip() if h.lower().startswith("bearer ") else None)
        except auth.AuthError as e:
            raise HTTPException(401, str(e), headers={"WWW-Authenticate": "Bearer"})

    def need_device(request: Request) -> str:
        d = request.headers.get("x-device-id", "")
        if not auth.DEVICE_RE.match(d):
            raise HTTPException(400, "This browser did not send a device id. Reload the page.")
        return auth.scramble(s.secret, "device", d)

    def throttle(key: str, n: int):
        if not limiter.allow(key, n):
            raise HTTPException(429, "Too many requests. Wait a minute and try again.", headers={"Retry-After": "60"})

    def runs_left(hid: str, did: str) -> int:
        return ctx["usage"].left(hid, did, s.free_runs, s.device_runs)

    # ------------------------------------------------------------ middleware
    @app.middleware("http")
    async def edge(request: Request, call_next):
        origin = request.headers.get("origin")
        ok = bool(origin) and origin.rstrip("/") in s.allowed_origins
        head = {"Access-Control-Allow-Origin": origin, "Vary": "Origin"} if ok else {}
        if request.method == "OPTIONS" and "access-control-request-method" in request.headers:
            if ok:
                head.update({"Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS", "Access-Control-Allow-Headers": "authorization, content-type, x-device-id", "Access-Control-Max-Age": "600"})
            return Response(status_code=204, headers=head)
        try:
            if int(request.headers.get("content-length") or 0) > MAX_BODY:
                return JSONResponse({"detail": "That request is too large."}, status_code=413, headers=head)
        except ValueError:
            return JSONResponse({"detail": "Bad request."}, status_code=400, headers=head)
        try:
            res = await call_next(request)
        except Exception:
            res = JSONResponse({"detail": "Something went wrong on our side."}, status_code=500)
        res.headers.update(head)
        res.headers["Cache-Control"] = "no-store"
        res.headers["X-Content-Type-Options"] = "nosniff"
        res.headers["Referrer-Policy"] = "no-referrer"
        return res

    # ------------------------------------------------------------ public
    @app.get("/config")
    def config():
        return {"auth": bool(s.google_client_id), "google_client_id": s.google_client_id, "free_runs": s.free_runs, "device_runs": s.device_runs, "notice": NOTICE}

    @app.get("/status")
    def status(request: Request):
        throttle("status:" + ip_of(request), 60)
        return {**ctx["sched"].status(), "notice": NOTICE}

    @app.post("/auth/google")
    async def sign_in(body: Credential, request: Request):
        throttle("auth:" + ip_of(request), 20)
        if not s.google_client_id:
            raise HTTPException(503, "Sign-in is not set up on this server.")
        if not auth.DEVICE_RE.match(body.device):
            raise HTTPException(400, "This browser did not send a device id. Reload the page.")
        try:
            sub = await ctx["google"].verify(body.credential)
        except auth.AuthError as e:
            raise HTTPException(401, str(e))
        hid = auth.scramble(s.secret, "id", sub)
        token, exp = ctx["sessions"].issue(hid)
        did = auth.scramble(s.secret, "device", body.device)
        return {"token": token, "expires": exp, "runs_left": runs_left(hid, did), "free_runs": s.free_runs}

    # ------------------------------------------------------------ signed in
    @app.get("/me")
    def me(request: Request):
        hid, did = need_user(request), need_device(request)
        return {"runs_left": runs_left(hid, did), "free_runs": s.free_runs}

    async def backend_get(path: str, params: Optional[dict] = None, ttl: int = 0):
        key = path + repr(sorted((params or {}).items()))
        hit = ctx["cache"].get(key)
        if hit and hit[0] > time.monotonic():
            return hit[1]
        sched: Scheduler = ctx["sched"]
        order = sorted(sched.backends, key=lambda b: not b.ok)
        for b in order[:2]:
            try:
                r = await sched.http.get(b.url + path, params=params, headers=sched._headers(), timeout=25)
            except httpx.HTTPError:
                continue
            if r.status_code == 200:
                data = r.json()
                if ttl:
                    ctx["cache"][key] = (time.monotonic() + ttl, data)
                return data
            if r.status_code in (404, 422):
                try:
                    d = r.json().get("detail")
                except Exception:
                    d = None
                raise HTTPException(r.status_code, d if isinstance(d, str) else "Not found.")
        raise HTTPException(503, "The model servers are not reachable right now.")

    @app.get("/datasets")
    async def datasets(request: Request):
        throttle("h:" + need_user(request), 120)
        return await backend_get("/datasets", ttl=300)

    @app.get("/genes")
    async def genes(request: Request, q: str = "", limit: int = 25):
        throttle("h:" + need_user(request), 120)
        if len(q) > 30 or not re.match(r"^[A-Za-z0-9._-]*$", q):
            raise HTTPException(422, "That does not look like a gene name.")
        return await backend_get("/genes", {"q": q, "limit": max(1, min(limit, 50))}, ttl=300)

    @app.get("/gene/{symbol}")
    async def gene(symbol: str, request: Request):
        throttle("h:" + need_user(request), 120)
        if not SYMBOL.match(symbol):
            raise HTTPException(422, f"'{symbol[:30]}' does not look like a gene name.")
        return await backend_get(f"/gene/{symbol}", ttl=600)

    @app.get("/sources")
    async def sources(request: Request):
        throttle("h:" + need_user(request), 60)
        return await backend_get("/sources", ttl=3600)

    # ------------------------------------------------------------ runs
    def view(job: Job, hid: str, did: str) -> dict:
        sched: Scheduler = ctx["sched"]
        out = {"id": job.id, "status": job.status, "position": sched.position(job), "wait_seconds": sched.wait_seconds(job) if job.status == "queued" else 0, "runs_left": runs_left(hid, did)}
        if job.status == "done":
            out["result"] = job.result
        if job.status in ("error", "cancelled"):
            out["error"] = job.error
        return out

    @app.post("/runs", status_code=202)
    async def create_run(body: RunRequest, request: Request):
        hid, did, ip = need_user(request), need_device(request), auth.scramble(s.secret, "ip", ip_of(request))
        throttle("run:" + hid, 10)
        sched: Scheduler = ctx["sched"]
        if sched.online() == 0:
            raise HTTPException(503, "The model servers are offline right now. Nothing was counted. Try again soon.")
        if len(sched.q) >= s.queue_max:
            raise HTTPException(503, "Heavy traffic: the line is full. Nothing was counted. Try again in a few minutes.")
        if hid in sched.active:
            raise HTTPException(409, "You already have a run in progress.", headers={"X-Run-Id": sched.active[hid]})
        ok, why = ctx["usage"].reserve(hid, did, ip, s.free_runs, s.device_runs, s.ip_runs_per_day)
        if not ok:
            msg = {"account": f"You have used your {s.free_runs} free runs.", "device": f"This device has used its {s.device_runs} free runs.", "network": "This network has made many runs today. Try again tomorrow."}[why]
            raise HTTPException(429, msg, headers={"X-Quota": why})
        payload = body.model_dump(exclude_none=True)
        payload["perturbation"] = {k: v for k, v in payload["perturbation"].items() if v is not None}
        payload["include_prompt"] = False
        job = Job(owner=hid, did=did, ip=ip, day=Usage.today(), body=payload)
        try:
            await sched.submit(job)
        except (QueueFull, AlreadyActive):
            ctx["usage"].refund(hid, did, ip, job.day)
            raise HTTPException(503, "Heavy traffic: the line is full. Nothing was counted. Try again in a few minutes.")
        return view(job, hid, did)

    def own_job(run_id: str, hid: str) -> Job:
        job = ctx["sched"].jobs.get(run_id)
        if job is None or job.owner != hid:
            raise HTTPException(404, "That run was not found. Results are kept for 15 minutes.")
        return job

    @app.get("/runs/{run_id}")
    async def get_run(run_id: str, request: Request):
        hid, did = need_user(request), need_device(request)
        throttle("poll:" + hid, s.poll_per_min)
        return view(own_job(run_id, hid), hid, did)

    @app.delete("/runs/{run_id}")
    async def cancel_run(run_id: str, request: Request):
        hid, did = need_user(request), need_device(request)
        job = own_job(run_id, hid)
        if not ctx["sched"].cancel(job):
            raise HTTPException(409, "This run has already started and cannot be cancelled.")
        return view(job, hid, did)

    app.state.ctx = ctx
    return app

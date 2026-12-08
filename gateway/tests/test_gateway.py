import json
import os
import time

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient

import auth
import helpers as H
from app import create_app
from config import Settings

DEV = "device-aaaaaaaaaaaaaaaa"
ORIGIN = "https://site.example"
DRUG = {"dataset": "tahoe", "perturbation": {"kind": "drug", "name": "Panobinostat", "concentration": "0.5 uM"}}


def settings(tmp_path, **over):
    base = dict(google_client_id=H.CLIENT_ID, secret="s" * 40, backends=["http://backend1:8811"], backend_key="backend-secret", allowed_origins=[ORIGIN],
                free_runs=5, device_runs=5, ip_runs_per_day=30, queue_max=60, data_dir=str(tmp_path), run_timeout=5, queue_timeout=600, poll_per_min=100000)
    base.update(over)
    return Settings(**base)


class Rig:
    def __init__(self, tmp_path, n=1, **over):
        self.backends = [H.Backend() for _ in range(n)]
        urls = [f"http://backend{i + 1}:8811" for i in range(n)]
        routes = {u.split("//")[1].split(":")[0]: H.make_backend(sp) for u, sp in zip(urls, self.backends)}

        class Router(httpx.AsyncBaseTransport):
            async def handle_async_request(self, request):
                return await httpx.ASGITransport(app=routes[request.url.host]).handle_async_request(request)

        self.http = httpx.AsyncClient(transport=Router())
        self.gh = httpx.AsyncClient(transport=H.google_transport())
        self.s = settings(tmp_path, backends=urls, **over)
        self.app = create_app(self.s, http=self.http, google_http=self.gh)
        self.tmp = tmp_path

    def __enter__(self):
        self.c = TestClient(self.app).__enter__()
        return self

    def __exit__(self, *a):
        self.c.__exit__(*a)

    def login(self, sub="1234567890", device=DEV, **kw):
        r = self.c.post("/auth/google", json={"credential": H.id_token(sub=sub, **kw), "device": device})
        assert r.status_code == 200, r.text
        return {"Authorization": f"Bearer {r.json()['token']}", "X-Device-Id": device}

    def wait(self, run_id, h, until=("done", "error", "cancelled"), secs=6):
        end = time.time() + secs
        while time.time() < end:
            r = self.c.get(f"/runs/{run_id}", headers=h).json()
            if r["status"] in until:
                return r
            time.sleep(0.03)
        raise AssertionError(f"still {r['status']}")


@pytest.fixture
def rig(tmp_path):
    with Rig(tmp_path) as r:
        yield r


# ---------------------------------------------------------------- sign in

def test_config_is_public_and_says_what_is_needed(rig):
    c = rig.c.get("/config").json()
    assert c["auth"] is True and c["google_client_id"] == H.CLIENT_ID and c["free_runs"] == 5


def test_a_good_google_token_gives_a_session_and_the_allowance(rig):
    r = rig.c.post("/auth/google", json={"credential": H.id_token(), "device": DEV})
    assert r.status_code == 200 and r.json()["runs_left"] == 5 and "." in r.json()["token"]


@pytest.mark.parametrize("name,kw", [
    ("wrong audience", dict(aud="someone-else.apps.googleusercontent.com")),
    ("wrong issuer", dict(iss="https://evil.example")),
    ("expired", dict(exp_in=-3600)),
    ("email not verified", dict(email_verified=False)),
    ("unknown signing key id", dict(kid="nope")),
    ("signed by someone else", dict(pem=H.OTHER_PEM)),
])
def test_bad_google_tokens_are_refused(rig, name, kw):
    r = rig.c.post("/auth/google", json={"credential": H.id_token(**kw), "device": DEV})
    assert r.status_code == 401, name
    assert "token" not in r.json()


def test_a_token_signed_with_the_public_key_as_a_secret_is_refused(rig):
    """The classic algorithm-confusion attack."""
    pub = H.KEY.public_key().public_bytes(__import__("cryptography").hazmat.primitives.serialization.Encoding.PEM, __import__("cryptography").hazmat.primitives.serialization.PublicFormat.SubjectPublicKeyInfo)
    now = int(time.time())
    try:
        forged = jwt.encode({"sub": "1", "aud": H.CLIENT_ID, "iss": "https://accounts.google.com", "iat": now, "exp": now + 99, "email_verified": True}, pub, algorithm="HS256", headers={"kid": "k1"})
    except Exception:
        pytest.skip("this PyJWT refuses to build the forged token, which is the point")
    assert rig.c.post("/auth/google", json={"credential": forged, "device": DEV}).status_code == 401


def test_unsigned_token_is_refused(rig):
    now = int(time.time())
    t = jwt.encode({"sub": "1", "aud": H.CLIENT_ID, "iss": "https://accounts.google.com", "iat": now, "exp": now + 99, "email_verified": True}, None, algorithm="none", headers={"kid": "k1"})
    assert rig.c.post("/auth/google", json={"credential": t, "device": DEV}).status_code == 401


@pytest.mark.parametrize("cred", ["", "abc", "a.b.c", "x" * 3000])
def test_rubbish_credentials_are_refused(rig, cred):
    assert rig.c.post("/auth/google", json={"credential": cred, "device": DEV}).status_code == 401


def test_sign_in_needs_a_device_id(rig):
    assert rig.c.post("/auth/google", json={"credential": H.id_token(), "device": "short"}).status_code == 400


def test_sign_in_is_rate_limited_per_address(rig):
    codes = [rig.c.post("/auth/google", json={"credential": "x" * 30, "device": DEV}).status_code for _ in range(25)]
    assert codes[:20] == [401] * 20 and set(codes[20:]) == {429}


def test_sign_in_is_off_when_no_client_id_is_configured(tmp_path):
    with Rig(tmp_path, google_client_id="") as r:
        assert r.c.get("/config").json()["auth"] is False
        assert r.c.post("/auth/google", json={"credential": "x" * 30, "device": DEV}).status_code == 503


def test_sessions_cannot_be_forged_or_stretched(rig):
    h = rig.login()
    tok = h["Authorization"].split()[1]
    body, sig = tok.split(".")
    for bad in (tok[:-2] + "xx", body + "." + sig[::-1], "x.y", "", body):
        r = rig.c.get("/me", headers={"Authorization": f"Bearer {bad}", "X-Device-Id": DEV})
        assert r.status_code == 401
    assert rig.c.get("/me", headers={"X-Device-Id": DEV}).status_code == 401
    # a session made with another secret
    other = auth.Sessions("z" * 40).issue("a" * 32)[0]
    assert rig.c.get("/me", headers={"Authorization": f"Bearer {other}", "X-Device-Id": DEV}).status_code == 401


def test_an_expired_session_is_refused():
    t = [1000.0]
    s = auth.Sessions("k" * 40, hours=1, clock=lambda: t[0])
    tok, _ = s.issue("a" * 32)
    assert s.check(tok) == "a" * 32
    t[0] += 3601
    with pytest.raises(auth.AuthError):
        s.check(tok)


def test_me_shows_the_allowance_and_needs_a_device_id(rig):
    h = rig.login()
    assert rig.c.get("/me", headers=h).json() == {"runs_left": 5, "free_runs": 5}
    assert rig.c.get("/me", headers={"Authorization": h["Authorization"]}).status_code == 400


# ---------------------------------------------------------------- runs, queue, allowance

def test_a_run_goes_through_the_queue_and_comes_back(rig):
    h = rig.login()
    r = rig.c.post("/runs", json=DRUG, headers=h)
    assert r.status_code == 202 and r.json()["status"] in ("queued", "running")
    done = rig.wait(r.json()["id"], h)
    assert done["status"] == "done" and done["result"]["up"] == ["MYC"] and done["runs_left"] == 4
    assert "prompt" not in done["result"]


def test_the_backend_gets_the_backend_key_and_never_the_visitors_session(rig):
    h = rig.login()
    rid = rig.c.post("/runs", json=DRUG, headers=h).json()["id"]
    rig.wait(rid, h)
    sent = rig.backends[0].seen_auth
    assert sent and set(sent) == {"Bearer backend-secret"}
    assert h["Authorization"] not in sent


def test_a_visitor_cannot_smuggle_extra_fields_to_the_model(rig):
    h = rig.login()
    body = {**DRUG, "include_prompt": True, "max_new_tokens": 1024, "evil": "x", "perturbation": {**DRUG["perturbation"], "also": "y"}}
    rid = rig.c.post("/runs", json=body, headers=h).json()["id"]
    rig.wait(rid, h)
    sent = rig.backends[0].calls[-1]
    assert sent["include_prompt"] is False and "evil" not in sent and "also" not in sent["perturbation"]


@pytest.mark.parametrize("patch", [
    {"dataset": "../../etc/passwd"}, {"dataset": "A"}, {"max_new_tokens": 5000}, {"temperature": 9}, {"cell_idx": -1}, {"top_n": 500},
    {"perturbation": {"kind": "rm -rf"}}, {"perturbation": {"kind": "drug", "name": "x" * 500}},
])
def test_bad_requests_are_refused_and_cost_nothing(rig, patch):
    h = rig.login()
    r = rig.c.post("/runs", json={**DRUG, **patch}, headers=h)
    assert r.status_code == 422
    assert rig.c.get("/me", headers=h).json()["runs_left"] == 5
    assert not rig.backends[0].calls


def test_a_huge_request_is_refused_early(rig):
    h = rig.login()
    r = rig.c.post("/runs", content=b"x" * 20000, headers={**h, "Content-Type": "application/json"})
    assert r.status_code == 413


def test_five_free_runs_then_the_account_is_done(rig):
    h = rig.login()
    for i in range(5):
        rid = rig.c.post("/runs", json=DRUG, headers=h).json()["id"]
        assert rig.wait(rid, h)["status"] == "done"
    r = rig.c.post("/runs", json=DRUG, headers=h)
    assert r.status_code == 429 and r.headers["x-quota"] == "account" and "5 free runs" in r.json()["detail"]
    assert len(rig.backends[0].calls) == 5


def test_the_device_has_its_own_limit_even_across_accounts(tmp_path):
    with Rig(tmp_path, free_runs=3, device_runs=2) as r:
        a = r.login(sub="a")
        for _ in range(2):
            r.wait(r.c.post("/runs", json=DRUG, headers=a).json()["id"], a)
        b = r.login(sub="b")                      # a different Google account on the same device
        res = r.c.post("/runs", json=DRUG, headers=b)
        assert res.status_code == 429 and res.headers["x-quota"] == "device"
        c = r.login(sub="b", device="device-bbbbbbbbbbbbbbbb")   # same account, new device: the account count still holds
        assert r.c.post("/runs", json=DRUG, headers=c).status_code == 202


def test_the_network_has_a_daily_backstop(tmp_path):
    with Rig(tmp_path, ip_runs_per_day=2) as r:
        for i in range(2):
            h = r.login(sub=f"u{i}", device=f"device-{i}xxxxxxxxxxxxxx")
            r.wait(r.c.post("/runs", json=DRUG, headers=h).json()["id"], h)
        h = r.login(sub="u9", device="device-9xxxxxxxxxxxxxxx")
        res = r.c.post("/runs", json=DRUG, headers=h)
        assert res.status_code == 429 and res.headers["x-quota"] == "network"


def test_a_failed_run_is_given_back(rig):
    rig.backends[0].status = 422
    h = rig.login()
    rid = rig.c.post("/runs", json=DRUG, headers=h).json()["id"]
    out = rig.wait(rid, h)
    assert out["status"] == "error" and "model said no" in out["error"] and out["runs_left"] == 5


def test_one_run_at_a_time_per_person(rig):
    rig.backends[0].delay = 0.5
    h = rig.login()
    first = rig.c.post("/runs", json=DRUG, headers=h).json()["id"]
    r = rig.c.post("/runs", json=DRUG, headers=h)
    assert r.status_code == 409 and r.headers["x-run-id"] == first
    assert rig.c.get("/me", headers=h).json()["runs_left"] == 4     # the refused one cost nothing
    rig.wait(first, h)
    assert rig.c.post("/runs", json=DRUG, headers=h).status_code == 202


def test_people_wait_in_line_in_order_and_see_their_place(rig):
    rig.backends[0].delay = 0.4
    hs = [rig.login(sub=f"u{i}", device=f"device-{i}xxxxxxxxxxxxxx") for i in range(3)]
    ids = [rig.c.post("/runs", json=DRUG, headers=h).json()["id"] for h in hs]
    time.sleep(0.15)
    pos = [rig.c.get(f"/runs/{i}", headers=h).json() for i, h in zip(ids, hs)]
    assert [p["status"] for p in pos] == ["running", "queued", "queued"]
    assert [p["position"] for p in pos] == [0, 1, 2] and pos[2]["wait_seconds"] >= pos[1]["wait_seconds"] > 0
    for i, h in zip(ids, hs):
        assert rig.wait(i, h)["status"] == "done"
    assert rig.backends[0].peak == 1            # one at a time on a Backend


def test_two_backends_work_at_the_same_time(tmp_path):
    with Rig(tmp_path, n=2) as r:
        for sp in r.backends:
            sp.delay = 0.4
        hs = [r.login(sub=f"u{i}", device=f"device-{i}xxxxxxxxxxxxxx") for i in range(2)]
        ids = [r.c.post("/runs", json=DRUG, headers=h).json()["id"] for h in hs]
        for i, h in zip(ids, hs):
            assert r.wait(i, h)["status"] == "done"
        assert [len(sp.calls) for sp in r.backends] == [1, 1]


def test_a_run_that_one_backend_cannot_do_moves_to_another(tmp_path):
    with Rig(tmp_path, n=2) as r:
        r.backends[0].status = 503
        for i in range(3):
            h = r.login(sub=f"u{i}", device=f"device-{i}xxxxxxxxxxxxxx")
            out = r.wait(r.c.post("/runs", json=DRUG, headers=h).json()["id"], h)
            assert out["status"] == "done" and out["runs_left"] == 4
        assert len(r.backends[1].calls) == 3         # the broken one was rested, the good one did all three


def test_if_every_backend_fails_the_run_is_given_back(tmp_path):
    with Rig(tmp_path, n=2) as r:
        for sp in r.backends:
            sp.status = 503
        h = r.login()
        rid = r.c.post("/runs", json=DRUG, headers=h).json()["id"]
        out = r.wait(rid, h, secs=10)
        assert out["status"] == "error" and "not counted" in out["error"] and out["runs_left"] == 5


def test_when_no_backend_is_online_nothing_is_counted(rig):
    rig.app.state.ctx["sched"].backends[0].ok = False
    h = rig.login()
    r = rig.c.post("/runs", json=DRUG, headers=h)
    assert r.status_code == 503 and "offline" in r.json()["detail"]
    assert rig.c.get("/me", headers=h).json()["runs_left"] == 5


def test_a_full_line_says_heavy_traffic_and_counts_nothing(tmp_path):
    with Rig(tmp_path, queue_max=1) as r:
        r.backends[0].delay = 0.6
        a, b, c = (r.login(sub=s, device=f"device-{s}xxxxxxxxxxxxxx") for s in "abc")
        r.c.post("/runs", json=DRUG, headers=a)
        time.sleep(0.15)                                           # a is running, the line is empty
        assert r.c.post("/runs", json=DRUG, headers=b).status_code == 202   # b waits
        full = r.c.post("/runs", json=DRUG, headers=c)
        assert full.status_code == 503 and "Heavy traffic" in full.json()["detail"]
        assert r.c.get("/me", headers=c).json()["runs_left"] == 5


def test_a_waiting_run_can_be_cancelled_and_is_given_back(rig):
    rig.backends[0].delay = 0.6
    a, b = rig.login(sub="a", device="device-axxxxxxxxxxxxxxx"), rig.login(sub="b", device="device-bxxxxxxxxxxxxxxx")
    rig.c.post("/runs", json=DRUG, headers=a)
    time.sleep(0.15)
    rid = rig.c.post("/runs", json=DRUG, headers=b).json()["id"]
    res = rig.c.delete(f"/runs/{rid}", headers=b)
    assert res.status_code == 200 and res.json()["status"] == "cancelled" and res.json()["runs_left"] == 5
    # a run that has started cannot be cancelled
    first = rig.app.state.ctx["sched"].active[next(iter(rig.app.state.ctx["sched"].active))]
    assert rig.c.delete(f"/runs/{first}", headers=a).status_code == 409


def test_nobody_can_read_someone_elses_run(rig):
    a, b = rig.login(sub="a", device="device-axxxxxxxxxxxxxxx"), rig.login(sub="b", device="device-bxxxxxxxxxxxxxxx")
    rid = rig.c.post("/runs", json=DRUG, headers=a).json()["id"]
    assert rig.c.get(f"/runs/{rid}", headers=b).status_code == 404
    assert rig.c.delete(f"/runs/{rid}", headers=b).status_code == 404
    assert rig.c.get("/runs/nonsense", headers=a).status_code == 404
    rig.wait(rid, a)


def test_a_waiting_run_that_waits_too_long_is_dropped_and_given_back(tmp_path):
    with Rig(tmp_path, queue_timeout=0.2) as r:
        r.backends[0].delay = 0.8
        a, b = r.login(sub="a", device="device-axxxxxxxxxxxxxxx"), r.login(sub="b", device="device-bxxxxxxxxxxxxxxx")
        r.c.post("/runs", json=DRUG, headers=a)
        time.sleep(0.1)
        rid = r.c.post("/runs", json=DRUG, headers=b).json()["id"]
        time.sleep(0.4)
        r.app.state.ctx["sched"].sweep()
        out = r.c.get(f"/runs/{rid}", headers=b).json()
        assert out["status"] == "error" and "too long" in out["error"] and out["runs_left"] == 5


# ---------------------------------------------------------------- what we keep

def test_the_usage_file_holds_no_names_emails_or_addresses(rig):
    h = rig.login(sub="9988776655")
    rig.wait(rig.c.post("/runs", json=DRUG, headers=h).json()["id"], h)
    rig.c.__exit__(None, None, None)
    blob = b"".join(open(os.path.join(rig.tmp, f), "rb").read() for f in os.listdir(rig.tmp) if f.startswith("usage.db"))
    for secret in (b"9988776655", b"person@example.com", b"A Person", b"testclient", DEV.encode()):
        assert secret not in blob
    rig.c.__enter__()


def test_the_anonymous_log_has_the_run_and_nothing_about_the_person(rig):
    h = rig.login(sub="9988776655")
    rig.wait(rig.c.post("/runs", json=DRUG, headers=h).json()["id"], h)
    files = os.listdir(os.path.join(rig.tmp, "learnings"))
    assert len(files) == 1 and files[0].endswith(".jsonl")
    path = os.path.join(rig.tmp, "learnings", files[0])
    text = open(path).read()
    row = json.loads(text.splitlines()[0])
    assert row["dataset"] == "tahoe" and row["perturbation"]["name"] == "Panobinostat" and row["up"] == ["MYC"]
    assert set(row) == {"day", "dataset", "cell_idx", "perturbation", "sampling", "model", "text", "up", "down", "truncated", "seconds"}
    for secret in ("9988776655", "person@example.com", "A Person", "testclient", DEV, h["Authorization"].split()[1]):
        assert secret not in text
    assert "SECRET PROMPT" not in text
    assert oct(os.stat(path).st_mode & 0o777) == "0o600"
    assert len(row["day"]) == 10          # a day, not a time


def test_the_log_can_be_switched_off(tmp_path):
    with Rig(tmp_path, learn=False) as r:
        h = r.login()
        r.wait(r.c.post("/runs", json=DRUG, headers=h).json()["id"], h)
        assert not os.path.exists(os.path.join(tmp_path, "learnings"))


def test_failed_runs_are_not_logged(rig):
    rig.backends[0].status = 422
    h = rig.login()
    rig.wait(rig.c.post("/runs", json=DRUG, headers=h).json()["id"], h)
    assert not os.path.exists(os.path.join(rig.tmp, "learnings"))


# ---------------------------------------------------------------- helper routes, edge

def test_helper_routes_need_a_session_and_pass_through(rig):
    assert rig.c.get("/datasets").status_code == 401
    h = rig.login()
    assert rig.c.get("/datasets", headers=h).json()["datasets"][0]["name"] == "tahoe"
    assert rig.c.get("/gene/myc", headers=h).json()["symbol"] == "MYC"
    assert rig.c.get("/genes?q=M", headers=h).json()["genes"] == ["MYC"]
    assert rig.c.get("/sources", headers=h).json()["model"]["ok"] is True
    assert rig.c.get("/gene/NOPE", headers=h).status_code == 404


def test_helper_routes_check_their_input(rig):
    h = rig.login()
    assert rig.c.get("/gene/..%2F..%2Fhealth", headers=h).status_code in (404, 422)
    assert rig.c.get("/gene/" + "A" * 40, headers=h).status_code == 422
    assert rig.c.get("/genes?q=" + "A" * 40, headers=h).status_code == 422
    assert rig.c.get("/genes?q=a;b", headers=h).status_code == 422


def test_datasets_are_cached_so_the_backends_are_not_asked_every_time(rig):
    h = rig.login()
    for _ in range(5):
        rig.c.get("/datasets", headers=h)
    assert rig.backends[0].calls.count("datasets") == 1


def test_status_is_public_and_shows_the_line(rig):
    s = rig.c.get("/status").json()
    assert s["online"] == 1 and s["total"] == 1 and s["queued"] == 0 and s["notice"]


def test_only_listed_sites_may_call_from_a_browser(rig):
    ok = rig.c.get("/config", headers={"Origin": ORIGIN})
    assert ok.headers["access-control-allow-origin"] == ORIGIN
    assert "access-control-allow-origin" not in rig.c.get("/config", headers={"Origin": "https://evil.example"}).headers
    pre = rig.c.options("/runs", headers={"Origin": ORIGIN, "Access-Control-Request-Method": "POST"})
    assert pre.status_code == 204 and "x-device-id" in pre.headers["access-control-allow-headers"]
    bad = rig.c.options("/runs", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"})
    assert "access-control-allow-origin" not in bad.headers


def test_every_answer_carries_safe_headers_and_the_docs_are_off(rig):
    r = rig.c.get("/config")
    assert r.headers["cache-control"] == "no-store" and r.headers["x-content-type-options"] == "nosniff" and r.headers["referrer-policy"] == "no-referrer"
    for p in ("/docs", "/redoc", "/openapi.json"):
        assert rig.c.get(p).status_code == 404


def test_the_visitors_network_address_comes_from_the_trusted_header_only(tmp_path):
    with Rig(tmp_path, ip_runs_per_day=1, ip_header="cf-connecting-ip") as r:
        h1 = r.login(sub="a", device="device-axxxxxxxxxxxxxxx")
        r.wait(r.c.post("/runs", json=DRUG, headers={**h1, "cf-connecting-ip": "5.5.5.5"}).json()["id"], h1)
        h2 = r.login(sub="b", device="device-bxxxxxxxxxxxxxxx")
        assert r.c.post("/runs", json=DRUG, headers={**h2, "cf-connecting-ip": "5.5.5.5"}).status_code == 429
        assert r.c.post("/runs", json=DRUG, headers={**h2, "cf-connecting-ip": "6.6.6.6"}).status_code == 202


def test_a_forged_forwarding_header_is_ignored_when_none_is_trusted(tmp_path):
    with Rig(tmp_path, ip_runs_per_day=1) as r:
        h1 = r.login(sub="a", device="device-axxxxxxxxxxxxxxx")
        r.wait(r.c.post("/runs", json=DRUG, headers={**h1, "x-forwarded-for": "1.1.1.1"}).json()["id"], h1)
        h2 = r.login(sub="b", device="device-bxxxxxxxxxxxxxxx")
        assert r.c.post("/runs", json=DRUG, headers={**h2, "x-forwarded-for": "2.2.2.2"}).status_code == 429


def test_settings_from_the_environment(monkeypatch):
    monkeypatch.setenv("GATEWAY_BACKENDS", "http://a:1/, http://b:2")
    monkeypatch.setenv("GATEWAY_FREE_RUNS", "7")
    monkeypatch.setenv("GATEWAY_SECRET", "short")
    monkeypatch.setenv("GATEWAY_ORIGINS", "https://x.example/")
    s = Settings.from_env()
    assert s.backends == ["http://a:1", "http://b:2"] and s.free_runs == 7 and s.allowed_origins == ["https://x.example"]
    assert len(s.secret) >= 32 and s.secret != "short"    # a weak secret is replaced, never used


def test_gene_path_cannot_climb_out_of_the_gene_route(client_factory=None):
    """A symbol of dots must never be forwarded: '..' would turn /gene/.. into the Backend's root."""
    from app import SYMBOL
    for bad in ("..", ".", ".hidden", "-x", "a/b", "a b", "x" * 31):
        assert not SYMBOL.match(bad), bad
    for good in ("MYC", "HLA-A", "MT-CO1", "C1orf112", "RP11-34P13.7"):
        assert SYMBOL.match(good), good


def test_each_gene_name_in_a_request_is_short():
    from app import RunRequest
    import pytest
    from pydantic import ValidationError
    with pytest.raises(ValidationError):
        RunRequest(dataset="k562", perturbation={"kind": "gene", "genes": ["A" * 500]})
    assert RunRequest(dataset="k562", perturbation={"kind": "gene", "genes": ["MYC"]}).perturbation.genes == ["MYC"]


def test_ipv6_addresses_in_one_network_share_one_limit():
    from app import network_of
    assert network_of("2001:db8:aaaa:1::1") == network_of("2001:db8:aaaa:1:ffff:ffff:ffff:ffff")
    assert network_of("2001:db8:aaaa:1::1") != network_of("2001:db8:aaaa:2::1")
    assert network_of("::ffff:203.0.113.7") == "203.0.113.7"      # an IPv4 address in IPv6 clothing
    assert network_of("203.0.113.7") == "203.0.113.7"
    assert network_of("unknown") == "unknown"


def test_a_visitor_cannot_dodge_the_network_limit_by_rotating_ipv6_addresses(tmp_path):
    with Rig(tmp_path, ip_runs_per_day=1, ip_header="cf-connecting-ip") as r:
        h1, h2 = r.login(sub="a", device="device-axxxxxxxxxxxxxxx"), r.login(sub="b", device="device-bxxxxxxxxxxxxxxx")
        assert r.c.post("/runs", json=DRUG, headers={**h1, "cf-connecting-ip": "2001:db8:1:1::1"}).status_code == 202
        assert r.c.post("/runs", json=DRUG, headers={**h2, "cf-connecting-ip": "2001:db8:1:1::2"}).status_code == 429

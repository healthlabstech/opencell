"""Protection for a server other people can reach: key, CORS list, rate limit, queue cap, opt-in sharing."""
import json
import os

import pytest

import guard

torch = pytest.importorskip("torch")
from fastapi.testclient import TestClient  # noqa: E402

import server  # noqa: E402
from tests.test_api import DRUG, client, post  # noqa: E402,F401  (the stand-in model fixture)


# ---------------------------------------------------------------- pure logic

def test_no_key_means_everything_is_allowed():
    assert guard.key_ok(None, "")
    assert guard.key_ok("Bearer whatever", "")


@pytest.mark.parametrize("header", [None, "", "Bearer", "Bearer wrong", "Basic abc", "abc", "bearer  "])
def test_wrong_or_missing_key_is_refused(header):
    assert not guard.key_ok(header, "s3cret")


def test_right_key_passes_in_any_case_of_the_word_bearer():
    assert guard.key_ok("Bearer s3cret", "s3cret")
    assert guard.key_ok("bearer s3cret", "s3cret")
    assert guard.key_ok("Bearer   s3cret ", "s3cret")


def test_cors_list(monkeypatch):
    monkeypatch.delenv("CELLGEMMA_CORS", raising=False)
    assert guard.cors_origins() == ["*"]
    monkeypatch.setenv("CELLGEMMA_CORS", "*")
    assert guard.cors_origins() == ["*"]
    monkeypatch.setenv("CELLGEMMA_CORS", " https://a.com/ , https://b.com ,, ")
    assert guard.cors_origins() == ["https://a.com", "https://b.com"]


@pytest.mark.parametrize("raw,want", [("", 0), ("abc", 0), ("-3", 0), ("5", 5), (" 7 ", 7)])
def test_numbers_from_the_environment_never_break_startup(monkeypatch, raw, want):
    monkeypatch.setenv("CELLGEMMA_RATE_PER_MIN", raw)
    assert guard.rate_per_min() == want


def test_visitor_address_ignores_forwarded_header_unless_trusted():
    h = {"x-forwarded-for": "9.9.9.9, 10.0.0.1"}
    assert guard.client_ip(h, "1.2.3.4", trust_proxy=False) == "1.2.3.4"
    assert guard.client_ip(h, "1.2.3.4", trust_proxy=True) == "9.9.9.9"
    assert guard.client_ip({}, "1.2.3.4", trust_proxy=True) == "1.2.3.4"
    assert guard.client_ip({}, None, trust_proxy=False) == "unknown"


def test_rate_limiter_window():
    t = [0.0]
    rl = guard.RateLimiter(clock=lambda: t[0])
    assert all(rl.allow("a", 3)[0] for _ in range(3))
    ok, wait = rl.allow("a", 3)
    assert not ok and 1 <= wait <= 61
    assert rl.allow("b", 3)[0]          # someone else is not affected
    t[0] = 61
    assert rl.allow("a", 3)[0]          # the window moved on


def test_rate_limit_zero_means_off():
    rl = guard.RateLimiter()
    assert all(rl.allow("a", 0)[0] for _ in range(100))


def test_rate_limiter_forgets_idle_visitors():
    t = [0.0]
    rl = guard.RateLimiter(clock=lambda: t[0], max_visitors=10)
    for i in range(20):
        rl.allow(f"v{i}", 5)
    t[0] = 120
    rl.allow("late", 5)
    assert len(rl.hits) < 10


def test_queue_gate():
    g = guard.QueueGate()
    assert g.enter(2) and g.enter(2)
    assert not g.enter(2)
    g.leave()
    assert g.enter(2)
    assert g.enter(0) and g.enter(0)     # 0 means no cap
    for _ in range(10):
        g.leave()
    assert g.n == 0                       # never negative


def test_clean_share_drops_everything_unexpected():
    raw = {"run": {"dataset": "tahoe", "perturbation": {"kind": "drug", "name": "X", "secret": "no"}, "up": [{"gene": "MYC", "lfc": 1}, "TP53"],
                   "down": ["ACTB"], "text": "+MYC", "model": "m", "ip": "1.2.3.4", "cookies": "c"}, "note": "n" * 900, "email": "a@b.c"}
    c = guard.clean_share(raw)
    assert set(c) == {"dataset", "perturbation", "up", "down", "text", "note", "model"}
    assert c["perturbation"] == {"kind": "drug", "name": "X"}
    assert c["up"] == ["MYC", "TP53"]
    assert len(c["note"]) == guard.SHARE_NOTE_MAX


def test_save_share_writes_one_line_with_no_address(tmp_path):
    rec = guard.save_share(str(tmp_path), {"run": {"dataset": "tahoe", "up": ["MYC"]}, "note": "hi"}, now=0)
    lines = (tmp_path / "shares.jsonl").read_text().splitlines()
    assert len(lines) == 1
    saved = json.loads(lines[0])
    assert saved["received"] == "1970-01-01T00:00:00Z" and saved == rec
    assert "ip" not in saved and "headers" not in saved
    guard.save_share(str(tmp_path), {"run": {}, "note": ""})
    assert len((tmp_path / "shares.jsonl").read_text().splitlines()) == 2


def test_save_share_makes_the_folder(tmp_path):
    d = tmp_path / "a" / "b"
    guard.save_share(str(d), {"run": {}})
    assert os.path.exists(d / "shares.jsonl")


# ---------------------------------------------------------------- through the API

@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    for k in ("CELLGEMMA_API_KEY", "CELLGEMMA_CORS", "CELLGEMMA_RATE_PER_MIN", "CELLGEMMA_MAX_QUEUE", "CELLGEMMA_SHARE_DIR", "CELLGEMMA_TRUST_PROXY"):
        monkeypatch.delenv(k, raising=False)
    server.LIMITER.hits.clear()
    server.GATE.n = 0


def test_nothing_changes_when_nothing_is_set(client):
    c, *_ = client
    assert post(c).status_code == 200
    h = c.get("/health").json()
    assert h["auth_required"] is False and h["share"] is False and h["server"] == "cellgemma-api"


def test_health_stays_open_and_says_a_key_is_needed(client, monkeypatch):
    c, *_ = client
    monkeypatch.setenv("CELLGEMMA_API_KEY", "k1")
    h = c.get("/health")
    assert h.status_code == 200 and h.json()["auth_required"] is True
    assert "k1" not in h.text


@pytest.mark.parametrize("path", ["/datasets", "/genes", "/sources", "/gene/MYC"])
def test_every_other_route_needs_the_key(client, monkeypatch, path):
    c, *_ = client
    monkeypatch.setenv("CELLGEMMA_API_KEY", "k1")
    r = c.get(path)
    assert r.status_code == 401 and r.headers["www-authenticate"] == "Bearer"
    assert "access key" in r.json()["detail"]


def test_predict_and_share_need_the_key_and_work_with_it(client, monkeypatch, tmp_path):
    c, *_ = client
    monkeypatch.setenv("CELLGEMMA_API_KEY", "k1")
    monkeypatch.setenv("CELLGEMMA_SHARE_DIR", str(tmp_path))
    assert post(c).status_code == 401
    assert c.post("/share", json={"consent": True, "run": {}}).status_code == 401
    good = {"Authorization": "Bearer k1"}
    assert c.post("/predict", json={"dataset": "tahoe", "perturbation": DRUG}, headers=good).status_code == 200
    assert c.post("/share", json={"consent": True, "run": {}}, headers=good).status_code == 200
    assert c.post("/predict", json={"dataset": "tahoe", "perturbation": DRUG}, headers={"Authorization": "Bearer nope"}).status_code == 401


def test_the_refusal_still_carries_cors_so_the_browser_can_read_it(client, monkeypatch):
    c, *_ = client
    monkeypatch.setenv("CELLGEMMA_API_KEY", "k1")
    r = c.get("/datasets", headers={"Origin": "https://app.example"})
    assert r.status_code == 401 and r.headers["access-control-allow-origin"] == "*"


def test_cors_default_allows_any_site_and_answers_the_preflight(client):
    c, *_ = client
    r = c.options("/predict", headers={"Origin": "https://x.example", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type"})
    assert r.status_code == 204
    assert r.headers["access-control-allow-origin"] == "*"
    assert "authorization" in r.headers["access-control-allow-headers"].lower()


def test_cors_list_allows_only_the_listed_sites(client, monkeypatch):
    c, *_ = client
    monkeypatch.setenv("CELLGEMMA_CORS", "https://ok.example")
    ok = c.get("/health", headers={"Origin": "https://ok.example"})
    assert ok.headers["access-control-allow-origin"] == "https://ok.example" and ok.headers["vary"] == "Origin"
    bad = c.get("/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in bad.headers
    pre = c.options("/predict", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"})
    assert pre.status_code == 204 and "access-control-allow-origin" not in pre.headers
    assert "access-control-allow-origin" not in c.get("/health").headers   # no Origin header at all


def test_rate_limit_returns_429_with_retry_after(client, monkeypatch):
    c, *_ = client
    monkeypatch.setenv("CELLGEMMA_RATE_PER_MIN", "2")
    assert post(c).status_code == 200 and post(c).status_code == 200
    r = post(c)
    assert r.status_code == 429 and int(r.headers["retry-after"]) >= 1
    assert "Try again in" in r.json()["detail"]
    assert c.get("/health").status_code == 200       # other routes are not limited


def test_rate_limit_is_per_visitor_when_behind_a_trusted_proxy(client, monkeypatch):
    c, *_ = client
    monkeypatch.setenv("CELLGEMMA_RATE_PER_MIN", "1")
    monkeypatch.setenv("CELLGEMMA_TRUST_PROXY", "1")
    body = {"dataset": "tahoe", "perturbation": DRUG}
    assert c.post("/predict", json=body, headers={"X-Forwarded-For": "5.5.5.5"}).status_code == 200
    assert c.post("/predict", json=body, headers={"X-Forwarded-For": "5.5.5.5"}).status_code == 429
    assert c.post("/predict", json=body, headers={"X-Forwarded-For": "6.6.6.6"}).status_code == 200


def test_a_forged_forwarded_header_does_not_dodge_the_limit_by_default(client, monkeypatch):
    c, *_ = client
    monkeypatch.setenv("CELLGEMMA_RATE_PER_MIN", "1")
    body = {"dataset": "tahoe", "perturbation": DRUG}
    assert c.post("/predict", json=body, headers={"X-Forwarded-For": "1.1.1.1"}).status_code == 200
    assert c.post("/predict", json=body, headers={"X-Forwarded-For": "2.2.2.2"}).status_code == 429


def test_queue_cap_says_busy_and_frees_the_slot_afterwards(client, monkeypatch):
    c, *_ = client
    monkeypatch.setenv("CELLGEMMA_MAX_QUEUE", "1")
    server.GATE.n = 1                                   # someone else is mid-run
    r = post(c)
    assert r.status_code == 429 and "busy" in r.json()["detail"] and r.headers["retry-after"] == "30"
    server.GATE.n = 0
    assert post(c).status_code == 200
    assert server.GATE.n == 0                           # the slot was given back


def test_queue_slot_is_given_back_when_generation_fails(client, monkeypatch):
    c, _, model = client
    monkeypatch.setenv("CELLGEMMA_MAX_QUEUE", "1")
    model.boom = True
    assert post(c).status_code == 500
    assert server.GATE.n == 0
    model.boom = False
    assert post(c).status_code == 200


def test_a_bad_request_does_not_use_a_queue_slot(client, monkeypatch):
    c, *_ = client
    monkeypatch.setenv("CELLGEMMA_MAX_QUEUE", "1")
    assert post(c, dataset="nope").status_code == 404
    assert server.GATE.n == 0


# ---------------------------------------------------------------- sharing

RUN = {"dataset": "tahoe", "perturbation": {"kind": "drug", "name": "Panobinostat"}, "up": ["MYC"], "down": ["ACTB"], "text": "+MYC -ACTB", "model": "google/cellgemma-e4b"}


def test_sharing_is_off_by_default(client):
    c, *_ = client
    r = c.post("/share", json={"consent": True, "run": RUN})
    assert r.status_code == 404 and "does not collect" in r.json()["detail"]


def test_sharing_needs_a_clear_yes(client, monkeypatch, tmp_path):
    c, *_ = client
    monkeypatch.setenv("CELLGEMMA_SHARE_DIR", str(tmp_path))
    for body in ({"run": RUN}, {"consent": False, "run": RUN}):
        r = c.post("/share", json=body)
        assert r.status_code == 403 and "Nothing was saved" in r.json()["detail"]
    assert not (tmp_path / "shares.jsonl").exists()


def test_a_shared_run_is_saved_without_who_sent_it(client, monkeypatch, tmp_path):
    c, *_ = client
    monkeypatch.setenv("CELLGEMMA_SHARE_DIR", str(tmp_path))
    r = c.post("/share", json={"consent": True, "run": {**RUN, "ip": "9.9.9.9"}, "note": "looks odd"}, headers={"X-Forwarded-For": "9.9.9.9", "Cookie": "a=b"})
    assert r.status_code == 200 and r.json()["saved"] is True
    text = (tmp_path / "shares.jsonl").read_text()
    saved = json.loads(text)
    assert saved["up"] == ["MYC"] and saved["note"] == "looks odd"
    assert "9.9.9.9" not in text and "a=b" not in text and "testclient" not in text


def test_share_note_too_long_is_refused(client, monkeypatch, tmp_path):
    c, *_ = client
    monkeypatch.setenv("CELLGEMMA_SHARE_DIR", str(tmp_path))
    assert c.post("/share", json={"consent": True, "run": RUN, "note": "x" * 600}).status_code == 422


def test_sharing_is_rate_limited_separately_from_predict(client, monkeypatch, tmp_path):
    c, *_ = client
    monkeypatch.setenv("CELLGEMMA_SHARE_DIR", str(tmp_path))
    monkeypatch.setenv("CELLGEMMA_RATE_PER_MIN", "1")
    assert post(c).status_code == 200
    assert c.post("/share", json={"consent": True, "run": RUN}).status_code == 200
    assert c.post("/share", json={"consent": True, "run": RUN}).status_code == 429


def test_unwritable_share_folder_gives_a_clear_error(client, monkeypatch, tmp_path):
    c, *_ = client
    f = tmp_path / "file"
    f.write_text("x")
    monkeypatch.setenv("CELLGEMMA_SHARE_DIR", str(f / "sub"))   # a file where a folder should be
    r = c.post("/share", json={"consent": True, "run": RUN})
    assert r.status_code == 503

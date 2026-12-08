"""Sharing and key routes need no model, so these run anywhere the server's web libraries are installed."""
import json

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")
from fastapi.testclient import TestClient  # noqa: E402

import server  # noqa: E402


@pytest.fixture
def c(monkeypatch, tmp_path):
    for k in ("CELLGEMMA_API_KEY", "CELLGEMMA_CORS", "CELLGEMMA_RATE_PER_MIN", "CELLGEMMA_MAX_QUEUE", "CELLGEMMA_TRUST_PROXY"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("CELLGEMMA_SHARE_DIR", str(tmp_path))
    server.LIMITER.hits.clear()
    return TestClient(server.app)


def test_a_huge_share_is_refused_before_it_is_saved(c, tmp_path):
    big = {"consent": True, "run": {"text": "x" * 250_000}}
    r = c.post("/share", json=big)
    assert r.status_code == 413
    assert not (tmp_path / "shares.jsonl").exists()


def test_a_normal_share_still_works(c, tmp_path):
    r = c.post("/share", json={"consent": True, "run": {"dataset": "tahoe", "up": ["MYC"]}, "note": "hi"})
    assert r.status_code == 200
    assert json.loads((tmp_path / "shares.jsonl").read_text())["up"] == ["MYC"]


def test_health_runs_without_a_model_and_names_the_server(c):
    h = c.get("/health").json()
    assert h["server"] == "cellgemma-api" and h["ok"] is False and h["share"] is True

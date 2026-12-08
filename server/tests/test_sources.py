import time

import pytest

import sources


def test_parse_model():
    d = {"id": "google/cellgemma-e4b", "downloads": 10, "likes": 2, "lastModified": "2026-12-01", "createdAt": "x",
         "cardData": {"license": "apache-2.0"}, "siblings": [1, 2, 3]}
    assert sources.parse_model(d) == {"id": "google/cellgemma-e4b", "downloads": 10, "likes": 2, "last_modified": "2026-12-01",
                                      "created_at": "x", "license": "apache-2.0", "files": 3}


def test_parse_model_tolerates_missing_fields():
    out = sources.parse_model({})
    assert out["downloads"] is None and out["files"] == 0 and out["license"] is None


def test_parse_tahoe_picks_expression_config():
    d = {"size": {"dataset": {"dataset": "t/T", "num_rows": 99, "num_bytes_original_files": 5},
                  "configs": [{"config": "drug_metadata", "num_rows": 7}, {"config": "expression_data", "num_rows": 95624334}]}}
    out = sources.parse_tahoe(d)
    assert out["cells"] == 95624334 and out["rows_total"] == 99 and out["bytes"] == 5


def test_parse_tahoe_empty():
    assert sources.parse_tahoe({})["cells"] is None


def test_parse_cellxgene_counts_human_only():
    idx = [
        {"organism": [{"label": "Homo sapiens"}], "cell_count": 100, "primary_cell_count": 60},
        {"organism": [{"label": "Mus musculus"}], "cell_count": 50, "primary_cell_count": 50},
        {"organism": [{"label": "Homo sapiens"}], "cell_count": None, "primary_cell_count": None},
    ]
    out = sources.parse_cellxgene(idx)
    assert out == {"datasets": 3, "human_datasets": 2, "cells": 150, "human_cells": 100, "human_primary_cells": 60}


def test_parse_cellxgene_empty():
    assert sources.parse_cellxgene([])["datasets"] == 0


@pytest.fixture(autouse=True)
def clean_cache():
    sources._cache.clear()
    yield
    sources._cache.clear()


def test_get_caches_within_ttl(monkeypatch):
    calls = []
    monkeypatch.setattr(sources, "fetch_json", lambda url, timeout=40: calls.append(url) or {"id": "m", "downloads": 1})
    a = sources._get("model", sources.parse_model, now=1000)
    b = sources._get("model", sources.parse_model, now=1000 + sources.TTL - 1)
    assert len(calls) == 1 and a["cached"] is False and b["cached"] is True and b["downloads"] == 1


def test_get_refetches_after_ttl(monkeypatch):
    calls = []
    monkeypatch.setattr(sources, "fetch_json", lambda url, timeout=40: calls.append(url) or {"downloads": len(calls)})
    sources._get("model", sources.parse_model, now=0)
    out = sources._get("model", sources.parse_model, now=sources.TTL + 1)
    assert len(calls) == 2 and out["downloads"] == 2


def test_get_reports_failure_without_raising(monkeypatch):
    def boom(url, timeout=40):
        raise OSError("down")
    monkeypatch.setattr(sources, "fetch_json", boom)
    out = sources._get("model", sources.parse_model)
    assert out["ok"] is False and "OSError" in out["error"]


def test_get_serves_stale_when_source_goes_down(monkeypatch):
    monkeypatch.setattr(sources, "fetch_json", lambda url, timeout=40: {"downloads": 5})
    sources._get("model", sources.parse_model, now=0)
    def boom(url, timeout=40):
        raise OSError("down")
    monkeypatch.setattr(sources, "fetch_json", boom)
    out = sources._get("model", sources.parse_model, now=sources.TTL + 10)
    assert out["downloads"] == 5 and out["stale"] is True


def test_all_sources_shape(monkeypatch):
    monkeypatch.setattr(sources, "fetch_json", lambda url, timeout=40: [] if "datasets/index" in url else {})
    out = sources.all_sources()
    assert set(out) == {"fetched_at", "model", "tahoe", "cellxgene"} and out["fetched_at"].endswith("Z")


@pytest.mark.network
def test_real_sources_respond():
    out = sources.all_sources()
    assert out["model"]["ok"] and out["model"]["downloads"] > 0
    assert out["tahoe"]["ok"] and out["tahoe"]["cells"] > 90_000_000
    assert out["cellxgene"]["ok"] and out["cellxgene"]["human_cells"] > 100_000_000


# ---------------------------------------------------------------- gene card
MYG = {"hits": [{"symbol": "MYC", "name": "MYC proto-oncogene, bHLH transcription factor", "entrezgene": "4609",
                 "ensembl": {"gene": "ENSG00000136997"}, "map_location": "8q24.21", "type_of_gene": "protein-coding",
                 "summary": "This gene is a proto-oncogene. It plays a role in cell cycle progression. Amplification is frequently seen in cancers. [provided by RefSeq, Jul 2008]"}]}


def test_parse_gene_reads_the_card_fields():
    c = sources.parse_gene(MYG, "myc")
    assert c["symbol"] == "MYC" and c["location"] == "8q24.21" and c["entrez"] == "4609" and c["ensembl"] == "ENSG00000136997"
    assert c["source_url"].endswith("/gene/4609")


def test_parse_gene_drops_the_trailing_source_tag():
    assert "[provided by" not in sources.parse_gene(MYG, "MYC")["summary"]


def test_parse_gene_refuses_an_alias_match():
    # asking for a symbol that is only an alias of another gene must not return the other gene
    assert sources.parse_gene({"hits": [{"symbol": "TP53", "name": "x"}]}, "P53") is None


def test_parse_gene_handles_no_hits_and_junk():
    assert sources.parse_gene({"hits": []}, "ZZZ") is None
    assert sources.parse_gene({}, "ZZZ") is None
    assert sources.parse_gene(None, "ZZZ") is None


def test_parse_gene_handles_a_list_of_ensembl_ids():
    p = {"hits": [{"symbol": "GENEX", "entrezgene": 1, "ensembl": [{"gene": "ENSG1"}, {"gene": "ENSG2"}]}]}
    assert sources.parse_gene(p, "GENEX")["ensembl"] == "ENSG1"


def test_trim_summary_stops_at_a_sentence():
    long = "First sentence here. " * 40
    out = sources.trim_summary(long, 100)
    assert len(out) <= 100 and out.endswith(".")


def test_trim_summary_short_text_untouched():
    assert sources.trim_summary("Short one.") == "Short one."


def test_gene_card_caches_and_survives_an_outage():
    sources._gene_cache.clear()
    calls = []
    def ok(url):
        calls.append(url); return MYG
    a = sources.gene_card("MYC", fetch=ok, now=1000)
    b = sources.gene_card("MYC", fetch=ok, now=1100)
    assert a == b and len(calls) == 1                     # second call came from the cache
    def down(url): raise OSError("offline")
    assert sources.gene_card("MYC", fetch=down, now=1000 + sources.TTL + 5)["symbol"] == "MYC"   # stale beats failing


def test_gene_card_raises_when_nothing_cached_and_source_down():
    sources._gene_cache.clear()
    def down(url): raise OSError("offline")
    with pytest.raises(OSError):
        sources.gene_card("MYC", fetch=down)


def test_gene_card_remembers_unknown_symbols():
    sources._gene_cache.clear()
    n = []
    def none(url):
        n.append(1); return {"hits": []}
    assert sources.gene_card("NOPE1", fetch=none) is None and sources.gene_card("NOPE1", fetch=none) is None and len(n) == 1

"""Live numbers from the public sources behind CellGemma, fetched server-side and cached.

Three sources, all public and read-only:
  - Hugging Face model API    (downloads, likes, last change of google/cellgemma-e4b)
  - Hugging Face datasets API (size of the Tahoe-100M screen, one of the fine-tuning sets)
  - CZ CELLxGENE Discover     (the pre-training corpus: datasets and cells)
Plus one lookup per gene, for the gene card: MyGene.info, which gathers the official name and the NCBI Gene description.
Each parser is a pure function so it can be tested against saved payloads.
"""
from __future__ import annotations

import json
import time
import urllib.request

TTL = 3600
_cache: dict = {}
UA = "opencell/0.1 (research demo)"

URLS = {
    "model": "https://huggingface.co/api/models/google/cellgemma-e4b",
    "tahoe": "https://datasets-server.huggingface.co/size?dataset=tahoebio/Tahoe-100M",
    "cellxgene": "https://api.cellxgene.cziscience.com/dp/v1/datasets/index",
}


def fetch_json(url: str, timeout: float = 40.0):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


def parse_model(d: dict) -> dict:
    return {
        "id": d.get("id"), "downloads": d.get("downloads"), "likes": d.get("likes"),
        "last_modified": d.get("lastModified"), "created_at": d.get("createdAt"),
        "license": (d.get("cardData") or {}).get("license"), "files": len(d.get("siblings") or []),
    }


def parse_tahoe(d: dict) -> dict:
    size = (d.get("size") or {}).get("dataset") or {}
    cfgs = {c.get("config"): c for c in (d.get("size") or {}).get("configs", [])}
    expr = cfgs.get("expression_data") or {}
    return {
        "dataset": size.get("dataset"), "rows_total": size.get("num_rows"),
        "cells": expr.get("num_rows"), "bytes": size.get("num_bytes_original_files"),
    }


def parse_cellxgene(index: list) -> dict:
    human = [e for e in index if any(o.get("label") == "Homo sapiens" for o in (e.get("organism") or []))]
    cells = lambda xs: int(sum((e.get("cell_count") or 0) for e in xs))
    primary = lambda xs: int(sum((e.get("primary_cell_count") or 0) for e in xs))
    return {
        "datasets": len(index), "human_datasets": len(human),
        "cells": cells(index), "human_cells": cells(human), "human_primary_cells": primary(human),
    }


def _get(key: str, parse, now=None):
    now = time.time() if now is None else now
    hit = _cache.get(key)
    if hit and now - hit["t"] < TTL:
        return {**hit["v"], "cached": True}
    try:
        v = parse(fetch_json(URLS[key]))
        v["ok"] = True
    except Exception as e:  # a source being down must not break the page
        v = {"ok": False, "error": f"{type(e).__name__}: {e}"}
        if hit:
            return {**hit["v"], "cached": True, "stale": True}
    _cache[key] = {"t": now, "v": v}
    return {**v, "cached": False}


def all_sources() -> dict:
    return {
        "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "model": _get("model", parse_model),
        "tahoe": _get("tahoe", parse_tahoe),
        "cellxgene": _get("cellxgene", parse_cellxgene),
    }


# ---------------------------------------------------------------- gene card
GENE_URL = "https://mygene.info/v3/query?q=symbol:{sym}&species=human&size=1&fields=symbol,name,summary,type_of_gene,map_location,entrezgene,ensembl.gene"
_gene_cache: dict = {}


def trim_summary(text: str, limit: int = 420) -> str:
    """The official description, minus the trailing source tag, cut at a sentence end so it never stops mid-thought."""
    t = (text or "").strip()
    t = t.split("[provided by")[0].strip()
    if len(t) <= limit:
        return t
    cut = t[:limit]
    end = max(cut.rfind(". "), cut.rfind(".\n"))
    return (cut[: end + 1] if end > 80 else cut.rsplit(" ", 1)[0] + "…").strip()


def parse_gene(payload: dict, symbol: str):
    """One gene card from a MyGene.info answer, or None when the symbol is not an exact match (aliases do not count)."""
    hits = (payload or {}).get("hits") or []
    if not hits:
        return None
    h = hits[0]
    if str(h.get("symbol", "")).upper() != symbol.upper():
        return None
    ens = h.get("ensembl")
    ens = ens[0] if isinstance(ens, list) and ens else ens
    entrez = h.get("entrezgene")
    return {
        "symbol": h.get("symbol"), "name": h.get("name"), "summary": trim_summary(h.get("summary", "")),
        "type": h.get("type_of_gene"), "location": h.get("map_location"), "entrez": str(entrez) if entrez else None,
        "ensembl": (ens or {}).get("gene") if isinstance(ens, dict) else None,
        "source": "NCBI Gene, through MyGene.info",
        "source_url": f"https://www.ncbi.nlm.nih.gov/gene/{entrez}" if entrez else "https://www.ncbi.nlm.nih.gov/gene/",
    }


def gene_card(symbol: str, fetch=fetch_json, now=None):
    """Returns the card dict, or None if the symbol is unknown. Raises when the source is down and nothing is cached."""
    now = time.time() if now is None else now
    key = symbol.upper()
    hit = _gene_cache.get(key)
    if hit and now - hit["t"] < TTL:
        return hit["v"]
    try:
        v = parse_gene(fetch(GENE_URL.format(sym=key)), key)
    except Exception:
        if hit:  # serve the old card rather than fail
            return hit["v"]
        raise
    if v is not None:
        v["fetched_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now))
    _gene_cache[key] = {"t": now, "v": v}
    return v

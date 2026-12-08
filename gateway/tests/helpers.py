"""Stand-ins: a fake Google (signing keys), and a fake Backend that answers like server.py does."""
import asyncio
import time

import httpx
import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import FastAPI, HTTPException, Request
from jwt.algorithms import RSAAlgorithm

CLIENT_ID = "test-client.apps.googleusercontent.com"
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER = rsa.generate_private_key(public_exponent=65537, key_size=2048)
PEM = KEY.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
OTHER_PEM = OTHER.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
JWK = {**__import__("json").loads(RSAAlgorithm.to_jwk(KEY.public_key())), "kid": "k1", "alg": "RS256", "use": "sig"}


def google_transport():
    def handler(request):
        return httpx.Response(200, json={"keys": [JWK]})
    return httpx.MockTransport(handler)


def id_token(sub="1234567890", aud=CLIENT_ID, iss="https://accounts.google.com", exp_in=3600, email_verified=True, kid="k1", pem=PEM, alg="RS256", extra=None):
    now = int(time.time())
    claims = {"sub": sub, "aud": aud, "iss": iss, "iat": now, "exp": now + exp_in, "email": "person@example.com", "email_verified": email_verified, "name": "A Person"}
    claims.update(extra or {})
    return jwt.encode(claims, pem, algorithm=alg, headers={"kid": kid})


class Backend:
    """Controls for the fake model server."""
    def __init__(self):
        self.reset()

    def reset(self):
        self.delay = 0.0
        self.status = 200
        self.healthy = True
        self.calls = []
        self.seen_auth = []
        self.running = 0
        self.peak = 0


def make_backend(backend: Backend) -> FastAPI:
    api = FastAPI()

    @api.get("/health")
    def health():
        return {"ok": backend.healthy, "loading": not backend.healthy, "model": "google/cellgemma-e4b"}

    @api.post("/predict")
    async def predict(request: Request):
        backend.seen_auth.append(request.headers.get("authorization"))
        body = await request.json()
        backend.calls.append(body)
        backend.running += 1
        backend.peak = max(backend.peak, backend.running)
        try:
            await asyncio.sleep(backend.delay)
        finally:
            backend.running -= 1
        if backend.status != 200:
            raise HTTPException(backend.status, "model said no")
        return {"model": "google/cellgemma-e4b", "dataset": body["dataset"], "text": "+MYC -TP53", "up": ["MYC"], "down": ["TP53"], "n_up": 1, "n_down": 1,
                "top_changes": {"up": [{"gene": "MYC", "lfc": 1.0}], "down": [{"gene": "TP53", "lfc": -0.5}]}, "prompt": "SECRET PROMPT", "truncated": False}

    @api.get("/datasets")
    def datasets(request: Request):
        backend.seen_auth.append(request.headers.get("authorization"))
        backend.calls.append("datasets")
        return {"datasets": [{"name": "tahoe", "kind": "drug", "cells": 100, "available": True}]}

    @api.get("/genes")
    def genes(q: str = "", limit: int = 25):
        return {"total": 1, "genes": ["MYC"]}

    @api.get("/gene/{symbol}")
    def gene(symbol: str):
        if symbol.upper() == "NOPE":
            raise HTTPException(404, "No gene called NOPE was found.")
        return {"symbol": symbol.upper(), "name": "a gene"}

    @api.get("/sources")
    def sources():
        return {"model": {"ok": True}}

    return api

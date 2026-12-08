"""Google sign-in check and our own short sessions. We keep nothing about a person except a scrambled id."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import time
from typing import Optional

import jwt  # PyJWT

GOOGLE_CERTS = "https://www.googleapis.com/oauth2/v3/certs"
GOOGLE_ISSUERS = ("https://accounts.google.com", "accounts.google.com")
DEVICE_RE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")


class AuthError(Exception):
    """The visitor is not signed in, or the proof is not good. The message is safe to show."""


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def scramble(secret: str, kind: str, value: str) -> str:
    """One-way, keyed. The same input gives the same output on this gateway, and nothing can be read back from it."""
    return hmac.new(secret.encode(), f"{kind}:{value}".encode(), hashlib.sha256).hexdigest()[:32]


class Sessions:
    """Signed, expiring tokens: payload.signature. Nothing is stored on the server."""

    def __init__(self, secret: str, hours: int = 12, clock=time.time):
        self.key, self.ttl, self.clock = (secret + ":session").encode(), hours * 3600, clock

    def issue(self, hid: str) -> tuple[str, int]:
        exp = int(self.clock()) + self.ttl
        body = _b64(json.dumps({"h": hid, "exp": exp}, separators=(",", ":")).encode())
        return f"{body}.{_b64(hmac.new(self.key, body.encode(), hashlib.sha256).digest())}", exp

    def check(self, token: Optional[str]) -> str:
        if not token or token.count(".") != 1:
            raise AuthError("Sign in to continue.")
        body, sig = token.split(".")
        want = _b64(hmac.new(self.key, body.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, want):
            raise AuthError("Sign in again.")
        try:
            p = json.loads(_unb64(body))
            hid, exp = p["h"], int(p["exp"])
        except Exception:
            raise AuthError("Sign in again.")
        if exp < self.clock() or not isinstance(hid, str) or len(hid) != 32:
            raise AuthError("Your session ended. Sign in again.")
        return hid


class GoogleVerifier:
    """Checks a Google ID token: signature against Google's published keys, audience, issuer, expiry."""

    def __init__(self, client_id: str, http, certs_url: str = GOOGLE_CERTS, clock=time.time):
        self.client_id, self.http, self.url, self.clock = client_id, http, certs_url, clock
        self.keys: dict = {}
        self.fetched = 0.0

    async def _refresh(self, force: bool = False):
        if not force and self.keys and self.clock() - self.fetched < 3600:
            return
        if self.clock() - self.fetched < 60 and self.keys:     # never hammer Google
            return
        r = await self.http.get(self.url, timeout=10)
        r.raise_for_status()
        self.keys = {k["kid"]: jwt.algorithms.RSAAlgorithm.from_jwk(json.dumps(k)) for k in r.json().get("keys", []) if k.get("kty") == "RSA"}
        self.fetched = self.clock()

    async def verify(self, credential: str) -> str:
        """Returns the Google account's stable id (`sub`). Raises AuthError with a plain message."""
        if not self.client_id:
            raise AuthError("Sign-in is not set up on this server.")
        if not isinstance(credential, str) or not 20 < len(credential) < 4096:
            raise AuthError("That sign-in was not valid.")
        try:
            kid = jwt.get_unverified_header(credential).get("kid")
            await self._refresh()
            if kid not in self.keys:
                await self._refresh(force=True)
            key = self.keys.get(kid)
            if key is None:
                raise AuthError("That sign-in was not valid.")
            claims = jwt.decode(
                credential, key, algorithms=["RS256"], audience=self.client_id, leeway=10,
                options={"require": ["exp", "iat", "iss", "aud", "sub"]},
            )
        except AuthError:
            raise
        except jwt.ExpiredSignatureError:
            raise AuthError("That sign-in expired. Try again.")
        except jwt.PyJWTError:
            raise AuthError("That sign-in was not valid.")
        except Exception:
            raise AuthError("Google could not be reached to check your sign-in. Try again in a moment.")
        if claims.get("iss") not in GOOGLE_ISSUERS:
            raise AuthError("That sign-in was not valid.")
        if claims.get("email_verified") is not True:
            raise AuthError("Use a Google account with a verified email address.")
        return str(claims["sub"])

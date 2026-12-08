# CellGemma gateway

The gateway sits between the website and your GPU machines. It is the only thing the internet talks to.

```
browser  ──https──▶  gateway  ──private network + key──▶  GPU machine 1..N (server/)
```

It does five jobs:

1. **Sign-in.** Checks a Google sign-in token (signature, audience, issuer, expiry, verified email) and issues its own short-lived session token. It keeps no name or email, only a one-way scrambled id.
2. **Limits.** Free runs per account (default 5, for life), per device id (5) and per network address (30 a day). Atomic, so two tabs cannot beat the count. A run that never reached a model is refunded.
3. **Queue.** First in, first out, one run at a time per GPU machine. A machine that fails goes on a 20 second cooldown and the run is retried once elsewhere. People see their place in line.
4. **Proxy.** Passes datasets, gene cards and sources through, cached. The GPU machines never see a visitor's token or address.
5. **Anonymous learnings log.** One line per finished run in `data/learnings/YYYY-MM-DD.jsonl` (owner-only file): date, dataset, cell number, treatment, settings, the model's answer and the time taken. No account, device, address or time of day. Turn it off with `GATEWAY_LEARN=0`.

## Run it

```bash
cd gateway
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
export GATEWAY_GOOGLE_CLIENT_ID=...apps.googleusercontent.com
export GATEWAY_SECRET=$(python -c "import secrets; print(secrets.token_urlsafe(48))")
export GATEWAY_BACKENDS=http://100.64.0.11:8811,http://100.64.0.12:8811
export GATEWAY_BACKEND_KEY=...            # the CELLGEMMA_API_KEY you set on each GPU machine
export GATEWAY_ORIGINS=https://your-site.example
uvicorn app:create_app --factory --host 127.0.0.1 --port 8800 --workers 1
```

Keep `--workers 1`: the queue lives in memory. Put it behind HTTPS (see `deploy/`).

## Settings

| Variable | Default | What |
| --- | --- | --- |
| `GATEWAY_GOOGLE_CLIENT_ID` | none | OAuth web client id. Not a secret. Without it, sign-in is off and the site hides the hosted option. |
| `GATEWAY_SECRET` | random | Signs sessions and scrambles ids. At least 32 characters. **Keep it private and keep it stable**, or sessions end and counts reset on restart. |
| `GATEWAY_BACKENDS` | none | Comma-separated GPU machine addresses. |
| `GATEWAY_BACKEND_KEY` | none | Key the GPU machines require. |
| `GATEWAY_ORIGINS` | none | Exact site origins allowed to call the gateway from a browser. |
| `GATEWAY_FREE_RUNS` | 5 | Free runs per Google account. |
| `GATEWAY_DEVICE_RUNS` | 5 | Per device id (soft: a browser can clear it). |
| `GATEWAY_IP_RUNS_PER_DAY` | 30 | Per network address per day. Raise it if many people share one address (a campus). |
| `GATEWAY_QUEUE_MAX` | 60 | Runs waiting at once. More get "busy". |
| `GATEWAY_SESSION_HOURS` | 12 | Session length. |
| `GATEWAY_IP_HEADER` | none | Where to read the visitor address when behind a proxy: `cf-connecting-ip` (Cloudflare) or `x-forwarded-for` (your own proxy, last entry is used). Leave empty to use the socket address. **Only set it when you are really behind that proxy**, or visitors can fake it. |
| `GATEWAY_DATA_DIR` | `./data` | Usage database and learnings log. |
| `GATEWAY_LEARN` | 1 | `0` turns the anonymous log off. |

## Endpoints

`GET /config`, `GET /status`, `POST /auth/google`, `GET /me`, `GET /datasets`, `GET /genes`, `GET /gene/{symbol}`, `GET /sources`, `POST /runs`, `GET /runs/{id}`, `DELETE /runs/{id}`. The interactive docs are switched off on purpose.

## Tests

```bash
pip install -r requirements.txt
python -m pytest tests -q
```

The tests use a fake Google key and fake GPU machines. They cover forged and expired tokens, quota per account, device and address, queue order, failover, refunds, cancelling, who may read a run, CORS, headers, input validation, and that the usage database and the log hold nothing that identifies anyone.

## What it does not do

- It does not stop a determined person with many Google accounts, devices and addresses from using free runs. It makes that slow and costly. Watch your queue.
- It does not store results for people. A finished result is kept in memory for 15 minutes so the browser can pick it up.
- It has no admin screen. Read the usage database with `sqlite3` if you need counts.

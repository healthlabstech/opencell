# Connect the explorer to your own CellGemma

The explorer has no model inside it. It is a visual front end. You run a CellGemma server, paste its address into the **Connect** screen, and everything else is visual: pick a treatment, watch the cell, read the result.

CellGemma (`google/cellgemma-e4b`) is free to download under Apache-2.0. It is for research use only.

## What you need

- A computer with an NVIDIA GPU. The model weights are about 16 GB. A card with 24 GB or more is the sensible starting point. Cards below that, and Macs, have **not been tried**.
- Python 3.10 or newer.
- About 20 GB of free disk for the weights.

## What was and was not tested

| Path | Status |
| --- | --- |
| Server on an NVIDIA GB10 machine (121 GB), explorer on a Mac over a private network | Run end to end with the real model. This is the path used to build the project. |
| API logic with a stand-in model (all routes, key, CORS list, rate limit, queue cap, sharing) | Automated tests pass. |
| `server/start.sh` on a clean machine | Only the "PyTorch is missing" message was run (on a Mac). The full install was **not** run on a clean machine. |
| Docker image and compose file | Written, **never built or run**. Treat as a starting point. |
| Cloudflare tunnel, Tailscale, cloud and Indian GPU hosts | Not run. The commands are the standard ones from those tools. |

If something here fails for you, please say so. That is the most useful thing you can send back.

## Path 1: on your own computer

1. Install PyTorch for your GPU from <https://pytorch.org/get-started/locally/>. The server needs it and cannot choose the right build for you.
2. In a terminal:

   ```bash
   cd opencell/server
   ./start.sh
   ```

   `start.sh` makes a private Python folder (`.venv`), installs the other requirements, and starts the server on port 8811. The first start downloads the model (about 16 GB). Loading takes from about a minute to several minutes.
3. Check it:

   ```bash
   curl http://localhost:8811/health
   ```

   When it says `"ok": true`, the model is loaded.
4. Start the explorer and open it:

   ```bash
   cd opencell
   npm install
   CELLGEMMA_UPSTREAM=http://localhost:8811 npm run dev
   ```

   With the proxy above the explorer connects by itself. You can also skip the proxy: open `/app/`, choose **Bring your CellGemma API key**, type `http://localhost:8811` in the Connect screen, and press **Test and connect**.

## Path 2: a cloud GPU (including Indian GPU clouds)

1. Rent a machine with an NVIDIA GPU of 24 GB or more and Ubuntu. Open a terminal on it.
2. Install PyTorch (as above) and get this project onto the machine.
3. Start the server with a key and your explorer's address allowed:

   ```bash
   cd opencell/server
   export CELLGEMMA_API_KEY=$(openssl rand -hex 16)   # note this key down
   export CELLGEMMA_CORS=https://your-explorer.example.com
   export CELLGEMMA_RATE_PER_MIN=6
   ./start.sh
   ```

4. If your explorer page is on `https`, the server needs an `https` address too (browsers block `https` pages from calling plain `http`, except on your own computer). The quickest way, with no account:

   ```bash
   cloudflared tunnel --url http://localhost:8811
   ```

   It prints an `https://…trycloudflare.com` address. Quick tunnels are for trying things out, not for a service you depend on.
5. In the explorer, open `/app/`, choose **Bring your CellGemma API key**, paste the address and the key, press **Test and connect**.
6. **Stop the machine when you are done.** GPU machines bill by the hour while they are on.

Which provider: see [Indian GPU clouds](#indian-gpu-clouds) below.

## Path 3: a server your team runs

Use Docker so every machine is the same. The files are `server/Dockerfile` and `server/docker-compose.yml`. They have **not been built here**.

```bash
cd opencell/server
export CELLGEMMA_API_KEY=$(openssl rand -hex 16)
export CELLGEMMA_CORS=https://your-explorer.example.com
export CELLGEMMA_TRUST_PROXY=1        # only if a proxy of yours sits in front
docker compose up -d
```

Needs Docker and the NVIDIA Container Toolkit. Put your own `https` proxy (Caddy, nginx, a cloud load balancer) in front. Make it send the real visitor address in `X-Forwarded-For`.

## Server settings

All are environment variables. Nothing is on unless you set it, so a server on your own desk behaves as before.

| Variable | What it does |
| --- | --- |
| `CELLGEMMA_PORT` | Port. Default 8811. |
| `CELLGEMMA_API_KEY` | Every route except `/health` needs `Authorization: Bearer <key>`. `/health` stays open so the Connect screen can tell you a key is needed. |
| `CELLGEMMA_CORS` | Comma-separated sites allowed to call the server from a browser. Default: any site. |
| `CELLGEMMA_RATE_PER_MIN` | Runs per minute per visitor address. Over the limit gets HTTP 429 with `Retry-After`. |
| `CELLGEMMA_MAX_QUEUE` | Runs waiting or running at once. The GPU does one at a time, so a long line only makes people wait. Over the cap gets HTTP 429. |
| `CELLGEMMA_TRUST_PROXY` | `1` to read the visitor address from `X-Forwarded-For`. Only behind your own proxy, or visitors could fake it. |
| `CELLGEMMA_SHARE_DIR` | Folder where runs that visitors choose to share are saved, one line each, in `shares.jsonl`. Off if empty. |
| `CELLGEMMA_MODEL` | Model id, default `google/cellgemma-e4b`. |

## Learning from visitors (opt-in)

If you set `CELLGEMMA_SHARE_DIR`, the result screen shows a **Help improve this tool** box. Nothing is sent unless the visitor ticks the box and presses the button. Each shared run keeps only: the dataset, the treatment, the gene lists the model gave, the model's text, an optional note of up to 500 characters, and the time. It stores no address, no account, no headers. The server refuses a share without a clear `consent: true`. The server cannot see more than the visitor sent.

Tell your visitors what you do with the file. If you publish what you learn, say so before they share.

## If the Connect screen shows a problem

| It says | What it means | Do this |
| --- | --- | --- |
| This page is on https, but that server is plain http | Browsers block this | Open the explorer on your own computer, or give the server an https address (tunnel or proxy) |
| Nothing answered at that address | Not running, wrong address or port, or a firewall | Check the server is up and the port is open |
| The server is there, but it will not talk to this page | CORS allow-list does not include this site | Set `CELLGEMMA_CORS` to this page's address, or unset it |
| Something answered, but it is not a CellGemma server | Wrong port, or a different program | Check the port |
| Connected. The model is still loading | The first start loads about 16 GB | Wait, press the button again |
| The model failed to load | Usually not enough GPU memory | Read the server log |
| This server needs an access key / not accepted | `CELLGEMMA_API_KEY` is set | Paste the right key |

## Indian GPU clouds

Prices below are **indicative** and come from provider pages and third-party articles read on 8 December 2026. They differ between sources and change often. Check the provider's own page before you decide. GST (18%) is usually added on top.

| Provider | What it offers | Indicative price | Notes |
| --- | --- | --- | --- |
| [E2E Networks](https://www.e2enetworks.com/gpu-cloud) | Indian cloud, bills in rupees. L4, T4 and larger cards up to H100/H200. | Entry GPUs advertised "from ₹30/hr". L4 about ₹50 to 70/hr in one guide. H100 listed at ₹362/hr before GST. | Official A100 and L40S prices were not found. |
| [IndiaAI Compute Portal](https://compute.indiaai.gov.in/) | Government programme for subsidised GPU time. Startups, MSMEs, researchers and academic institutions can apply. Providers include Jio, E2E, Tata Communications, CtrlS, Yotta and NxtGen. | Reported at about ₹65 to 150 per GPU-hour depending on card, provider and subsidy | Needs sign-in through Digilocker, e-Pramaan or Jan Parichay, then verification. Check the official rate card. |
| [Spheron](https://www.spheron.network/blog/gpu-cloud-india-2026/) | Marketplace with INR billing. L40S, 4090, A100, H100. | Not confirmed | Vendor blog. Check the live page. |
| RTX 4090 hosts (e.g. VyomCloud) | 24 GB consumer card | Sources range from ₹28 to ₹73/hr, or about ₹34,999/month dedicated | Sources disagree by 2.5 times. A 24 GB card fits the weights with limited room to spare. |

Not found: current prices for Netweb, Krutrim, Tata TIR and Yotta.

**What fits.** The weights are about 16 GB in bf16. A 24 GB card (L4, A10, 4090) is the smallest sensible size and has not been tested with this server. Prompts are long (about 8,000 tokens) and generation is memory-bandwidth bound, so speed depends on the card's memory bandwidth. An NVIDIA GB10 machine measured about 13.7 tokens per second. A cheaper card may be faster or slower: measure before you promise anyone a speed.

**A suggested order for a first try**
1. Try E2E Networks with an L4 or a 24 GB card. Hourly, rupees, easy to stop.
2. If you are a startup or researcher, apply on the IndiaAI portal for subsidised hours. Expect an approval wait.
3. Run Path 2 above. Keep the machine on only while testing.

**Cost sanity check.** At ₹70/hr, a 4-hour test is about ₹280 before GST. An always-on public server at the same price is about ₹50,000 a month. Put the rate limit and the queue cap in place before a public server goes live, and turn the machine off when you are not demoing.

**This repository does not deploy anything for you.** Renting a GPU needs your own account and payment method.

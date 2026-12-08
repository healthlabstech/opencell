<h1 align="center">OpenCell</h1>
<p align="center"><b>See what a treatment does to a cell.</b><br>An open source, visual interface for <a href="https://huggingface.co/google/cellgemma-e4b">Google's CellGemma</a>.</p>
<p align="center">
  <a href="LICENSE"><img alt="Apache-2.0" src="https://img.shields.io/badge/licence-Apache--2.0-blue"></a>
  <a href="https://github.com/healthlabstech/opencell/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/healthlabstech/opencell/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Research use only" src="https://img.shields.io/badge/use-research%20only-orange">
</p>
<p align="center"><img src="public/media/step-result.webp" alt="A 3D cell with the genes that moved labelled, red for up and teal for down" width="860"></p>

CellGemma predicts how a cell's genes respond to a drug or a gene edit. Its answer is a ranked list of gene names, which is hard to read and hard to share. OpenCell puts that answer on a 3D cell you can turn and open, explains it in plain words, and lets you download it.

> **Research use only.** Predictions are hypotheses to test in a lab. Nobody has checked them in an experiment here. The model is not for diagnosis, patient care or medical decisions. OpenCell is an independent project and is not made or endorsed by Google.

A project by [Health Labs](https://www.healthlabs.tech/).

## What you can do

- **Run a prediction.** Pick a cell and a treatment (a drug, or a gene switched off), run CellGemma and watch the genes that moved light up where they live in the cell: red for switched on, teal for switched off. A before and after switch shows the same cell with and without the treatment.
- **Understand it.** A short guide after each run says what moved, what to do next and what not to conclude. Every gene has a card from NCBI.
- **Keep it.** Download a CSV or JSON file, or copy a summary.
- **Learn the ideas.** Two published, lab-checked examples and Google's reported benchmarks are built in, each with its sources.

## Three ways to run it

| | You need | Good for |
| --- | --- | --- |
| **Use the hosted site** | A Google account. 5 free runs. | Trying it in a minute. |
| **Bring your own server** | A CellGemma server ([`server/`](server/)) and its address and key. | Your own GPU or cloud, no limits from us. |
| **Self host everything** | An NVIDIA GPU with about 24 GB of memory. | Full control. Nothing leaves your machine. |

### Quick start: self host on one machine

```bash
git clone https://github.com/healthlabstech/opencell
cd opencell

# 1. the model server (downloads the model, about 16 GB, on first start)
cd server && ./start.sh &        # see docs/CONNECT.md for keys, cloud GPUs and teams
cd ..

# 2. the interface
npm install
npm run dev                      # open http://localhost:4330/app/ and choose "Bring your CellGemma API key"
```

The Simulations, Benchmarks and Privacy pages need no server. Step by step, with cloud GPUs and a team server: [docs/CONNECT.md](docs/CONNECT.md).

## How it fits together

```
src/        the interface (three.js, no framework): landing, app, simulations, benchmarks, privacy
server/     CellGemma HTTP API (FastAPI): key, browser allow-list, rate limit, queue cap
gateway/    the hosted service's front door: Google sign-in, free-run limits, queue over many GPU machines
deploy/     how to run the hosted service: systemd, HTTPS, firewall, headers, checklist
docs/       setup guides
tests/      browser tests (Playwright) and page-logic tests (vitest)
```

The hosted service is the same code: visitors talk to `gateway/`, which talks to several `server/` machines on a private network. See [gateway/README.md](gateway/README.md) and [deploy/README.md](deploy/README.md) if you want to run one for your own lab or team.

## Privacy

On the hosted site we use your Google account only to check that you are a person and to count your free runs. We keep a one-way scrambled id and a number, never your name or email. Results are not saved: download them. To learn how the model is used, each finished run's inputs and answer are logged **without any link to you** (no account, device, address or time of day). Details: [the privacy page](privacy/index.html). If you bring your own server or self host, nothing is sent to us.

## Tests

```bash
npm test                                         # page logic (vitest)
npx playwright test --project=desktop            # browser, with stand-in servers
python -m pytest gateway/tests                   # gateway
cd server && python -m pytest -m "not live and not network"   # API with a stand-in model
```

Tests marked `live` run against a real model (`CELLGEMMA_URL=http://localhost:8811`). Tests marked `network` read public data sources.

## Honest limits

- Only two of CellGemma's 13 datasets ship control cells with the model (`tahoe`, drug; `k562`, gene knockdown). Messenger (cytokine) and patient-therapy treatments are drawn and explained but cannot run live yet.
- Runs vary: the model samples at temperature 0.7.
- Gene labels drawn inside the cell are illustrative positions, not real gene locations.
- The benchmark scores are reported by Google in a preprint that has not been peer reviewed.
- The Docker files and `server/start.sh` (past its PyTorch check) have not been run on a clean machine. The hosted setup in `deploy/` has not been run in production.
- The per-device free-run limit is soft: a person can clear their browser storage. The account and address limits are the real brakes.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately: [SECURITY.md](SECURITY.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Licence

[Apache-2.0](LICENSE), the same licence as the CellGemma model. See [NOTICE](NOTICE) for third-party credits.

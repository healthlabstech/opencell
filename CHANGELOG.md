# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- An answer length choice when you connect your own model (1,024, 4,096 or 8,192 tokens). The hosted site keeps 1,024 so a run ends in about a minute and a half.
- Copy a link to a treatment setup, and open a link to fill the form (it never runs by itself). Thanks to @lb1192176991-lab.
- Search and link previews: a title, description, canonical address, structured data and its own preview picture for every page, a page-not-found page and one-day caching for pictures.
- A CellGemma guide page at `/cellgemma/`.
- Docker and Cloudflare Tunnel deployment files in `deploy/docker/`, with plain http redirected to https.
- Issue forms, code owners, support notes, citation file, CodeQL scanning and image builds in CI.

### Updated
- Dependencies: three.js 0.187, Vite 8, Vitest 5, GSAP 3.15.1; Node 24 in CI and images.

### Changed
- The "stopped early" note now says you are seeing the top of the model's ranked list, and why. In a measured run the model had not finished its list after 8,192 tokens (14 minutes).
- The product is now called OpenCell. CellGemma stays the name of the model.
- The 3D cell is rebuilt to match the design renders: a cut-open mitochondrion with folded cristae, pleated ER sheets dotted with ribosomes, a curved Golgi stack with vesicles, a matte nucleus with pores and a nucleolus, round vesicles, and a water-clear glass wall with a visible edge and a soft shadow. The dissect views use the same shapes.

## [0.1.0] - 2026-12-08

First public release.

### Added
- A landing page, and an app where you pick a cell and a treatment, run CellGemma and see the result on a 3D cell.
- Four kinds of treatment explained (drug, gene switched off, messenger, patient therapy). Drug and gene runs work live.
- Gene cards from NCBI (through MyGene.info).
- A plain-language guide to every result, and downloads as CSV, JSON or a copied summary.
- Three ways to run it: hosted on our machines with Google sign-in and 5 free runs, your own CellGemma server, or self hosted.
- A gateway (`gateway/`) with Google sign-in, per-account, per-device and per-address limits, a first-in first-out queue over several GPU machines, and an anonymous learnings log.
- A CellGemma HTTP server (`server/`) with an API key, an allow-list for browsers, a rate limit and a queue cap.
- Simulations and Reported benchmarks pages built from Google's published report and model card.
- Setup guides, a security policy and CI.

### Known limits
- Only two of CellGemma's 13 datasets ship control cells with the model (`tahoe` and `k562`).
- The Docker files and `server/start.sh` (past its PyTorch check) have not been run on a clean machine.

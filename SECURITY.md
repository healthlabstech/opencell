# Security policy

## Reporting a problem

Please report security problems privately, not in a public issue.

- Use GitHub's "Report a vulnerability" button on the Security tab of this repository (private vulnerability reporting).
- If that is not available, email **security@healthlabs.tech** with the steps to reproduce.

We aim to reply within 3 working days. Please give us a reasonable time to fix a problem before you share it.

## What is in scope

- `gateway/`: sign-in checks, session tokens, limits, the queue, the learnings log.
- `server/`: the CellGemma API, its key, CORS list, rate limit and queue cap.
- `src/` and the pages: anything that lets one visitor harm another, leak a token, or run script on the page.
- Deployment files in `deploy/`.

Out of scope: findings that need physical access to a machine, denial of service by sheer traffic against a deployment, and problems in third-party services (Google sign-in, NCBI, Ensembl).

## How the hosted service is protected

- The GPU machines are never exposed to the internet. Only the gateway can reach them, with a shared key, over a private network.
- Visitors sign in with Google. The gateway verifies Google's signature, audience, issuer and expiry, keeps only a one-way scrambled id, and issues its own short-lived session token.
- Free runs are limited per account, per device and per network address. Requests are size-limited, strictly validated and rate limited.
- Browsers may only call the gateway from sites on an allow-list. API docs are switched off.
- The anonymous learnings log has no account, device, address or token in it. It is written with owner-only permissions.

See `deploy/README.md` for the checklist we use to set it up, and `gateway/README.md` for the settings.

## Supported versions

Only the latest release gets security fixes.

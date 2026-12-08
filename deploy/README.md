# Deploying the hosted service

This is the checklist for running the public site with your own GPU machines. Nothing here has been run on a production host yet. Work through it in order, and test each step before the next.

## 0. The picture

```
visitors ─https─▶ site (static files)           e.g. Vercel, Cloudflare Pages or Caddy
visitors ─https─▶ gateway (this repo, gateway/)  one small server, e.g. api.your-domain.com
gateway ─private network─▶ GPU machines (server/)  never reachable from the internet
```

## 1. GPU machines

On **each** machine:

1. Download the model once, then run offline: `HF_HUB_OFFLINE=1`.
2. Pick a long random key: `python -c "import secrets; print(secrets.token_urlsafe(48))"`. Use the same key on all machines. Keep it out of git and out of chat.
3. Start the server bound to the **private** address only (Tailscale or a private network), with the key and a queue cap:
   ```bash
   CELLGEMMA_BIND=100.64.0.11 CELLGEMMA_API_KEY=... CELLGEMMA_MAX_QUEUE=2 CELLGEMMA_CORS= ./run.sh start
   ```
4. Close the port to everything else. With `ufw` and Tailscale, allow the gateway's Tailscale address only:
   ```bash
   sudo ufw default deny incoming
   sudo ufw allow in on tailscale0 from 100.64.0.5 to any port 8811 proto tcp   # the gateway's address
   sudo ufw allow OpenSSH   # or restrict ssh the same way
   sudo ufw enable
   ```
   A Tailscale ACL that only lets the gateway reach port 8811 on the GPU machines is better still. See `tailscale-acl.example.json`.
5. Check from your laptop that the GPU machine is **not** reachable: `curl -m 5 http://<gpu-machine-public-or-lan-address>:8811/health` must fail. Check from the gateway that it is: `curl -H "Authorization: Bearer $KEY" http://100.64.0.11:8811/health`.
6. Keep the machine patched, with SSH keys only (no passwords), and no other service on the model port.

## 2. Gateway

1. Create a Google OAuth **web** client (Google Cloud console, APIs and Services, Credentials). Add your site's origin to **Authorised JavaScript origins**. Set the consent screen to **In production** so anyone can sign in (see "Google approval" below).
2. Copy `gateway.env.example` to `/etc/cellgemma-gateway.env`, fill it in, `chmod 600` it.
3. Install `cellgemma-gateway.service`, then `sudo systemctl enable --now cellgemma-gateway`.
4. Put HTTPS in front of it: `Caddyfile.example` (automatic certificates) or a Cloudflare Tunnel. Set `GATEWAY_IP_HEADER` to match (`cf-connecting-ip` for Cloudflare; `x-forwarded-for` for Caddy).
5. Check `https://api.your-domain.com/status` shows your machines online.
6. Back up `data/usage.sqlite` only if you want the free-run counts to survive a lost disk. Rotate `data/learnings/` as you like.

## 3. The site

1. `npm ci && npm run build`. Upload `dist/` to your static host.
2. Edit `dist/config.js` on the host: `window.CELLGEMMA = { gateway: "https://api.your-domain.com", repo: "https://github.com/you/opencell" };` No rebuild is needed to change it.
3. Send the headers in `headers.example` (a Content-Security-Policy that allows only Google sign-in and your gateway).

## 4. Google approval: how long does it take?

- Sign-in with Google asks only for basic profile scopes (`openid`, email, profile). These are **non-sensitive**, so they need no Google security review.
- While the consent screen is in **Testing**, only up to 100 listed test users can sign in. To open it to everyone, set the publishing status to **In production**. For basic scopes this is a switch, not a review.
- Google may ask you to verify your **brand** (app name, logo, home page, privacy page) before it removes the "unverified app" warning or shows your logo. Google does not publish a fixed time for this. Plan for days, and have your privacy page (`/privacy/`) and a domain you control ready.
- You need a real domain with HTTPS for the authorised origin. `localhost` works for testing.

## 5. Before you announce

- [ ] The GPU machines refuse requests without the key and are not reachable from the internet.
- [ ] `GATEWAY_SECRET` is set, long, and saved somewhere safe.
- [ ] `https://api.../status` works and shows machines online. `/docs` returns 404.
- [ ] A fresh Google account can sign in, run, download and see "free runs left" go down.
- [ ] Run 6 times with one account: the sixth is refused.
- [ ] `privacy/` text matches what you actually keep. Have it reviewed if you need legal certainty.
- [ ] You know who to contact for abuse (`SECURITY.md`) and who watches the queue.

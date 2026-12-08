# Hosting the whole thing on one GPU machine

Three containers behind a Cloudflare Tunnel, managed with Dokploy or plain Docker Compose. No port is opened to the internet.

```
visitor ─https─▶ Cloudflare ─tunnel─▶ cloudflared ─▶ Traefik (Dokploy) ─▶ web (nginx)
                                                                          ├─ /          the site
                                                                          └─ /gateway/  ─▶ gateway ─▶ model (GPU)
```

You need Docker, the NVIDIA Container Toolkit, and the model in a Hugging Face cache folder (about 16 GB).

## Settings

Copy `opencell.env.example`, fill it in, and keep it out of git. `GATEWAY_SECRET` must never change once people have signed in.

## With Dokploy

1. Install Dokploy, register the admin at once, then close its ports to your local network: `sudo ./lock-ports.sh install`.
2. Start the tunnel: `./tunnel.sh` asks for the token of a Cloudflare Tunnel without showing it.
3. Create a Compose service from this repository with compose path `deploy/docker/docker-compose.yml`, paste the settings
   into its Environment tab, and add the domain on service `web`, port `8080`, HTTPS off (TLS ends at Cloudflare).
4. In Cloudflare, point the public hostname at `http://dokploy-traefik:80`.
5. In Google Cloud, add your site to the OAuth web client's authorised JavaScript origins.

## With Docker Compose only

```bash
docker compose -p opencell -f docker-compose.yml -f docker-compose.local.yml --env-file /path/to/opencell.env up -d --build
```

The site is then on http://127.0.0.1:3090 of that machine.

## Check

- `/gateway/status` shows the model online.
- A new account can sign in, run, download, and sees one fewer free run.
- Leave Cloudflare's Rocket Loader and Email Address Obfuscation off: they add scripts the security policy blocks.

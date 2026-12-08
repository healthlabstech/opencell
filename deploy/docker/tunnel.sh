#!/usr/bin/env bash
# Start this machine's Cloudflare Tunnel connector. Asks for the token without showing it, keeps it in
# ~/opencell/secrets/tunnel.env (mode 600), and starts cloudflared on Dokploy's network.
#   ./tunnel.sh [tunnel-id]     the id, if given, is checked against the token
set -euo pipefail
cd "$(dirname "$0")/cloudflared"
env_file="$HOME/opencell/secrets/tunnel.env"

printf 'Paste the tunnel token (nothing will show), then press Enter: '
read -rs raw; echo
# accept the token alone or the whole "cloudflared ... <token>" line from the dashboard
token=$(printf '%s' "$raw" | grep -oE 'eyJ[A-Za-z0-9_=-]{40,}' | head -1 || true)
[ -n "$token" ] || { echo "That does not look like a tunnel token. Nothing was changed."; exit 1; }

if [ -n "${1:-}" ]; then
  got=$(printf '%s' "$token" | python3 -c 'import sys,json,base64; t=sys.stdin.read(); print(json.loads(base64.urlsafe_b64decode(t + "=" * (-len(t) % 4)))["t"])' 2>/dev/null || true)
  [ "$got" = "$1" ] || { echo "This token is for tunnel ${got:-unknown}, not $1. Nothing was changed."; exit 1; }
fi

( umask 077; mkdir -p "$(dirname "$env_file")"; printf 'TUNNEL_TOKEN=%s\n' "$token" > "$env_file" )
docker compose --env-file "$env_file" up -d
for _ in $(seq 1 30); do
  state=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{end}}' cloudflared-cloudflared-1 2>/dev/null || true)
  [ "$state" = healthy ] && { echo "Connected. The tunnel should now show Healthy in Cloudflare."; exit 0; }
  sleep 3
done
echo "Started, but not connected yet. Check: docker logs cloudflared-cloudflared-1"
exit 1

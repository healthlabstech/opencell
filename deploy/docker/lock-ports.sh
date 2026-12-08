#!/usr/bin/env bash
# Dokploy publishes its panel (3000) and Traefik (80, 443) on every network, and Docker's own rules skip ufw.
# This drops those ports on the wired and Wi-Fi interfaces. A private network (VPN), this machine and Docker's networks still reach them,
# and the Cloudflare Tunnel needs none of them. Run once with sudo:  sudo ./lock-ports.sh install
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo."; exit 1; }

apply() {
  local ifc port proto ipt
  for ifc in $(ls /sys/class/net | grep -E '^(en|eth|wl)'); do
    for spec in tcp:80 tcp:443 udp:443 tcp:3000; do
      proto=${spec%:*}; port=${spec#*:}
      for ipt in iptables ip6tables; do
        # published container ports pass through DOCKER-USER; the port as the sender wrote it is ctorigdstport
        if $ipt -nL DOCKER-USER >/dev/null 2>&1; then
          $ipt -C DOCKER-USER -i "$ifc" -p "$proto" -m conntrack --ctorigdstport "$port" --ctdir ORIGINAL -j DROP 2>/dev/null ||
            $ipt -I DOCKER-USER -i "$ifc" -p "$proto" -m conntrack --ctorigdstport "$port" --ctdir ORIGINAL -j DROP
        fi
        # and through INPUT when docker-proxy answers (IPv6 without NAT)
        $ipt -C INPUT -i "$ifc" -p "$proto" --dport "$port" -j DROP 2>/dev/null || $ipt -I INPUT -i "$ifc" -p "$proto" --dport "$port" -j DROP
      done
    done
  done
}

case "${1:-}" in
  apply) apply ;;
  install)
    install -m 755 "$0" /usr/local/sbin/opencell-lock-ports
    cat > /etc/systemd/system/opencell-lock-ports.service <<'UNIT'
[Unit]
Description=Keep Dokploy's ports off the office network
After=docker.service
Requires=docker.service
PartOf=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/opencell-lock-ports apply

[Install]
WantedBy=multi-user.target docker.service
UNIT
    systemctl daemon-reload
    systemctl enable --now opencell-lock-ports.service
    echo "Done. From another computer on the office network, http://<this machine's address>:3000 should now time out." ;;
  *) echo "usage: sudo $0 install|apply"; exit 2 ;;
esac

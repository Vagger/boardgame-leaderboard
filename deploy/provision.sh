#!/bin/sh
# Run with sudo after reviewing. Ubuntu 24.04, fresh web server installation.
set -eu
test "$(id -u)" = 0 || { echo 'Run this script with sudo.' >&2; exit 1; }
app=/home/vaheek/tabletalk/app
test -x /home/vaheek/tabletalk/venv/bin/gunicorn
if [ -f /etc/caddy/Caddyfile ] || command -v nginx >/dev/null 2>&1 || command -v apache2 >/dev/null 2>&1; then
    echo 'Existing web server configuration found; merge the configuration manually.' >&2
    exit 1
fi
apt-get update
apt-get install -y caddy
install -m 644 "$app/deploy/tabletalk.service" /etc/systemd/system/tabletalk.service
install -m 644 "$app/deploy/Caddyfile" /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl enable --now tabletalk
systemctl enable --now caddy
systemctl reload caddy
if command -v ufw >/dev/null 2>&1 && ufw status | head -n 1 | grep -q 'Status: active'; then
    ufw allow 80/tcp
    ufw allow 443/tcp
fi
curl --fail http://127.0.0.1:8000/api/health
echo 'Application started. Point games.vahe.info to this VPS and allow TCP 80/443 in any DigitalOcean firewall.'

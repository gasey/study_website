#!/usr/bin/env bash
# Apply Caddy site hardening and uvicorn --proxy-headers on Oracle safely.
# Never modifies shared /etc/caddy/Caddyfile or family.hawayu.in.caddy.
# Always validates Caddy config before reload and verifies both sites afterwards.
set -euo pipefail

HOST=${ISM_HOST:-ubuntu@152.67.31.231}
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "==> staging hardened study.hawayu.in.caddy and ism-api.service"
scp -q "$ROOT/scripts/caddy/study.hawayu.in.caddy" "$HOST:/tmp/study.hawayu.in.caddy.new"
scp -q "$ROOT/scripts/systemd/ism-api.service" "$HOST:/tmp/ism-api.service.new"

ssh "$HOST" '
  set -euo pipefail
  BACKUP_DIR="/tmp/finna-hardening-backup-$(date +%s)"
  sudo mkdir -p "$BACKUP_DIR"
  sudo cp /etc/caddy/sites/study.hawayu.in.caddy "$BACKUP_DIR/study.hawayu.in.caddy"
  sudo cp /etc/systemd/system/ism-api.service "$BACKUP_DIR/ism-api.service"

  sudo install -m 644 /tmp/study.hawayu.in.caddy.new /etc/caddy/sites/study.hawayu.in.caddy
  if ! sudo caddy validate --config /etc/caddy/Caddyfile; then
    echo "Caddy validation failed; rolling back" >&2
    sudo install -m 644 "$BACKUP_DIR/study.hawayu.in.caddy" /etc/caddy/sites/study.hawayu.in.caddy
    exit 1
  fi
  sudo systemctl reload caddy

  sudo install -m 644 /tmp/ism-api.service.new /etc/systemd/system/ism-api.service
  sudo systemctl daemon-reload
  sudo systemctl restart ism-api
'

echo "==> verifying study.hawayu.in and family.hawayu.in"
for i in $(seq 1 15); do
  if curl -fsS --max-time 5 https://study.hawayu.in/api/health >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

curl -fsS --max-time 10 https://study.hawayu.in/api/health; echo
curl -fsS --max-time 10 -o /dev/null https://study.hawayu.in/
curl -fsS --max-time 10 -o /dev/null https://family.hawayu.in/
echo "==> server hardening verified (study.hawayu.in + family.hawayu.in healthy)"

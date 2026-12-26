#!/usr/bin/env bash
# PapaBookmarks watchdog: health-check the HTTP endpoint and restart the
# service if it is unresponsive (covers hangs that Restart=always misses).
# Invoked periodically by papabookmarks-watchdog.timer.
set -u

PORT="${PORT:-6001}"
URL="http://127.0.0.1:${PORT}/api/health"   # answers without a login
SERVICE="papabookmarks.service"
LOG="/home/joseph/papabookmarks/papabookmarks.log"
RETRIES=3
SLEEP=5

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') — watchdog: $*" >> "$LOG"; }

for i in $(seq 1 "$RETRIES"); do
  code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$URL" || true)
  if [ "$code" = "200" ]; then
    exit 0
  fi
  [ "$i" -lt "$RETRIES" ] && sleep "$SLEEP"
done

log "health check failed (last code: ${code:-none}) after ${RETRIES} tries — restarting ${SERVICE}"
systemctl restart "$SERVICE"

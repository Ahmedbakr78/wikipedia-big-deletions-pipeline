#!/usr/bin/env bash
# احمد ابوبكر حنفى عبدالخالق
# Stop the dashboard app and free its port.
#
#   ./scripts/stop.sh [port]      (default 8080)
#
# Stops the local dashboard server on that port, the Cloudflare quick tunnel
# that shares it, and the Kafka bridge started by ./run.sh bridge.
# Safe to run when nothing is running: it then just reports the port is free.
set -euo pipefail

PORT="${1:-${PORT:-8080}}"
stopped=0

kill_matching() { # $1 = pgrep -f pattern, $2 = label
  local pid
  for pid in $(pgrep -f "$1" 2>/dev/null || true); do
    [ "$pid" = "$$" ] && continue
    if kill "$pid" 2>/dev/null; then
      echo "  stopped $2 (pid $pid)"
      stopped=1
    fi
  done
}

echo "Stopping the dashboard app on port $PORT"

# 1) the static dashboard server for that port
kill_matching "http\.server $PORT( |\$)" "dashboard server"

# 2) the Cloudflare tunnel that points at that port
kill_matching "cloudflared tunnel --url http://(127\.0\.0\.1|localhost):$PORT" "Cloudflare tunnel"

# 3) the Kafka bridge (fixed port 8765)
kill_matching "scripts/live_bridge\.py" "Kafka bridge"

sleep 1
if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
  echo "port $PORT is still in use by another process:" >&2
  ss -ltnp 2>/dev/null | grep ":$PORT " >&2 || true
  exit 1
fi

if [ "$stopped" = 1 ]; then
  echo "done -- port $PORT is free"
else
  echo "nothing was running -- port $PORT is free"
fi

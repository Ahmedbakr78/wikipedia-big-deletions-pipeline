#!/usr/bin/env bash
# احمد ابوبكر حنفى عبدالخالق
# Share the control room with friends through a Cloudflare quick tunnel.
#
#   ./scripts/share.sh [port]          (default 8080)
#
# Serves website/ locally and prints a public
# https://<random>.trycloudflare.com link anyone can open.
# Ctrl+C stops both the app and the tunnel.
#
# The live Wikipedia source works through the tunnel (it is a public API).
# The Kafka bridge on localhost:8765 stays local unless you tunnel it too.
set -euo pipefail

PORT="${1:-${PORT:-8080}}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CLOUDFLARED="${CLOUDFLARED:-$(command -v cloudflared || true)}"
LOG="$(mktemp "${TMPDIR:-/tmp}/cloudflared.XXXXXX")"

cleanup() {
  trap - INT TERM EXIT
  [ -n "${SERVER_PID:-}" ] && kill "$SERVER_PID" 2>/dev/null || true
  [ -n "${TUNNEL_PID:-}" ] && kill "$TUNNEL_PID" 2>/dev/null || true
  rm -f "$LOG"
}
trap cleanup INT TERM EXIT

if [ -z "$CLOUDFLARED" ] || [ ! -x "$CLOUDFLARED" ]; then
  cat >&2 <<'EOF'
cloudflared not found. Install it once, then rerun:

  Ubuntu/Debian:  sudo apt install cloudflared
  macOS:          brew install cloudflared
  Windows:        winget install Cloudflare.cloudflared
  anywhere:       https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/

EOF
  exit 2
fi

port_free() {
  python3 - "$1" <<'PY'
import socket, sys
sock = socket.socket()
sock.settimeout(0.3)
busy = sock.connect_ex(("127.0.0.1", int(sys.argv[1]))) == 0
sock.close()
sys.exit(1 if busy else 0)
PY
}

if ! port_free "$PORT"; then
  echo "Port $PORT is already in use -- pass another port: ./scripts/share.sh 8081" >&2
  exit 1
fi

echo "Serving $ROOT/website on http://localhost:$PORT"
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT/website" >/dev/null 2>&1 &
SERVER_PID=$!

echo "Opening the Cloudflare tunnel ..."
"$CLOUDFLARED" tunnel --url "http://127.0.0.1:$PORT" --no-autoupdate >"$LOG" 2>&1 &
TUNNEL_PID=$!

URL=""
for _ in $(seq 1 60); do
  URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" | head -1 || true)"
  [ -n "$URL" ] && break
  kill -0 "$TUNNEL_PID" 2>/dev/null || break
  sleep 1
done

if [ -z "$URL" ]; then
  echo "Could not read the tunnel URL -- cloudflared said:" >&2
  tail -20 "$LOG" >&2
  exit 1
fi

cat <<EOF

  ============================================================
   Share this link with your friends:

     $URL

   Ctrl+C stops the app and the tunnel.
  ============================================================

EOF

wait "$TUNNEL_PID"

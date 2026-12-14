#!/usr/bin/env bash
# احمد ابوبكر حنفى عبدالخالق
# Console consumer -- the Kafka test from the checklist.
#
# Reads from the beginning so a demo can replay what NiFi published:
#   ./consume.sh                    # from the beginning, pretty-printed JSON
#   ./consume.sh -n 12              # stop after 12 messages
#   FROM=latest ./consume.sh        # only new messages
#   RAW=1 ./consume.sh              # raw one-message-per-line output
set -euo pipefail

BOOTSTRAP="${BOOTSTRAP:-localhost:9092}"
TOPIC="${TOPIC:-wiki-deletions}"
FROM="${FROM:-earliest}"
CONSUMER="${KAFKA_CONSUMER:-kafka-console-consumer.sh}"

args=(--bootstrap-server "$BOOTSTRAP" --topic "$TOPIC")
if [[ "$FROM" == "earliest" ]]; then
  args+=(--from-beginning)
fi
if [[ "${1:-}" == "-n" ]]; then
  args+=(--max-messages "${2:?number required}")
fi

if [[ "${RAW:-0}" == "1" ]] || ! command -v python3 >/dev/null 2>&1; then
  exec "$CONSUMER" "${args[@]}"
fi

# Pretty-print each JSON message on its own block for readable evidence.
"$CONSUMER" "${args[@]}" | python3 -u -c '
import json, signal, sys
# Ctrl+C reaches the whole pipe: let the consumer stop and print what is left.
signal.signal(signal.SIGINT, signal.SIG_IGN)
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        print(json.dumps(json.loads(line), indent=2, sort_keys=False))
    except json.JSONDecodeError:
        print(line)
    print("-" * 60)
'

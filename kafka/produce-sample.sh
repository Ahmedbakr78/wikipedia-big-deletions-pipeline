#!/usr/bin/env bash
# احمد ابوبكر حنفى عبدالخالق
# Publish the sample alert messages -- lets you test the Spark stage without NiFi.
#
#   ./produce-sample.sh
set -euo pipefail

BOOTSTRAP="${BOOTSTRAP:-localhost:9092}"
TOPIC="${TOPIC:-wiki-deletions}"
PRODUCER="${KAFKA_PRODUCER:-kafka-console-producer.sh}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

"$PRODUCER" --bootstrap-server "$BOOTSTRAP" --topic "$TOPIC" \
  < "$HERE/sample-messages.jsonl"

echo "sent $(wc -l < "$HERE/sample-messages.jsonl") sample messages to $TOPIC"

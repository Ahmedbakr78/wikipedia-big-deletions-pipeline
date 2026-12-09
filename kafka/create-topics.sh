#!/usr/bin/env bash
# احمد ابوبكر حنفى عبدالخالق
# Create every Kafka topic used by the project (idempotent).
#
# Usage:  ./create-topics.sh [bootstrap-server]
#         ./create-topics.sh localhost:9092
set -euo pipefail

BOOTSTRAP="${1:-localhost:9092}"
KAFKA_TOPICS="${KAFKA_TOPICS:-kafka-topics.sh}"

create_topic() {
  local topic="$1" partitions="$2" replication="$3"
  if "$KAFKA_TOPICS" --bootstrap-server "$BOOTSTRAP" --list 2>/dev/null | grep -qx "$topic"; then
    echo "topic '$topic' already exists -- skipping"
  else
    "$KAFKA_TOPICS" --bootstrap-server "$BOOTSTRAP" --create \
      --topic "$topic" --partitions "$partitions" --replication-factor "$replication"
    echo "created topic '$topic'"
  fi
}

# One topic per project, as required by the assignment.
create_topic "wiki-deletions" 3 1

echo
echo "Topics now on the broker:"
"$KAFKA_TOPICS" --bootstrap-server "$BOOTSTRAP" --list

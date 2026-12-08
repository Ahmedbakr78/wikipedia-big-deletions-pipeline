#!/usr/bin/env bash
# The assignment spark-submit command, with all options in one place.
#
#   ./run_stream.sh                          # streaming, earliest offsets
#   ./run_stream.sh --starting-offsets latest
#   ./run_stream.sh --replay ../data/fallback_recentchanges.json --json
#
# Requires: Spark 3.5.x (Scala 2.12 build) and Java 17/21 on the machine.
set -euo pipefail

SPARK_SUBMIT="${SPARK_SUBMIT:-spark-submit}"
SPARK_VERSION="${SPARK_VERSION:-3.5.1}"
SCALA_VERSION="${SCALA_VERSION:-2.12}"
KAFKA_PACKAGE="org.apache.spark:spark-sql-kafka-0-10_${SCALA_VERSION}:${SPARK_VERSION}"

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

exec "$SPARK_SUBMIT" \
  --master 'local[*]' \
  --name WikiBigDeletionsAlert \
  --packages "$KAFKA_PACKAGE" \
  --conf spark.sql.shuffle.partitions=4 \
  --conf spark.sql.session.timeZone=UTC \
  "$HERE/wiki_deletions_stream.py" "$@"

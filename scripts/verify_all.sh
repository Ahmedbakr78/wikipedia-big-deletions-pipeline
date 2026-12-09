#!/usr/bin/env bash
# احمد ابوبكر حنفى عبدالخالق
# Run every check that does not need NiFi, Kafka, Spark or Java:
#   - the Python test suite (rules, fallback counts, flow template, contracts)
#   - the NiFi template is up to date with its generator
#   - the Spark scripts compile
#
#   ./verify_all.sh
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(dirname "$HERE")"

echo "== Python tests =="
(cd "$ROOT" && python3 -m pytest tests -q)

echo "== NiFi template up to date =="
(cd "$ROOT/nifi" && python3 build_template.py --check)

echo "== Spark scripts compile =="
python3 -m py_compile "$ROOT/spark/wiki_deletions_lib.py" "$ROOT/spark/wiki_deletions_stream.py"
echo "ok"

echo "== Website present =="
test -f "$ROOT/website/index.html" && echo "ok"
echo
echo "all offline checks passed"

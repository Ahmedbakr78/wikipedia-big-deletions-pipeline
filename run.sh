#!/usr/bin/env bash
# احمد ابوبكر حنفى عبدالخالق
# =============================================================================
#  Wikipedia Big Deletions Alert -- one command to run the whole project
# =============================================================================
#  Usage:  ./run.sh [command]
#
#  test       Offline test suite (no Java, Kafka, Spark or NiFi needed)
#  replay     Run the real Spark job offline on the saved fallback response
#  kafka      Start a local Kafka broker (KRaft) if it is not already running
#  topic      Create the wiki-deletions topic
#  produce    Send the 12 sample alert messages to Kafka
#  consume    Print the Kafka topic from the beginning
#  stream     Run Spark Structured Streaming against Kafka
#  nifi       Deploy the NiFi template to a running NiFi and start it
#  website    Serve the dashboard on http://localhost:8080/website/
#  share      Serve it and print a public Cloudflare link for friends
#  stop-app   Stop the dashboard, tunnel and bridge; free the port
#  bridge     Stream the Kafka topic to the dashboard (SSE, port 8765)
#  all        test + replay  (everything that needs no services)
#  full       kafka + topic + nifi + stream  (the whole pipeline)
#  status     Show which tools were found and what is running
#  clean      Remove caches, checkpoints and temporary logs
#
#  Environment (all optional -- the script auto-detects local installs):
#    JAVA_HOME, SPARK_HOME, KAFKA_HOME, NIFI_HOME
#    KAFKA_BROKERS   (default localhost:9092)
#    NIFI_URL        (default https://localhost:8443/nifi-api)
#    NIFI_USER, NIFI_PASSWORD   (only if NiFi requires a login)
#    SPARK_PACKAGE  (default org.apache.spark:spark-sql-kafka-0-10_2.12:3.5.1)
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

if [ -t 1 ]; then
  BOLD=$'\e[1m'; DIM=$'\e[2m'; RED=$'\e[31m'; GREEN=$'\033[32m'; YELLOW=$'\e[33m'; BLUE=$'\e[34m'; RESET=$'\e[0m'
else
  BOLD=""; DIM=""; RED=""; GREEN=""; YELLOW=""; BLUE=""; RESET=""
fi

say()  { printf '%s\n' "${BLUE}==>${RESET} ${BOLD}$*${RESET}"; }
ok()   { printf '%s\n' "  ${GREEN}ok${RESET}   $*"; }
warn() { printf '%s\n' "  ${YELLOW}warn${RESET} $*"; }
die()  { printf '%s\n' "  ${RED}fail${RESET} $*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

# ---------------------------------------------------------------------------
# Tool detection
# ---------------------------------------------------------------------------
first_glob() { for candidate in "$@"; do [ -e "$candidate" ] && { printf '%s' "$candidate"; return 0; }; done; return 0; }

detect_java() {
  # /usr is rejected on purpose: on macOS /usr/bin/java is a stub that runs
  # $JAVA_HOME/bin/java, so JAVA_HOME=/usr makes it call itself forever.
  if [ -n "${JAVA_HOME:-}" ] && [ "$JAVA_HOME" != /usr ] && [ -x "$JAVA_HOME/bin/java" ]; then return; fi
  local found=""
  if have brew; then found="$(brew --prefix openjdk@21 2>/dev/null)/libexec/openjdk.jdk/Contents/Home"; fi
  if [ ! -x "$found/bin/java" ] && have java; then
    found="$(dirname "$(dirname "$(readlink -f "$(command -v java)")")")"
    [ "$found" = /usr ] && found=""
  fi
  [ -x "$found/bin/java" ] || found="$(dirname "$(dirname "$(first_glob "$HOME"/tools/jdk-*/bin/java /usr/lib/jvm/*/bin/java)")")"
  if [ -x "$found/bin/java" ]; then export JAVA_HOME="$found"; else unset JAVA_HOME; fi
}

detect_home() { # $1 = env var name, $2 = glob(s)
  local name="$1"; shift
  if [ -n "${!name:-}" ] && [ -d "${!name}" ]; then return; fi
  local found
  found="$(first_glob "$@")"
  [ -n "$found" ] && export "$name"="$(dirname "$(dirname "$found")")" 2>/dev/null || true
}

detect_java
detect_home SPARK_HOME "$HOME"/tools/spark-*/bin/spark-submit /opt/spark/bin/spark-submit
detect_home KAFKA_HOME "$HOME"/tools/kafka_*/bin/kafka-topics.sh /opt/kafka/bin/kafka-topics.sh
detect_home NIFI_HOME "$HOME"/tools/nifi-*/bin/nifi.sh /opt/nifi/bin/nifi.sh

KAFKA_BROKERS="${KAFKA_BROKERS:-localhost:9092}"
NIFI_URL="${NIFI_URL:-https://localhost:8443/nifi-api}"
SPARK_PACKAGE="${SPARK_PACKAGE:-org.apache.spark:spark-sql-kafka-0-10_2.12:3.5.1}"
RUN_DIR="$ROOT/.run"

export PATH="${JAVA_HOME:+$JAVA_HOME/bin:}${SPARK_HOME:+$SPARK_HOME/bin:}${KAFKA_HOME:+$KAFKA_HOME/bin:}$PATH"

kafka_up() { (exec 3<>"/dev/tcp/${KAFKA_BROKERS%%:*}/${KAFKA_BROKERS##*:}") 2>/dev/null; }
nifi_api_answers() {
  # Only a real NiFi API answers /access/config with a JSON config object --
  # a static server or any other process on a common port must not count.
  local url="$1" body
  body="$(curl -sk -m 5 "$url/access/config" 2>/dev/null)" || return 1
  case "$body" in *supportsLogin*) return 0 ;; esac
  return 1
}
nifi_up()  { nifi_api_answers "$NIFI_URL"; }
detect_nifi_url() {
  # Keep the configured URL if it answers like NiFi; otherwise probe the common local ones.
  nifi_up && return 0
  local candidate
  for candidate in "http://127.0.0.1:8081/nifi-api" "http://localhost:8080/nifi-api" "https://localhost:8443/nifi-api"; do
    if nifi_api_answers "$candidate"; then
      NIFI_URL="$candidate"
      return 0
    fi
  done
  return 0
}
need_java()   { detect_java; [ -n "${JAVA_HOME:-}" ] || die "Java not found. Install JDK 21 and set JAVA_HOME."; }
need_spark()  { [ -n "${SPARK_HOME:-}" ] || die "Spark not found. Set SPARK_HOME (Spark 3.5.x)."; }
need_kafka()  { [ -n "${KAFKA_HOME:-}" ] || die "Kafka not found. Set KAFKA_HOME."; }
need_nifi()   { [ -n "${NIFI_HOME:-}" ] || die "NiFi not found. Set NIFI_HOME."; }

wait_for() { # wait_for <seconds> <command...>
  local seconds="$1"; shift
  local i
  for i in $(seq 1 "$seconds"); do "$@" && return 0; sleep 1; done
  return 1
}

# ---------------------------------------------------------------------------
# Commands
# ---------------------------------------------------------------------------
# The system python3 often has no pytest, so also look in the usual venvs.
pytest_python() {
  local candidate
  for candidate in python3 "${VIRTUAL_ENV:+$VIRTUAL_ENV/bin/python}" \
      "$ROOT/.venv/bin/python" "$ROOT/venv/bin/python" "$HOME/tools/venv/bin/python"; do
    [ -n "$candidate" ] || continue
    "$candidate" -c 'import pytest' >/dev/null 2>&1 && { printf '%s' "$candidate"; return 0; }
  done
  return 1
}

cmd_test() {
  say "Offline test suite"
  local py
  py="$(pytest_python)" || die "pytest not found. Install it once: python3 -m venv ~/tools/venv && ~/tools/venv/bin/pip install pytest"
  [ "$py" = python3 ] || ok "using $py (python3 has no pytest)"
  "$py" -m pytest tests -q
  (cd nifi && python3 build_template.py --check)
  python3 -m py_compile spark/wiki_deletions_lib.py spark/wiki_deletions_stream.py
  ok "tests, template freshness and compile checks passed"
}

cmd_replay() {
  need_spark; need_java
  say "Spark replay of the saved fallback response"
  mkdir -p "$RUN_DIR"
  spark-submit --master 'local[*]' --conf spark.ui.enabled=false \
    spark/wiki_deletions_stream.py --replay data/fallback_recentchanges.json | tee "$RUN_DIR/replay.out"
  local kept
  kept=$(python3 -c "import json; print(json.load(open('data/expected_counts.json'))['kept'])")
  local got
  got=$(sed -n 's/^ *TOTAL alerts: *//p' "$RUN_DIR/replay.out")
  [ "$got" = "$kept" ] || die "replay found ${got:-no} alerts, expected $kept"
  ok "replay finished: $got alerts, matches the expected $kept"
}

cmd_kafka() {
  need_kafka; need_java
  if kafka_up; then ok "Kafka already running on $KAFKA_BROKERS"; return; fi
  say "Starting a local Kafka broker (KRaft)"
  local config="$KAFKA_HOME/config/kraft/server.properties"
  [ -f "$config" ] || config="$KAFKA_HOME/config/server.properties"
  [ -f "$config" ] || die "no server.properties under $KAFKA_HOME/config"
  mkdir -p "$RUN_DIR/kafka-data"
  local run_config="$RUN_DIR/kafka-server.properties"
  # awk, not sed: the project path can contain '&' (H&S), which sed would
  # expand to the matched text in the replacement.
  awk -v dir="$RUN_DIR/kafka-data" '/^log.dirs=/{print "log.dirs=" dir; next} {print}' "$config" > "$run_config"
  # An open consumer or bridge would otherwise auto-create the topic with 1
  # partition while reset-topic is recreating it.
  printf '\nauto.create.topics.enable=false\n' >> "$run_config"
  if [ ! -f "$RUN_DIR/kafka-data/meta.properties" ]; then
    kafka-storage.sh format -t "$(kafka-storage.sh random-uuid)" -c "$run_config" >/dev/null
  fi
  kafka-server-start.sh -daemon "$run_config"
  wait_for 45 kafka_up || die "Kafka did not start -- see $KAFKA_HOME/logs"
  ok "Kafka running on $KAFKA_BROKERS"
}

cmd_topic() {
  need_kafka
  kafka_up || die "Kafka is not running -- run: ./run.sh kafka"
  say "Creating the topic"
  (cd kafka && BOOTSTRAP="$KAFKA_BROKERS" KAFKA_TOPICS=kafka-topics.sh ./create-topics.sh)
}

cmd_produce() {
  need_kafka
  kafka_up || die "Kafka is not running -- run: ./run.sh kafka"
  say "Sending sample messages"
  (cd kafka && BOOTSTRAP="$KAFKA_BROKERS" ./produce-sample.sh)
}

cmd_consume() {
  need_kafka
  kafka_up || die "Kafka is not running -- run: ./run.sh kafka"
  say "Consuming wiki-deletions (Ctrl+C to stop)"
  (cd kafka && BOOTSTRAP="$KAFKA_BROKERS" ./consume.sh "$@")
}

cmd_stream() {
  need_spark; need_java
  kafka_up || die "Kafka is not running -- run: ./run.sh kafka"
  say "Spark Structured Streaming from $KAFKA_BROKERS"
  # --backup: for the fallback file. NiFi publishes it newest-first over several
  # micro-batches, so the 10-minute live watermark would drop the older alerts.
  # Later options win, so the two values can still be overridden.
  if [ "${1:-}" = "--backup" ]; then
    shift
    set -- --watermark "2 hours" --trigger "5 seconds" "$@"
  fi
  ./spark/run_stream.sh "$@"
}

cmd_nifi() {
  need_java
  detect_nifi_url
  if ! nifi_up; then
    need_nifi
    say "Starting NiFi (first start takes a few minutes)"
    (cd "$NIFI_HOME" && ./bin/nifi.sh start </dev/null >/dev/null 2>&1)
    # The URL may only become answerable after the start -- re-detect each try,
    # otherwise a local HTTP NiFi is missed while we poll the HTTPS default.
    local i
    for i in $(seq 1 360); do
      detect_nifi_url
      nifi_up && break
      sleep 1
    done
    nifi_up || die "NiFi did not answer -- check $NIFI_HOME/logs/nifi-app.log (tried $NIFI_URL)"
  fi
  say "Deploying the flow to NiFi (reuses an existing flow unless --reset)"
  mkdir -p "$RUN_DIR"
  if [ -n "${NIFI_PASSWORD:-}" ]; then
    python3 nifi/deploy_flow.py --url "$NIFI_URL" --user "${NIFI_USER:-admin}" \
      --password "$NIFI_PASSWORD" --start --export "$RUN_DIR/wiki-deletions-flow.json" "$@"
  else
    # A local NiFi with anonymous access needs no password; deploy_flow.py
    # prints a clear error if this instance actually requires a login.
    python3 nifi/deploy_flow.py --url "$NIFI_URL" \
      --start --export "$RUN_DIR/wiki-deletions-flow.json" "$@"
  fi
}

cmd_demo() {
  need_spark; need_java
  local seconds="${1:-60}"
  kafka_up || cmd_kafka
  cmd_topic >/dev/null
  cmd_produce
  say "Running Spark for ${seconds}s -- full output in $RUN_DIR/demo.out"
  mkdir -p "$RUN_DIR"
  rm -rf "$RUN_DIR/checkpoints"   # fresh checkpoint: replay the topic from earliest
  timeout -s TERM "$seconds" ./spark/run_stream.sh --trigger "5 seconds" \
    --watermark "0 seconds" \
    --checkpoint-root "$RUN_DIR/checkpoints" \
    > "$RUN_DIR/demo.out" 2> "$RUN_DIR/demo.err" || true
  for pid in $(pgrep -f "SparkSubmi[t]" 2>/dev/null || true); do kill -TERM "$pid" 2>/dev/null || true; done
  echo
  grep -E "WINDOW|UTC +\||WIKI BIG" "$RUN_DIR/demo.out" | tail -30 || true
  ok "demo finished -- console: $RUN_DIR/demo.out | log: $RUN_DIR/demo.err"
}

cmd_logs() {
  local file="${1:-demo}"
  [ -f "$RUN_DIR/$file.out" ] || die "no log at $RUN_DIR/$file.out (run: ./run.sh demo)"
  tail -n 60 "$RUN_DIR/$file.out"
}

cmd_topics() {
  need_kafka
  kafka_up || die "Kafka is not running -- run: ./run.sh kafka"
  kafka-topics.sh --bootstrap-server "$KAFKA_BROKERS" --list
}

cmd_reset_topic() {
  need_kafka
  kafka_up || die "Kafka is not running -- run: ./run.sh kafka"
  say "Resetting the wiki-deletions topic"
  kafka-topics.sh --bootstrap-server "$KAFKA_BROKERS" --delete --topic wiki-deletions >/dev/null 2>&1 || true
  local i
  for i in $(seq 1 30); do
    kafka-topics.sh --bootstrap-server "$KAFKA_BROKERS" --list 2>/dev/null | grep -qx wiki-deletions || break
    sleep 1
  done
  (cd kafka && BOOTSTRAP="$KAFKA_BROKERS" ./create-topics.sh >/dev/null)
  ok "topic recreated and empty (deletion completed after ~${i}s)"
}

cmd_spark_reset() {
  say "Removing Spark checkpoints"
  rm -rf checkpoints "$RUN_DIR/checkpoints"
  ok "checkpoints removed -- the next stream starts from --starting-offsets"
}

cmd_nifi_admin() {
  need_java
  detect_nifi_url
  nifi_up || die "NiFi is not running -- run: ./run.sh nifi"
  if [ -n "${NIFI_PASSWORD:-}" ]; then
    python3 nifi/deploy_flow.py --url "$NIFI_URL" --user "${NIFI_USER:-admin}" \
      --password "$NIFI_PASSWORD" "$@"
  else
    # Anonymous local NiFi needs no credentials, same as ./run.sh nifi.
    python3 nifi/deploy_flow.py --url "$NIFI_URL" "$@"
  fi
}

cmd_open() {
  local target="${1:-files}"
  detect_nifi_url
  local url
  case "$target" in
    files|links) url="file://$ROOT/website/files.html" ;;
    app|dashboard) url="file://$ROOT/website/index.html" ;;
    nifi) url="${NIFI_URL%/nifi-api}/nifi" ;;
    spark) url="http://localhost:4040" ;;
    github) url="https://github.com/Ahmedbakr78/wikipedia-big-deletions-pipeline" ;;
    *) die "unknown target '$target' -- use: files, app, nifi, spark, github" ;;
  esac
  if have xdg-open; then
    xdg-open "$url" >/dev/null 2>&1 &
    ok "opened $url"
  elif have open; then
    open "$url"
    ok "opened $url"
  else
    ok "$url"
  fi
}

cmd_version() {
  say "Versions"
  [ -n "${JAVA_HOME:-}" ] && ok "Java:   $("$JAVA_HOME/bin/java" -version 2>&1 | head -1)"
  [ -n "${SPARK_HOME:-}" ] && ok "Spark:  $(head -1 "$SPARK_HOME/RELEASE" 2>/dev/null || basename "$SPARK_HOME")"
  [ -n "${KAFKA_HOME:-}" ] && ok "Kafka:  $(kafka-topics.sh --version 2>/dev/null | head -1)"
  [ -n "${NIFI_HOME:-}" ] && ok "NiFi:   $(basename "$NIFI_HOME")"
  ok "Python: $(python3 --version 2>&1)"
  ok "Node:   $(node --version 2>/dev/null || echo 'not installed')"
}

cmd_doctor() {
  say "Doctor"
  detect_java
  if [ -n "${JAVA_HOME:-}" ]; then ok "Java found: $JAVA_HOME"; else warn "Java missing (set JAVA_HOME)"; fi
  if kafka_up; then ok "Kafka broker: $KAFKA_BROKERS"; else warn "Kafka broker not running (./run.sh kafka)"; fi
  detect_nifi_url
  if nifi_up; then ok "NiFi API: $NIFI_URL"; else warn "NiFi not running (./run.sh nifi)"; fi
  if curl -s -o /dev/null -m 3 http://localhost:4040 2>/dev/null; then ok "Spark UI: http://localhost:4040"; else warn "Spark UI not running (start ./run.sh stream)"; fi
  [ -f data/fallback_recentchanges.json ] && ok "fallback data present" || warn "fallback data missing"
  [ -f website/index.html ] && ok "website present" || warn "website missing"
}

cmd_stop() {
  say "Stopping everything this project started"
  local stopped=0
  for pid in $(pgrep -f "SparkSubmi[t]" 2>/dev/null || true); do
    kill -TERM "$pid" 2>/dev/null && { ok "stopped Spark ($pid)"; stopped=1; }
  done
  if [ -n "${NIFI_HOME:-}" ] && [ -x "$NIFI_HOME/bin/nifi.sh" ] && nifi_up; then
    (cd "$NIFI_HOME" && ./bin/nifi.sh stop) >/dev/null 2>&1 && { ok "NiFi stopped"; stopped=1; } || warn "NiFi did not stop cleanly"
  fi
  if pkill -f 'kafka\.tools\.(consumer\.)?ConsoleConsumer' 2>/dev/null; then
    ok "stopped Kafka console consumers"; stopped=1
  fi
  if [ -n "${KAFKA_HOME:-}" ] && kafka_up; then
    "$KAFKA_HOME/bin/kafka-server-stop.sh" >/dev/null 2>&1 && { ok "Kafka stop requested"; stopped=1; } || warn "Kafka did not stop cleanly"
  fi
  [ "$stopped" = "0" ] && ok "nothing was running"
  return 0
}

cmd_website() {
  local port="${1:-8080}"
  say "Serving the dashboard on http://localhost:$port/website/ (Ctrl+C to stop)"
  # The repo root, so the ../docs, ../data ... links on files.html work;
  # loopback only, so nobody else on the network can read it.
  python3 -m http.server "$port" --bind 127.0.0.1 --directory "$ROOT"
}

cmd_share() {
  say "Sharing the dashboard with friends through a Cloudflare tunnel"
  exec ./scripts/share.sh "$@"
}

cmd_stop_app() {
  say "Stopping the dashboard, the tunnel and the bridge"
  ./scripts/stop.sh "$@"
}

cmd_bridge() {
  need_java
  kafka_up || die "Kafka is not running -- run: ./run.sh kafka"
  say "Bridging Kafka topic wiki-deletions to the dashboard (SSE)"
  python3 scripts/live_bridge.py --brokers "$KAFKA_BROKERS" "$@"
}

cmd_status() {
  say "Tool status"
  if [ -n "${JAVA_HOME:-}" ]; then ok "Java:  $JAVA_HOME ($("$JAVA_HOME/bin/java" -version 2>&1 | head -1))"; else warn "Java:  not found"; fi
  if [ -n "${SPARK_HOME:-}" ]; then ok "Spark: $SPARK_HOME"; else warn "Spark: not found"; fi
  if [ -n "${KAFKA_HOME:-}" ]; then ok "Kafka: $KAFKA_HOME"; else warn "Kafka: not found"; fi
  if [ -n "${NIFI_HOME:-}" ]; then ok "NiFi:  $NIFI_HOME"; else warn "NiFi:  not found"; fi
  if kafka_up; then ok "Kafka broker: running ($KAFKA_BROKERS)"; else warn "Kafka broker: not running"; fi
  detect_nifi_url
  if nifi_up; then ok "NiFi API: running ($NIFI_URL)"; else warn "NiFi API: not running"; fi
  local python_version; python_version="$(python3 --version 2>&1)"
  ok "Python: $python_version"
}

cmd_clean() {
  say "Cleaning caches, checkpoints and run logs"
  rm -rf .pytest_cache checkpoints "$RUN_DIR" spark/checkpoints
  find . -name __pycache__ -type d -prune -exec rm -rf {} + 2>/dev/null || true
  ok "clean"
}

cmd_all() { cmd_test; cmd_replay; }

cmd_links() {
  detect_nifi_url
  say "Local links"
  printf '%s\n' \
    "  Dashboard    http://localhost:8080/website/   (./run.sh website)" \
    "  Files page   file://$ROOT/website/files.html" \
    "  Control room file://$ROOT/website/index.html" \
    "  NiFi UI      ${NIFI_URL%/nifi-api}/nifi" \
    "  Spark UI     http://localhost:4040            (while Spark runs)" \
    "  Kafka        $KAFKA_BROKERS (CLI: ./run.sh consume)"
}

cmd_full() {
  say "FULL PIPELINE: Kafka -> topic -> NiFi -> Spark"
  cmd_kafka
  cmd_topic
  if [ -n "${NIFI_HOME:-}" ] || [ -n "${NIFI_PASSWORD:-}" ]; then
    cmd_nifi
  else
    detect_nifi_url
    if nifi_up; then
      cmd_nifi
    else
      warn "NiFi is not running and NIFI_HOME is not set -- skipping the NiFi deploy"
    fi
  fi
  cmd_links
  say "Starting Spark Structured Streaming (Ctrl+C to stop)"
  cmd_stream "$@"
}

usage() {
  cat <<'EOF'
Wikipedia Big Deletions Alert -- run the whole project with one command

Usage: ./run.sh [command]

Commands
  test       Offline test suite (no Java, Kafka, Spark or NiFi needed)
  replay     Run the real Spark job offline on the saved fallback response
  kafka      Start a local Kafka broker (KRaft) if it is not already running
  topic      Create the wiki-deletions topic
  produce    Send the 12 sample alert messages to Kafka
  consume    Print the Kafka topic from the beginning
  topics     List the Kafka topics
  reset-topic  Delete and recreate wiki-deletions (empty)
  stream     Run Spark Structured Streaming against Kafka
             (stream --backup: 2-hour watermark for the fallback file)
  spark-reset  Remove Spark checkpoints (start from scratch)
  demo [s]   Unattended run: produce samples, stream for s seconds, show output
  logs [x]   Show the last demo console (or another .run log file)
  nifi       Deploy the NiFi flow (reuses it; --reset recreates it)
  nifi-status  Show the deployed NiFi flow status
  nifi-stop  Stop the deployed NiFi flow
  website [port]  Serve the dashboard (default http://localhost:8080/website/)
  share [port]   Share it with friends: Cloudflare tunnel + public link
  stop-app [port]  Stop the dashboard, the tunnel and the bridge; free the port
  bridge     Stream the Kafka topic to the dashboard (SSE, port 8765)
  open [x]   Open a local link: files, app, nifi, spark, github
  all        test + replay  (everything that needs no services)
  full       kafka + topic + nifi + stream  (the whole pipeline)
  links      Print every local URL (dashboard, files, NiFi, Spark, Kafka)
  version    Print the tool versions
  doctor     Check the local setup
  status     Show which tools were found and what is running
  stop       Stop Spark, NiFi and Kafka if they are running
  clean      Remove caches, checkpoints and temporary logs

Environment (all optional -- local installs are auto-detected)
  JAVA_HOME, SPARK_HOME, KAFKA_HOME, NIFI_HOME
  KAFKA_BROKERS   default localhost:9092
  NIFI_URL        default https://localhost:8443/nifi-api
  NIFI_USER / NIFI_PASSWORD   only if NiFi requires a login (anonymous is fine)
EOF
}

case "${1:-help}" in
  test)    cmd_test ;;
  replay)  cmd_replay ;;
  kafka)   cmd_kafka ;;
  topic)   cmd_topic ;;
  produce) cmd_produce ;;
  stream)  shift; cmd_stream "$@" ;;
  nifi)    shift; cmd_nifi "$@" ;;
  consume) shift; cmd_consume "$@" ;;
  topics)  cmd_topics ;;
  reset-topic) cmd_reset_topic ;;
  spark-reset) cmd_spark_reset ;;
  demo)    shift; cmd_demo "$@" ;;
  logs)    shift; cmd_logs "$@" ;;
  website) shift; cmd_website "$@" ;;
  share)   shift; cmd_share "$@" ;;
  stop-app) shift; cmd_stop_app "$@" ;;
  bridge)  shift; cmd_bridge "$@" ;;
  open)    shift; cmd_open "$@" ;;
  version) cmd_version ;;
  doctor)  cmd_doctor ;;
  all)     cmd_all ;;
  full)    shift; cmd_full "$@" ;;
  links)   cmd_links ;;
  nifi-status) cmd_nifi_admin --status ;;
  nifi-stop)   cmd_nifi_admin --stop ;;
  status)  cmd_status ;;
  stop)    cmd_stop ;;
  clean)   cmd_clean ;;
  help|-h|--help) usage ;;
  *) die "unknown command '$1' -- run ./run.sh --help" ;;
esac

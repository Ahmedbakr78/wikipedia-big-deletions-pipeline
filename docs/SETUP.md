<!-- احمد ابوبكر حنفى عبدالخالق -->
# Setup

Everything runs locally. No paid service, no account, no API key.

## Versions

| Component | Version | Notes |
|---|---|---|
| Java JDK | 21 | `JAVA_HOME` set (NiFi installation guide) |
| Apache NiFi | 1.28.1 | Runs on JDK 21 |
| Apache Kafka | 3.x or 4.x | One local broker (KRaft mode) |
| Apache Spark | 3.5.1 | `local[*]` mode, Scala 2.12 build |
| Spark Kafka connector | `org.apache.spark:spark-sql-kafka-0-10_2.12:3.5.1` | Must match Spark + Scala |
| Python | 3.10+ | For the PySpark script and the tests |

On Windows, run Kafka through WSL2 (the Kafka scripts are bash scripts).

## 1. Kafka

```bash
# start one broker (see kafka/README.md for the exact KRaft commands)
kafka-server-start.sh config/kraft/server.properties

# create the topic BEFORE running NiFi
cd kafka
./create-topics.sh
```

Verify: `kafka-topics.sh --bootstrap-server localhost:9092 --list` shows
`wiki-deletions`.

## 2. NiFi

```bash
# start NiFi
bin/nifi.sh start
# UI: https://localhost:8443/nifi  (default user/password is printed in logs)
```

Import the flow:

1. `python3 nifi/build_template.py` (regenerates `nifi/wiki-deletions-flow.xml`)
2. NiFi UI -> **Upload Template** -> pick the XML.
3. Drag the template onto the canvas, start the processors.

Optional fallback: copy `data/fallback_recentchanges.json` into a `fallback/`
folder next to the NiFi installation (the `GetFile` processor reads `./fallback`).

## 3. Spark

```bash
cd spark
./run_stream.sh                       # streaming from Kafka
./run_stream.sh --replay ../data/fallback_recentchanges.json   # offline
```

`run_stream.sh` is the full command:

```bash
spark-submit --master 'local[*]' \
  --packages org.apache.spark:spark-sql-kafka-0-10_2.12:3.5.1 \
  wiki_deletions_stream.py
```

If your Spark is built for Scala 2.13 use `_2.13`, and keep the Spark version
identical to the installed one.

## 4. Tests (no Java needed)

```bash
pip install -r requirements-dev.txt   # pytest
python3 -m pytest tests -q            # 114 tests: rules, fallback counts, NiFi XML, Spark contracts, website
./scripts/verify_all.sh              # all offline checks
```

## 5. Website

Open `website/index.html` in a browser (or `python3 -m http.server` inside
`website/`). No build step, no network.

## Run order (the demo recipe)

1. Kafka broker up -> topic created.
2. NiFi flow started (live or fallback) -> check with `kafka/consume.sh`.
3. Spark job started -> watch the console.
4. Make an edit on Wikipedia (or feed the fallback) -> see the alert.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `JAVA_HOME is not set` | JDK missing | install JDK 21, export `JAVA_HOME` |
| Spark: `NoSuchMethodError` / `ClassNotFoundException` | connector version mismatch | use the exact Spark + Scala versions |
| `kafka-topics.sh: command not found` | Kafka `bin/` not on PATH | `export PATH=$PATH:/path/to/kafka/bin` |
| NiFi cannot publish | broker not running / wrong broker address | check `localhost:9092`, start Kafka first |
| Spark prints nothing | no new offsets, `startingOffsets=latest` | use `--starting-offsets earliest` |
| Windows: Kafka script fails | it is a bash script | use WSL2 |

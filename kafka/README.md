<!-- احمد ابوبكر حنفى عبدالخالق -->
# Kafka stage

One local broker, one topic for the project: **`wiki-deletions`**.

## 1. Start the broker (KRaft mode, no ZooKeeper)

From your Kafka installation (version 3.x or 4.x):

```bash
# Kafka 3.x (KRaft)
bin/kafka-storage.sh random-uuid > /tmp/kraft-id
bin/kafka-storage.sh format -t "$(cat /tmp/kraft-id)" -c config/kraft/server.properties
bin/kafka-server-start.sh config/kraft/server.properties

# Kafka 4.x
bin/kafka-storage.sh format --standalone -t "$(bin/kafka-storage.sh random-uuid)" \
  -c config/server.properties
bin/kafka-server-start.sh config/server.properties
```

On Windows, run all of this inside WSL2 as the assignment notes.

## 2. Create the topic (before running the NiFi flow)

```bash
./create-topics.sh
# or the raw command:
kafka-topics.sh --bootstrap-server localhost:9092 \
  --create --topic wiki-deletions --partitions 3 --replication-factor 1
```

Verify:

```bash
kafka-topics.sh --bootstrap-server localhost:9092 --describe --topic wiki-deletions
kafka-topics.sh --bootstrap-server localhost:9092 --list
```

`create-topics.sh` is idempotent: it skips the topic if it already exists.

## 3. Watch what NiFi publishes (the Kafka test)

```bash
./consume.sh            # from the beginning, pretty-printed
./consume.sh -n 12      # stop after 12 messages
FROM=latest ./consume.sh
RAW=1 ./consume.sh      # raw one-message-per-line output
```

Each message is **one JSON record**, e.g.:

```json
{"title":"Cloud computing","user_key":"78c4732351a111a7af556153fe4faedf7a2fd7ec0134d52465270d3a37aa66d5","oldlen":"48210","newlen":"41500",
 "delta":"-6710","revid":"1390300001","eventtime":"2026-12-08T21:40:00Z","reason":"big-deletion"}
```

(NiFi attributes are strings, so Spark's explicit schema declares the numbers as
strings and casts them after `from_json`.)

## 4. Send sample messages without NiFi

Useful before the NiFi flow exists, or to demo Spark alone:

```bash
./produce-sample.sh
./consume.sh -n 12
```

`sample-messages.jsonl` contains 12 hand-made alerts across 3 five-minute
windows, matching the wire schema in `spark/wiki_deletions_stream.py`.

## Useful commands

| Goal | Command |
|---|---|
| List topics | `kafka-topics.sh --bootstrap-server localhost:9092 --list` |
| Describe topic | `kafka-topics.sh --bootstrap-server localhost:9092 --describe --topic wiki-deletions` |
| Consumer group lag | `kafka-consumer-groups.sh --bootstrap-server localhost:9092 --describe --group <group>` |
| Delete the topic (reset demo) | `kafka-topics.sh --bootstrap-server localhost:9092 --delete --topic wiki-deletions` |
| Reset Spark instead | stop the query and delete the `checkpoints/` folder |

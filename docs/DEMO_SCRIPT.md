<!-- احمد ابوبكر حنفى عبدالخالق -->
# Demo script

A 5-minute live demo, in order. Every command is copy-paste ready.

## 0. Before the room arrives

```bash
# tools on PATH (adjust to your machine)
export JAVA_HOME=/path/to/jdk-21
export SPARK_HOME=/path/to/spark-3.5.1-bin-hadoop3
export PATH="$JAVA_HOME/bin:/path/to/kafka/bin:$SPARK_HOME/bin:$PATH"
```

- Kafka broker running, NiFi running with the flow imported, Spark ready.
- Topic emptied or Spark checkpoints deleted for a clean start.
- Browser open: `website/index.html` (the control room) + the NiFi canvas.

## 1. The source (30 s)

Show the API URL in a browser:

```
https://en.wikipedia.org/w/api.php?action=query&list=recentchanges&rcprop=title|ids|sizes|timestamp|user&rclimit=500&rcnamespace=0&format=json
```

> "Free public API, no key. Each record has title, sizes and a timestamp --
> we never touch the user handle beyond counting distinct editors."

## 2. Kafka (30 s)

```bash
cd kafka
./create-topics.sh                     # topic wiki-deletions
./consume.sh                           # leave this running in a second terminal
```

## 3. NiFi (60 s)

- Start `GetFile` (fallback) or `InvokeHTTP` (live).
- Show the queues: source -> filter -> alerts vs unmatched.
- Show `RouteOnAttribute` properties: `alerts = delta <= -5000 OR blanked OR mass removal`.
- Back in the terminal the console consumer prints JSON records.

> "One JSON record per message. The fallback replaces only the live call --
> everything after SplitJson is identical."

## 4. Spark (90 s)

From the repo root (after `cd ..`), so `./run.sh spark-reset` clears the same
checkpoints:

```bash
./run.sh stream --trigger "5 seconds" --watermark "10 minutes"
```

**Feeding the fallback file? Use the backup mode** (2-hour watermark):

```bash
./run.sh stream --backup
```

NiFi publishes the file newest-first over several micro-batches, so the
10-minute live watermark would silently drop the older alerts. Before feeding
the file, stop `InvokeHTTP`, wait 15 s, then `./run.sh reset-topic` and
`./run.sh spark-reset`: one live alert dated today makes the whole file late.

Then, in Kafka:

```bash
# advance event time so windows close (a demo producer, not the data source)
echo '{"title":"Demo page","user_key":"8c4bf549f212087bc538ef6601e0edecb8010c35ac3abe2fd2f08a8efb3027e2","oldlen":"9000","newlen":"1000","delta":"-8000","revid":"1","eventtime":"'"$(date -u -v+20M +%Y-%m-%dT%H:%M:%SZ)"'","reason":"big-deletion"}' \
  | kafka-console-producer.sh --bootstrap-server localhost:9092 --topic wiki-deletions
```

(`date -v+20M` is the macOS form; on Linux use `date -u -d '+20 min' ...`.)

Watch the console print the window ranking and the window summary.

> "Append mode: a window prints once, after the watermark passes its end.
> Five-minute tumbling windows, per page and per window aggregates."

## 5. Restart test (45 s)

- Stop the Spark query and NiFi, restart both with the same `checkpoints/`.
- `GetFile` / `InvokeHTTP` can deliver an edit twice; Spark counts it once
  (de-duplication on `revid`).
- Note the batch number continues (it does not restart at 0).
- Explain duplicates: "at-least-once printing -- a batch printed but not
  committed can print again; the aggregate itself is recomputed correctly."

## 6. Back-pressure (30 s)

- Stop `AttributesToJSON` **and** `PublishKafka_2_6`.
- Set the `RouteOnAttribute -> AttributesToJSON` connection threshold to 10.
- Start the source: the queue fills to 10, turns red, and NiFi stops
  scheduling upstream.
- To restore: keep `AttributesToJSON` **stopped** (NiFi refuses to edit a
  connection while its destination runs), set the threshold back to 10000,
  then start both processors.

## 7. The dashboard (rest of the time)

Open `website/index.html`:

- Overview: rules and the playground (try `oldlen=3000, newlen=600`).
- Live pipeline: Start (fast) -> kept vs dropped, windows, console.
- Alerts: search, filter, export JSON/CSV.
- Account: theme light/dark/system, accent, threshold slider, silent reload.
- Resize the window to phone width: sidebar becomes a drawer.

> "Same rules in three places: NiFi before Kafka, Spark defensively after it,
> and this dashboard -- the tests prove they agree."

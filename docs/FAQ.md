<!-- احمد ابوبكر حنفى عبدالخالق -->
# FAQ

Questions asked in reviews, in the presentation, and while reading the code.

## The assignment

**What is the topic?**
Selected Topic 7 -- a real-time data pipeline project: NiFi -> Kafka -> Spark
Structured Streaming, with a Wikipedia recent-changes source.

**Which rule was given, and which are yours?**
The assignment rule is the absolute threshold: an edit removing at least
5 000 bytes. Two rules are our own: `page-blanked` (newlen = 0) and
`mass-removal` (>= 80 % removed and >= 2 000 B).

**Where is each required stage?**
Ingest/filter in `nifi/`, transport in `kafka/`, process in `spark/`, present
in the console and `website/`. Each has its own README.

## Design

**Why filter in NiFi instead of Spark?**
Kafka should carry only the records someone needs. Filtering early keeps the
topic small and downstream cheap. Spark re-checks anyway -- defence in depth,
not duplication for its own sake.

**Why not use a database?**
There is no query that needs one. Kafka is the durable buffer, Spark's state
store holds the windows, and checkpoints are files. Adding a database would add
a failure mode without adding a capability.

**Why one topic and not one per stage?**
The assignment requires one topic per project. A single `wiki-deletions` topic
is also the right boundary: everything before it is filtering, everything after
it is processing.

**Why three partitions with one broker?**
Partitions are the unit of parallelism and retention; three leaves room for
more consumers later and costs nothing locally. Replication stays at 1 because
there is one broker.

**Why a fallback branch?**
The demo must survive no internet, an API change or a rate limit. `GetFile`
feeds the *same* `SplitJson`, so only the live HTTP call is replaced -- the rest
of the flow is the real one.

**Why is the fallback 159 998 records?**
It is a real recent-changes slice from three merged live API walks (29 h 33 min
of Wikipedia edits, no overlap): every alert-worthy edit and near-miss removal
plus thousands of sampled normal edits. That keeps the file representative
(50.6 MB) while preserving the real mix of alerts and ordinary edits. Every
record is real; only the editor handles are pseudonymised.

## The rules

**What is the difference between the three rules?**
See [Alert rules](../README.md#alert-rules). In short: absolute size, emptied
page, and proportional loss -- each with a concrete example.

**Why is exactly -5000 kept?**
The assignment says "5 000 bytes or more", so the comparison is `<=`. The
boundary is pinned by a test: `-5000` keeps, `-4999` drops.

**What happens when two rules match?**
Priority decides: `big-deletion` > `page-blanked` > `mass-removal`. Exactly one
reason is reported.

**How do you know the three implementations agree?**
`tests/test_rules.py` pins the Python behaviour, and `tests/test_website.py`
executes the JavaScript rules with Node and compares them with Python on every
demo record and the hand-checked sample.

## Spark

**What is a watermark, and why 10 minutes?**
It bounds how late an event may arrive. A window is printed once the watermark
passes its end. Ten minutes is twice the window, so normal API jitter and
out-of-order arrivals still land in the right window.

**Why `append` and not `update`?**
`update` prints a window many times with partial results. `append` prints it
once, final.

**What happens on restart?**
Checkpoints store offsets and window state; the query resumes at the same
batch (verified: batch 5, not 0). Printing is at-least-once, so a batch printed
but not committed can print again -- the aggregate itself stays correct.

**Why is `delta` recomputed in Spark if NiFi already computed it?**
A producer bug or a hand-written message can carry a wrong `delta`. One line of
defensive code keeps the console honest. The same reason Spark re-checks the
rules.

**Why hash the editor handle?**
We only need distinct counts. A one-way key gives the count without keeping
anything identifiable, and the handle is dropped before aggregation output.

**Why three checkpoints?**
Each streaming query has its own checkpoint directory: `pages`, `totals` and
`editors`. Sharing one between queries is an error.

**What is the trigger, and why 10 seconds?**
The micro-batch interval. 10 seconds balances latency and overhead; it is a CLI
option, so a demo can use 5 seconds or even less.

## NiFi

**How many processors are there?**
11 processors, 10 connections. Two are `LogAttribute`: normal (dropped) and
errors (dead letter).

**Why two `UpdateAttribute` processors?**
Expression language cannot see attributes created by the same processor.
`delta` and helper booleans are computed first; `reason` and routing in the
second stage.

**What happens to errors?**
Every failure relationship is connected to `LogAttribute - errors`. Nothing is
auto-terminated silently.

**What is back-pressure, and how was it tested?**
A queue threshold (10) with the downstream stopped: NiFi stops scheduling
upstream instead of dropping data. Measured: exactly 10 queued flowfiles,
`back_pressured: true`.

## Operations

**What are the ports?**
NiFi UI/API `https://localhost:8443/nifi`; Kafka `localhost:9092`; the website
`http://localhost:8080` when served (`python3 -m http.server`), or just open the
file.

**What are the versions?**
JDK 21, NiFi 1.28.1, Kafka 3.x/4.x (evidence used 3.9.1), Spark 3.5.1 (Scala
2.12), Python 3.10+.

**How do I run only the offline part?**
`./run.sh all` (tests + Spark replay) or `python3 -m pytest tests -q` for the
pure-Python suite.

**What if Spark says `NoSuchMethodError`?**
Connector version mismatch: use exactly
`org.apache.spark:spark-sql-kafka-0-10_2.12:3.5.1` with Spark 3.5.1.

**What if no window is ever printed?**
With `startingOffsets=latest` and no new data nothing arrives; use
`--starting-offsets earliest` to replay, or feed the topic.

## Privacy

**Does this identify vandals?**
No. It counts distinct editors per window; it never names, groups or ranks
people. The output is aggregates.

**What is stored?**
Titles, sizes, timestamps and revision ids. Handles are hashed for counting and
dropped; the fallback is pre-anonymised. Details in
[`ETHICS.md`](ETHICS.md).

**Is the website sending anything?**
No. It loads no external assets and makes no network requests at all. Settings
live in `localStorage`.

#!/usr/bin/env python3
# احمد ابوبكر حنفى عبدالخالق
"""Generate ``wiki-deletions-flow.xml`` -- a NiFi 1.28.1 template.

Why generate instead of hand-editing the XML?
--------------------------------------------
A NiFi template is a lot of boilerplate (processor descriptors, connections,
auto-terminated relationships). Keeping the *spec* in Python means the flow
can be reviewed as a short table, regenerated deterministically (UUIDs are
stable via ``uuid5``) and checked by ``tests/test_flow_template.py``.

The generated template is imported in NiFi with ``Upload Template`` (top bar)
and instantiated on the canvas.

Usage::

    python3 build_template.py            # writes wiki-deletions-flow.xml
    python3 build_template.py --check    # fails if the XML is out of date
"""

from __future__ import annotations

import argparse
import sys
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from xml.sax.saxutils import escape

HERE = Path(__file__).resolve().parent
OUTPUT = HERE / "wiki-deletions-flow.xml"

FLOW_NAME = "Wiki Big Deletions Alert (Kafka -> Spark)"
FLOW_DESCRIPTION = (
    "Project 7: ingest Wikipedia recent changes (live API or saved fallback), "
    "filter big deletions in NiFi, publish one JSON record per message to the "
    "Kafka topic wiki-deletions and let Spark Structured Streaming aggregate it."
)

API_URL = (
    "https://en.wikipedia.org/w/api.php"
    "?action=query&list=recentchanges"
    "&rcprop=title%7Cids%7Csizes%7Ctimestamp%7Cuser"
    "&rclimit=500&rcnamespace=0&format=json"
)
USER_AGENT = "WikiDeletionsPipeline/1.0 (course project; privacy-first)"

TOPIC = "wiki-deletions"
BROKERS = "localhost:9092"
THRESHOLD = 5000
MASS_RATIO_PERCENT = 80
MASS_MIN_BYTES = 2000

# Helper attributes are computed first so every EL expression is short and
# independently testable. Every number comes from the constants above, so
# changing THRESHOLD or MASS_MIN_BYTES can never leave the flow out of date.
#   blanked      = newlen == 0 and something was removed
#   massRatio    = newlen*100 <= oldlen*20   (at least 80 % removed)
#   massRemoval  = massRatio and delta <= -2000
#   alerts       = assignment rule OR blanked OR massRemoval
# `delta` is created in the same UpdateAttribute as `blanked`, and EL only
# sees incoming attributes -- so blanked compares newlen with oldlen directly.
BLANKED_EXPR = "${newlen:equals(0):and(${newlen:lt(${oldlen})})}"
MASS_RATIO_EXPR = f"${{newlen:multiply(100):le(${{oldlen:multiply({100 - MASS_RATIO_PERCENT})}})}}"
MASS_REMOVAL_EXPR = f"${{massRatio:and(${{delta:le(-{MASS_MIN_BYTES})}})}}"
ALERTS_EXPR = f"${{delta:le(-{THRESHOLD}):or(${{massRemoval}}):or(${{blanked}})}}"

# Same priority order as spark/wiki_deletions_lib.py: big > blanked > mass.
REASON_EXPR = (
    f"${{delta:le(-{THRESHOLD}):ifElse('big-deletion', "
    "${blanked:ifElse('page-blanked', 'mass-removal')})}"
)

JSON_ATTRIBUTES = "title,user_key,oldlen,newlen,delta,revid,eventtime,reason"


@dataclass
class Processor:
    key: str
    name: str
    cls: str
    x: int
    y: int
    scheduling: str = "0 sec"
    strategy: str = "EVENT_DRIVEN"
    properties: dict[str, str] = field(default_factory=dict)
    auto_terminate: tuple[str, ...] = ()
    comment: str = ""


@dataclass
class Connection:
    source: str
    relationship: str
    destination: str
    name: str = ""
    threshold: str = "10000"


PROCESSORS: list[Processor] = [
    Processor(
        key="live", name="InvokeHTTP - live source",
        cls="org.apache.nifi.processors.standard.InvokeHTTP",
        x=0, y=0, scheduling="60 sec", strategy="TIMER_DRIVEN",
        properties={
            "HTTP Method": "GET",
            "Remote URL": API_URL,
            "Useragent": USER_AGENT,
            "Connection Timeout": "10 secs",
            "Read Timeout": "30 secs",
        },
        auto_terminate=("Original",),
        comment=(
            "Live public source. Polls the MediaWiki recent-changes API every "
            "minute. Response goes to SplitJson; Retry/No Retry/Failure go to "
            "the error log so an outage is visible instead of silent."
        ),
    ),
    Processor(
        key="fallback", name="GetFile - saved fallback",
        cls="org.apache.nifi.processors.standard.GetFile",
        x=0, y=260, scheduling="30 sec", strategy="TIMER_DRIVEN",
        properties={
            "Input Directory": "./fallback",
            "File Filter": "fallback_recentchanges\\.json",
            "Keep Source File": "false",
        },
        comment=(
            "Fallback: the same MediaWiki response saved to disk. It replaces "
            "ONLY the live call -- everything downstream is identical. Drop "
            "data/fallback_recentchanges.json into ./fallback to use it."
        ),
    ),
    Processor(
        key="split", name="SplitJson - one record per flowfile",
        cls="org.apache.nifi.processors.standard.SplitJson",
        x=320, y=110,
        properties={
            "JsonPath Expression": "$.query.recentchanges[*]",
            "Null Value Representation": "empty string",
        },
        auto_terminate=("original",),
        comment="Turns the API response into one flowfile per recent change. A malformed response goes to the error log.",
    ),
    Processor(
        key="json", name="EvaluateJsonPath - record fields",
        cls="org.apache.nifi.processors.standard.EvaluateJsonPath",
        x=640, y=110,
        properties={
            "Destination": "flowfile-attribute",
            "Return Type": "auto-detect",
            "title": "$.title",
            "oldlen": "$.oldlen",
            "newlen": "$.newlen",
            "user": "$.user",
            "revid": "$.revid",
            "eventtime": "$.timestamp",
        },
        auto_terminate=(),
        comment="Extracts the public fields we need as flowfile attributes. Unparseable records go to the error log.",
    ),
    Processor(
        key="compute", name="UpdateAttribute - delta & helpers",
        cls="org.apache.nifi.processors.attributes.UpdateAttribute",
        x=960, y=110,
        properties={
            "delta": "${newlen:minus(${oldlen})}",
            "blanked": BLANKED_EXPR,
            "massRatio": MASS_RATIO_EXPR,
            # One-way key: the handle itself must never reach Kafka. Spark
            # only needs a stable key to count distinct editors per window.
            "user_key": "${user:hash('SHA-256')}",
        },
        comment=(
            "delta = newlen - oldlen (the assignment formula). "
            "user_key is the SHA-256 of the handle, so Kafka carries no handle. "
            "blanked and massRatio are helper booleans for the next stage. "
            "One processor cannot reference its own new attributes, hence two."
        ),
    ),
    Processor(
        key="classify", name="UpdateAttribute - classify",
        cls="org.apache.nifi.processors.attributes.UpdateAttribute",
        x=1200, y=110,
        properties={
            "massRemoval": MASS_REMOVAL_EXPR,
            "reason": REASON_EXPR,
        },
        comment=(
            "Second stage: massRemoval and reason use the attributes created "
            "by the previous processor (EL only sees incoming attributes)."
        ),
    ),
    Processor(
        key="route", name="RouteOnAttribute - filter",
        cls="org.apache.nifi.processors.standard.RouteOnAttribute",
        x=1440, y=110,
        properties={
            "Routing Strategy": "Route to Property name",
            "alerts": ALERTS_EXPR,
            "invalid": "${oldlen:isEmpty():or(${newlen:isEmpty()})}",
        },
        comment=(
            f"alerts = delta <= -{THRESHOLD} B (assignment rule) OR page blanked "
            f"OR >= {MASS_RATIO_PERCENT}% removed and >= {MASS_MIN_BYTES} B "
            "(own rules). invalid = a record without sizes goes to the error log; "
            "unmatched records are the normal path."
        ),
    ),
    Processor(
        key="tojson", name="AttributesToJSON - one JSON record",
        cls="org.apache.nifi.processors.standard.AttributesToJSON",
        x=1680, y=0,
        properties={
            "Attributes List": JSON_ATTRIBUTES,
            "Destination": "flowfile-content",
            "Include Core Attributes": "false",
        },
        auto_terminate=(),
        comment="One JSON object per Kafka message -- exactly what Spark parses. A serialisation failure goes to the error log.",
    ),
    Processor(
        key="kafka", name="PublishKafka_2_6 - wiki-deletions",
        cls="org.apache.nifi.processors.kafka.pubsub.PublishKafka_2_6",
        x=1950, y=120,
        properties={
            # NiFi 1.28's Kafka processors take the native Kafka client
            # property names, not the old "Kafka Brokers"/"Topic Name" labels.
            "bootstrap.servers": BROKERS,
            "topic": TOPIC,
            "use-transactions": "false",
            "acks": "all",
        },
        auto_terminate=("success",),
        comment="Publishes the filtered alerts to the Kafka topic (acks=all). A publish failure goes to the error log.",
    ),
    Processor(
        key="log-normal", name="LogAttribute - normal (dropped)",
        cls="org.apache.nifi.processors.standard.LogAttribute",
        x=1700, y=300,
        properties={"Log Level": "debug", "Log Payload": "false"},
        auto_terminate=("success",),
        comment="Records that did not match any alert rule. Count them to show kept vs dropped.",
    ),
    Processor(
        key="log-errors", name="LogAttribute - errors",
        cls="org.apache.nifi.processors.standard.LogAttribute",
        x=2200, y=300,
        properties={"Log Level": "warn", "Log Payload": "true"},
        auto_terminate=("success",),
        comment="Kafka publish failures end here so the error is visible in the logs and provenance.",
    ),
]

CONNECTIONS: list[Connection] = [
    Connection("live", "Response", "split", "API response"),
    Connection("live", "Retry", "log-errors", "source retry"),
    Connection("live", "No Retry", "log-errors", "source no retry"),
    Connection("live", "Failure", "log-errors", "source failure"),
    Connection("fallback", "success", "split", "fallback response"),
    Connection("split", "split", "json"),
    Connection("split", "failure", "log-errors", "split failure"),
    Connection("json", "matched", "compute"),
    Connection("json", "unmatched", "log-errors", "json unmatched"),
    Connection("json", "failure", "log-errors", "json failure"),
    Connection("compute", "success", "classify"),
    Connection("classify", "success", "route"),
    Connection("route", "alerts", "tojson"),
    Connection("route", "invalid", "log-errors", "missing sizes"),
    Connection("route", "unmatched", "log-normal"),
    Connection("tojson", "success", "kafka"),
    Connection("tojson", "failure", "log-errors", "tojson failure"),
    Connection("kafka", "failure", "log-errors"),
]


def stable_id(key: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"wiki-deletions-nifi/{key}"))


def validate_el(value: str) -> None:
    """Every ``${...}`` in a property value must be balanced."""
    depth = 0
    for index, char in enumerate(value):
        if char == "{":
            depth += 1
            if depth == 1 and (index == 0 or value[index - 1] != "$"):
                raise ValueError(f"'{{' not preceded by '$' in {value!r}")
        elif char == "}":
            depth -= 1
            if depth < 0:
                raise ValueError(f"unbalanced '}}' in {value!r}")
    if depth:
        raise ValueError(f"unclosed expression in {value!r}")


def render_processor(p: Processor) -> str:
    props = "\n".join(
        f"                    <entry>\n                        <key>{escape(k)}</key>\n"
        f"                        <value>{escape(v)}</value>\n                    </entry>"
        for k, v in p.properties.items()
    )
    auto = "".join(
        f"\n                    <relationship>{r}</relationship>" for r in p.auto_terminate
    )
    comment = f"<comment>{escape(p.comment)}</comment>" if p.comment else "<comment/>"
    return f"""            <processor>
                <id>{stable_id(p.key)}</id>
                <name>{escape(p.name)}</name>
                <position x="{p.x}" y="{p.y}"/>
                <style/>
                <comment>{comment}</comment>
                <class>{p.cls}</class>
                <maxConcurrentTasks>1</maxConcurrentTasks>
                <schedulingPeriod>{p.scheduling}</schedulingPeriod>
                <schedulingStrategy>{p.strategy}</schedulingStrategy>
                <penaltyDuration>30 sec</penaltyDuration>
                <yieldDuration>1 sec</yieldDuration>
                <bulletinLevel>WARN</bulletinLevel>
                <runDurationMillis>0</runDurationMillis>
                <concurrentlySchedulableTaskCount>1</concurrentlySchedulableTaskCount>
                <autoTerminatedRelationships>{auto}
                </autoTerminatedRelationships>
                <properties>
{props}
                </properties>
            </processor>"""


def render_connection(c: Connection, index: int) -> str:
    return f"""            <connection>
                <id>{stable_id(c.source + '-' + c.relationship + '-' + c.destination)}</id>
                <name>{escape(c.name)}</name>
                <sourceId>{stable_id(c.source)}</sourceId>
                <sourceRelationship>{escape(c.relationship)}</sourceRelationship>
                <destinationId>{stable_id(c.destination)}</destinationId>
                <maxQueueDataSize>1073741824</maxQueueDataSize>
                <maxQueueCount>{c.threshold}</maxQueueCount>
                <backPressureDataSizeThreshold>1 GB</backPressureDataSizeThreshold>
                <backPressureObjectThreshold>{c.threshold}</backPressureObjectThreshold>
                <flowFileExpiration>0 sec</flowFileExpiration>
                <prioritizers/>
                <bends/>
                <labelIndex>{index}</labelIndex>
                <zIndex>0</zIndex>
            </connection>"""


def render() -> str:
    for processor in PROCESSORS:
        for key, value in processor.properties.items():
            if "${" in value:
                validate_el(value)
    processors = "\n".join(render_processor(p) for p in PROCESSORS)
    connections = "\n".join(render_connection(c, i) for i, c in enumerate(CONNECTIONS))
    return f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<!-- احمد ابوبكر حنفى عبدالخالق -->
<template>
    <name>{escape(FLOW_NAME)}</name>
    <description>{escape(FLOW_DESCRIPTION)}</description>
    <timestamp>2026-12-08T00:00:00Z</timestamp>
    <snippet>
        <processGroups/>
        <processors>
{processors}
        </processors>
        <connections>
{connections}
        </connections>
        <labels/>
        <funnels/>
    </snippet>
</template>
"""


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Generate the NiFi template XML.")
    parser.add_argument("--check", action="store_true", help="fail if the file is out of date")
    args = parser.parse_args(argv)
    xml = render()
    if args.check:
        if not OUTPUT.exists() or OUTPUT.read_text() != xml:
            print(f"{OUTPUT} is out of date -- run python3 build_template.py", file=sys.stderr)
            return 1
        print(f"{OUTPUT} is up to date")
        return 0
    OUTPUT.write_text(xml)
    print(f"wrote {OUTPUT} ({len(PROCESSORS)} processors, {len(CONNECTIONS)} connections)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

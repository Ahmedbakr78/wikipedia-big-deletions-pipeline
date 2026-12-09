# احمد ابوبكر حنفى عبدالخالق
"""Contract tests for the NiFi template.

They do not need NiFi: they assert that the generated template contains the
processors, the EL filter rules and the wiring the docs promise, and that the
committed XML is exactly what ``build_template.py`` generates.
"""

from __future__ import annotations

import importlib.util
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
NIFI = ROOT / "nifi"


def load_builder():
    spec = importlib.util.spec_from_file_location("build_template", NIFI / "build_template.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["build_template"] = module
    spec.loader.exec_module(module)
    return module


BUILDER = load_builder()
TREE = ET.parse(NIFI / "wiki-deletions-flow.xml")
ROOT_EL = TREE.getroot()
PROCESSORS = ROOT_EL.findall(".//snippet/processors/processor")
BY_NAME = {p.findtext("name"): p for p in PROCESSORS}
CONNECTIONS = ROOT_EL.findall(".//snippet/connections/connection")


def processor(name_start: str):
    for name, proc in BY_NAME.items():
        if name.startswith(name_start):
            return proc
    raise AssertionError(f"no processor starting with {name_start!r}: {list(BY_NAME)}")


def props(proc) -> dict[str, str]:
    return {e.findtext("key"): e.findtext("value") or "" for e in proc.findall(".//properties/entry")}


def test_committed_xml_is_up_to_date():
    assert BUILDER.OUTPUT.read_text() == BUILDER.render(), (
        "nifi/wiki-deletions-flow.xml is stale -- run: python3 nifi/build_template.py"
    )


def test_template_is_well_formed_and_named():
    assert ROOT_EL.tag == "template"
    assert ROOT_EL.findtext("name")
    assert ROOT_EL.findtext("description")


def test_expected_processors_exist():
    expected = [
        "InvokeHTTP", "GetFile", "SplitJson", "EvaluateJsonPath",
        "UpdateAttribute", "RouteOnAttribute", "AttributesToJSON",
        "PublishKafka_2_6", "LogAttribute",
    ]
    for name in expected:
        processor(name)  # raises if missing


def test_every_connection_endpoint_resolves():
    ids = {p.findtext("id") for p in PROCESSORS}
    for connection in CONNECTIONS:
        assert connection.findtext("sourceId") in ids
        assert connection.findtext("destinationId") in ids


def test_live_and_fallback_feed_the_same_splitjson():
    split_id = processor("SplitJson").findtext("id")
    sources = {
        c.findtext("sourceId")
        for c in CONNECTIONS
        if c.findtext("destinationId") == split_id
    }
    assert processor("InvokeHTTP").findtext("id") in sources
    assert processor("GetFile").findtext("id") in sources, "fallback must replace only the live call"


def test_filter_uses_the_assignment_formula():
    compute = props(processor("UpdateAttribute"))
    assert compute["delta"] == "${newlen:minus(${oldlen})}"
    assert "blanked" in compute and "massRatio" in compute
    # the handle is hashed here, so Kafka never carries it
    assert compute["user_key"] == "${user:hash('SHA-256')}"
    route = props(processor("RouteOnAttribute"))
    assert "alerts" in route
    assert "delta:le(-5000)" in route["alerts"], "assignment rule must be the absolute threshold"


def test_own_rules_are_exclusive_via_helper_attributes():
    route = props(processor("RouteOnAttribute"))["alerts"]
    # one single expression: a matching record is routed exactly once
    assert route.count(":or(") == 2
    computes = [props(p) for p in PROCESSORS if p.findtext("class") == "org.apache.nifi.processors.attributes.UpdateAttribute"]
    assert len(computes) == 2, "helpers need two UpdateAttribute stages (EL sees incoming attributes only)"
    first, second = computes
    assert "newlen:equals(0)" in first["blanked"]
    assert "multiply(100)" in first["massRatio"]
    assert "massRatio" in second["massRemoval"]
    assert "blanked" in second["reason"]


def test_kafka_processor_targets_the_project_topic():
    kafka = props(processor("PublishKafka_2_6"))
    assert kafka["topic"] == "wiki-deletions"
    assert kafka["bootstrap.servers"] == "localhost:9092"
    assert kafka["use-transactions"] == "false"


def test_one_json_record_per_message():
    tojson = props(processor("AttributesToJSON"))
    assert tojson["Destination"] == "flowfile-content"
    for field in ("title", "oldlen", "newlen", "delta", "revid", "eventtime"):
        assert field in tojson["Attributes List"]
    assert "user_key" in tojson["Attributes List"]
    assert "user" not in tojson["Attributes List"].split(","), "the handle must not be published"
    split = props(processor("SplitJson"))
    assert split["JsonPath Expression"] == "$.query.recentchanges[*]"


def test_source_is_the_public_api_with_a_descriptive_user_agent():
    http = props(processor("InvokeHTTP"))
    assert "en.wikipedia.org/w/api.php" in http["Remote URL"]
    assert "recentchanges" in http["Remote URL"]
    assert "WikiDeletionsPipeline" in http["Useragent"]


def test_backpressure_threshold_is_configurable_on_connections():
    # every connection carries an object threshold -- the back-pressure test
    # lowers one of these in the UI
    for connection in CONNECTIONS:
        assert int(connection.findtext("backPressureObjectThreshold")) > 0


def test_no_controller_services_needed():
    # Project 7 uses no DetectDuplicate / WebSocket processors, so no
    # controller services are required (documented in nifi/README.md).
    classes = " ".join(p.findtext("class") for p in PROCESSORS)
    for service_consumer in ("DetectDuplicate", "ListenWebSocket", "ConsumeMQTT"):
        assert service_consumer not in classes


@pytest.mark.parametrize(
    "expr",
    [
        BUILDER.BLANKED_EXPR,
        BUILDER.MASS_RATIO_EXPR,
        BUILDER.MASS_REMOVAL_EXPR,
        BUILDER.ALERTS_EXPR,
        BUILDER.REASON_EXPR,
    ],
)
def test_el_expressions_are_balanced(expr):
    BUILDER.validate_el(expr)

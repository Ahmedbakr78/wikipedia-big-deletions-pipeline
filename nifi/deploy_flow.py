#!/usr/bin/env python3
# احمد ابوبكر حنفى عبدالخالق
"""Deploy the NiFi flow to a running NiFi -- standard library only.

Two modes:

``api`` (default)
    Build the flow through the REST API from the same spec that generates the
    template XML (``nifi/build_template.py``), inside a dedicated process group.
    Optionally export the result as a flow definition JSON.

``template``
    Upload ``wiki-deletions-flow.xml`` as a NiFi template and instantiate it.

Usage::

    python3 deploy_flow.py --user admin --password 'secret' --start
    python3 deploy_flow.py --user admin --password 'secret' --start --export flow.json
    python3 deploy_flow.py --mode template --user admin --password 'secret'

Environment: NIFI_PASSWORD, NIFI_USER, NIFI_URL are used as defaults.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import ssl
import sys
import time
import uuid
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import build_template as spec  # noqa: E402

DEFAULT_TEMPLATE = HERE / "wiki-deletions-flow.xml"
GROUP_NAME = "Wiki Big Deletions Alert"


class Nifi:
    def __init__(self, base: str, insecure: bool = True) -> None:
        self.base = base.rstrip("/")
        self.token: str | None = None
        self._basic: str | None = None
        self._context = ssl.create_default_context()
        if insecure:
            self._context.check_hostname = False
            self._context.verify_mode = ssl.CERT_NONE

    # -- transport ---------------------------------------------------------
    def _request(self, method: str, path: str, body: bytes | None = None,
                 headers: dict[str, str] | None = None) -> tuple[int, bytes]:
        request = Request(self.base + path, data=body, method=method)
        if self.token:
            request.add_header("Authorization", f"Bearer {self.token}")
        elif self._basic:
            request.add_header("Authorization", f"Basic {self._basic}")
        for key, value in (headers or {}).items():
            request.add_header(key, value)
        try:
            with urlopen(request, timeout=60, context=self._context) as response:
                return response.status, response.read()
        except HTTPError as error:
            return error.code, error.read()

    def json(self, method: str, path: str, payload: dict | None = None) -> dict:
        body = json.dumps(payload).encode() if payload is not None else None
        status, raw = self._request(method, path, body, {"Content-Type": "application/json"})
        if status >= 400:
            raise RuntimeError(f"{method} {path} -> HTTP {status}: {raw[:500]!r}")
        return json.loads(raw) if raw else {}

    # -- auth --------------------------------------------------------------
    def login(self, user: str, password: str | None) -> None:
        if password is None:
            # Anonymous access (the default for a local NiFi): the API must
            # answer without credentials.
            status, _ = self._request("GET", "/flow/process-groups/root")
            if status == 404:
                raise RuntimeError(
                    f"{self.base} does not look like a NiFi API (HTTP 404) -- check NIFI_URL"
                )
            if status >= 400:
                raise RuntimeError(
                    "this NiFi requires a login -- set NIFI_PASSWORD (and NIFI_USER)"
                )
            print("anonymous access (no login required)")
            return
        body = urlencode({"username": user, "password": password}).encode()
        status, raw = self._request("POST", "/access/token", body,
                                    {"Content-Type": "application/x-www-form-urlencoded"})
        if status == 201:
            self.token = raw.decode().strip()
            print("logged in (token)")
            return
        # NiFi only issues tokens over HTTPS; over plain HTTP (local dev) the
        # API still accepts Basic authentication.
        self._basic = base64.b64encode(f"{user}:{password}".encode()).decode()
        status, _ = self._request("GET", "/flow/process-groups/root")
        if status >= 400:
            self._basic = None
            raise RuntimeError(f"login failed: HTTP {status}")
        print("logged in (basic auth)")

    # -- flow --------------------------------------------------------------
    def root_group_id(self) -> str:
        return self.json("GET", "/flow/process-groups/root")["processGroupFlow"]["id"]

    def processor_types(self) -> dict[str, dict]:
        """Map processor class name -> bundle, from the running instance."""
        return {
            entity["type"]: entity["bundle"]
            for entity in self.json("GET", "/flow/processor-types")["processorTypes"]
        }

    def find_group(self, parent_id: str) -> str | None:
        groups = self.json("GET", f"/process-groups/{parent_id}/process-groups")["processGroups"]
        for entity in groups:
            if entity["component"]["name"] == GROUP_NAME:
                return entity["id"]
        return None

    def ensure_group(self, parent_id: str) -> tuple[str, bool]:
        """Return (process group id, created). Reuses an existing group."""
        existing = self.find_group(parent_id)
        if existing:
            print(f"process group exists: {existing} ({GROUP_NAME})")
            return existing, False
        entity = self.json("POST", f"/process-groups/{parent_id}/process-groups", {
            "revision": {"version": 0},
            "component": {"name": GROUP_NAME, "position": {"x": 120, "y": 120}},
        })
        group_id = entity["id"]
        print(f"process group created: {group_id} ({GROUP_NAME})")
        return group_id, True

    def create_processor(self, group_id: str, proc: spec.Processor, bundles: dict[str, dict]) -> str:
        bundle = bundles.get(proc.cls)
        if bundle is None:
            raise RuntimeError(f"unknown processor type: {proc.cls}")
        config: dict = {
            "properties": proc.properties,
            "autoTerminatedRelationships": list(proc.auto_terminate),
            "schedulingStrategy": proc.strategy,
            "schedulingPeriod": proc.scheduling,
            "executionNode": "ALL",
            "penaltyDuration": "30 sec",
            "yieldDuration": "1 sec",
            "bulletinLevel": "WARN",
            "concurrentlySchedulableTaskCount": 1,
        }
        entity = self.json("POST", f"/process-groups/{group_id}/processors", {
            "revision": {"version": 0},
            "component": {
                "type": proc.cls,
                "bundle": bundle,
                "name": proc.name,
                "position": {"x": proc.x, "y": proc.y},
                "config": config,
            },
        })
        print(f"processor created: {proc.name}")
        return entity["id"]

    def create_connection(self, group_id: str, source: str, relationship: str,
                          destination: str, threshold: int) -> None:
        self.json("POST", f"/process-groups/{group_id}/connections", {
            "revision": {"version": 0},
            "component": {
                "source": {"id": source, "groupId": group_id, "type": "PROCESSOR"},
                "destination": {"id": destination, "groupId": group_id, "type": "PROCESSOR"},
                "selectedRelationships": [relationship],
                "backPressureObjectThreshold": threshold,
                "backPressureDataSizeThreshold": "1 GB",
                "flowFileExpiration": "0 sec",
                "prioritizers": [],
                "bends": [],
                "labelIndex": 1,
                "zIndex": 0,
            },
        })
        print(f"connection created: {relationship} -> {destination[:8]}...")

    def set_state(self, group_id: str, state: str) -> None:
        self.json("PUT", f"/flow/process-groups/{group_id}",
                  {"id": group_id, "state": state, "disconnectedNodeAcknowledged": False})
        print(f"process group state: {state}")

    def export_flow(self, group_id: str, path: Path) -> None:
        status, raw = self._request(
            "GET", f"/process-groups/{group_id}/download?includeReferencedServices=false")
        if status >= 400:
            raise RuntimeError(f"export failed: HTTP {status}: {raw[:300]!r}")
        path.write_bytes(raw)
        print(f"flow definition exported: {path}")

    def drain_queues(self, group_id: str) -> None:
        """Empty every connection in the group (needed before deleting it)."""
        entity = self.json("POST", f"/process-groups/{group_id}/empty-all-connections-requests", {})
        uri = entity["dropRequest"]["uri"]
        path = uri[len("/nifi-api"):] if uri.startswith("/nifi-api") else uri
        drop = entity["dropRequest"]
        for _ in range(120):
            status, raw = self._request("GET", path)
            if status >= 400:
                break
            try:
                drop = json.loads(raw)["dropRequest"]
            except (ValueError, KeyError):
                break
            if drop.get("finished"):
                break
            time.sleep(1)
        self._request("DELETE", path)
        print(f"queues drained: {drop.get('dropped')} flowfiles dropped")

    def group_status(self, group_id: str) -> dict:
        entity = self.json("GET", f"/flow/process-groups/{group_id}")
        flow = entity["processGroupFlow"]["flow"]
        running = sum(1 for p in flow["processors"] if p["component"]["state"] == "RUNNING")
        queued = sum(c["status"]["aggregateSnapshot"]["flowFilesQueued"] for c in flow["connections"])
        return {
            "group": entity["processGroupFlow"]["breadcrumb"]["breadcrumb"]["name"],
            "processors": len(flow["processors"]),
            "running": running,
            "connections": len(flow["connections"]),
            "queued_flowfiles": queued,
        }

    # -- template mode -----------------------------------------------------
    def list_templates(self) -> list[dict]:
        return self.json("GET", "/flow/templates")["templates"]

    def upload_template(self, template: Path) -> str:
        name = template.name
        boundary = "----wikideletions" + uuid.uuid4().hex
        parts = (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="template"; filename="{name}"\r\n'
            "Content-Type: application/xml\r\n\r\n"
        ).encode() + template.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
        status, raw = self._request(
            "POST", f"/process-groups/{self.root_group_id()}/templates/upload", parts,
            {"Content-Type": f"multipart/form-data; boundary={boundary}"},
        )
        if status >= 400:
            raise RuntimeError(f"template upload failed: HTTP {status}: {raw[:300]!r}")
        for entity in self.list_templates():
            if entity["template"]["name"] == name:
                print(f"template uploaded: {entity['template']['id']}")
                return entity["template"]["id"]
        raise RuntimeError(f"template uploaded but not listed: {name}")

    def instantiate_template(self, template_id: str) -> str:
        entity = self.json("POST", f"/process-groups/{self.root_group_id()}/template-instance",
                           {"templateId": template_id, "originX": 120.0, "originY": 120.0})
        group_id = entity["processGroup"]["id"]
        print(f"template instantiated: {group_id}")
        return group_id


def deploy_api(nifi: Nifi, start: bool, export: Path | None, reset: bool, flat: bool = False) -> int:
    root = nifi.root_group_id()
    if flat:
        group = root
        existing = nifi.json("GET", f"/flow/process-groups/{group}")["processGroupFlow"]["flow"]["processors"]
        created = not existing
        if existing:
            print(f"root canvas already has {len(existing)} processors -- reusing them")
        else:
            print("deploying directly into the root canvas")
        if reset:
            print("note: --reset is ignored with --flat (the root group is never deleted)")
    else:
        group, created = nifi.ensure_group(root)
        if reset and not created:
            nifi.set_state(group, "STOPPED")
            nifi.drain_queues(group)
            revision = nifi.json("GET", f"/process-groups/{group}")["revision"]["version"]
            nifi.json("DELETE", f"/process-groups/{group}?version={revision}&disconnectedNodeAcknowledged=false")
            print("old process group deleted")
            group, created = nifi.ensure_group(root)
    if created:
        bundles = nifi.processor_types()
        ids: dict[str, str] = {}
        for proc in spec.PROCESSORS:
            ids[proc.key] = nifi.create_processor(group, proc, bundles)
        for connection in spec.CONNECTIONS:
            nifi.create_connection(group, ids[connection.source], connection.relationship,
                                   ids[connection.destination], int(connection.threshold))
    else:
        print("reusing the existing flow (processors are not recreated)")
    if export:
        nifi.export_flow(group, export)
    if start:
        nifi.set_state(group, "RUNNING")
    print(json.dumps(nifi.group_status(group), indent=2))
    return 0


def deploy_template(nifi: Nifi, template: Path, start: bool) -> int:
    template_id = nifi.upload_template(template)
    group = nifi.instantiate_template(template_id)
    if start:
        nifi.set_state(group, "RUNNING")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Deploy the NiFi flow via the REST API.")
    parser.add_argument("--url", default=os.environ.get("NIFI_URL", "https://localhost:8443/nifi-api"))
    parser.add_argument("--user", default=os.environ.get("NIFI_USER", "admin"))
    parser.add_argument("--password", default=os.environ.get("NIFI_PASSWORD"))
    parser.add_argument("--mode", choices=("api", "template"), default="api")
    parser.add_argument("--start", action="store_true")
    parser.add_argument("--stop", action="store_true", help="stop the deployed flow")
    parser.add_argument("--status", action="store_true", help="print the flow status and exit")
    parser.add_argument("--reset", action="store_true", help="api mode: delete and recreate the process group")
    parser.add_argument("--flat", action="store_true", help="api mode: deploy directly on the root canvas")
    parser.add_argument("--export", default=None, help="api mode: write the flow definition JSON here")
    parser.add_argument("--template", default=str(DEFAULT_TEMPLATE))
    args = parser.parse_args(argv)

    try:
        return run(args)
    except RuntimeError as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 1


def run(args: argparse.Namespace) -> int:
    nifi = Nifi(args.url)
    nifi.login(args.user, args.password)
    if args.status or args.stop:
        root = nifi.root_group_id()
        group = nifi.find_group(root)
        if group is None:
            # the flow may live flat on the root canvas instead of a child group
            flat = nifi.json("GET", f"/flow/process-groups/{root}")["processGroupFlow"]["flow"]["processors"]
            if not flat:
                print(f"no flow named {GROUP_NAME!r} is deployed")
                return 1
            group = root
        if args.stop:
            nifi.set_state(group, "STOPPED")
        print(json.dumps(nifi.group_status(group), indent=2))
        return 0
    if args.mode == "template":
        return deploy_template(nifi, Path(args.template), args.start)
    return deploy_api(nifi, args.start, Path(args.export) if args.export else None, args.reset, args.flat)


if __name__ == "__main__":
    raise SystemExit(main())

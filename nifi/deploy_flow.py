#!/usr/bin/env python3
"""Import the generated template into a running NiFi and optionally start it.

This is the automated version of the UI steps (Upload Template -> drag onto
canvas -> start). It uses only the Python standard library.

Usage::

    python3 deploy_flow.py --user admin --password 'secret' --start
    python3 deploy_flow.py --url https://nifi.example:8443/nifi-api --list

The default URL matches a local NiFi 1.28.1 install and its self-signed
certificate is accepted (--insecure, on by default).
"""

from __future__ import annotations

import argparse
import json
import os
import ssl
import sys
import uuid
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
DEFAULT_TEMPLATE = HERE / "wiki-deletions-flow.xml"


class Nifi:
    def __init__(self, base: str, insecure: bool = True) -> None:
        self.base = base.rstrip("/")
        self.token: str | None = None
        self._context = ssl.create_default_context()
        if insecure:
            self._context.check_hostname = False
            self._context.verify_mode = ssl.CERT_NONE

    def _request(self, method: str, path: str, body: bytes | None = None,
                 headers: dict[str, str] | None = None) -> tuple[int, bytes]:
        request = Request(self.base + path, data=body, method=method)
        if self.token:
            request.add_header("Authorization", f"Bearer {self.token}")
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
            raise RuntimeError(f"{method} {path} -> HTTP {status}: {raw[:400]!r}")
        return json.loads(raw) if raw else {}

    def login(self, user: str, password: str) -> None:
        body = urlencode({"username": user, "password": password}).encode()
        status, raw = self._request("POST", "/access/token", body,
                                    {"Content-Type": "application/x-www-form-urlencoded"})
        if status != 201:
            raise RuntimeError(f"login failed: HTTP {status}: {raw[:200]!r}")
        self.token = raw.decode().strip()
        print("logged in")

    def root_group_id(self) -> str:
        return self.json("GET", "/flow/process-groups/root")["processGroupFlow"]["id"]

    def import_template(self, template: Path) -> str:
        boundary = "----wikideletions" + uuid.uuid4().hex
        parts = (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="template"; filename="{template.name}"\r\n'
            "Content-Type: application/xml\r\n\r\n"
        ).encode() + template.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
        status, raw = self._request(
            "POST", f"/process-groups/{self.root_group_id()}/templates/import", parts,
            {"Content-Type": f"multipart/form-data; boundary={boundary}"},
        )
        if status >= 400:
            raise RuntimeError(f"template import failed: HTTP {status}: {raw[:300]!r}")
        entity = json.loads(raw)["template"]
        print(f"template imported: {entity['id']} ({entity['name']})")
        return entity["id"]

    def instantiate(self, template_id: str) -> str:
        entity = self.json(
            "POST", f"/process-groups/{self.root_group_id()}/template-instance",
            {"templateId": template_id, "originX": 120.0, "originY": 120.0},
        )
        group_id = entity["processGroup"]["id"]
        print(f"process group created: {group_id}")
        return group_id

    def set_state(self, group_id: str, state: str) -> None:
        self.json("PUT", f"/flow/process-groups/{group_id}",
                  {"id": group_id, "state": state, "disconnectedNodeAcknowledged": False})
        print(f"process group state: {state}")

    def list_templates(self) -> list[dict]:
        return self.json("GET", f"/process-groups/{self.root_group_id()}/templates")["templates"]

    def delete_template(self, template_id: str) -> None:
        self._request("DELETE", f"/process-groups/{self.root_group_id()}/templates/{template_id}")
        print(f"template {template_id} deleted")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Deploy the NiFi flow via the REST API.")
    parser.add_argument("--url", default="https://localhost:8443/nifi-api", help="NiFi API base URL")
    parser.add_argument("--user", default="admin")
    parser.add_argument("--password", default=None, help="password (or NIFI_PASSWORD)")
    parser.add_argument("--start", action="store_true", help="start the created process group")
    parser.add_argument("--cleanup-template", action="store_true", help="delete the uploaded template afterwards")
    parser.add_argument("--list", action="store_true", help="list templates and exit")
    parser.add_argument("--template", default=str(DEFAULT_TEMPLATE), help="template XML to deploy")
    args = parser.parse_args(argv)

    template = Path(args.template)
    if not template.is_file():
        print(f"template not found: {template}", file=sys.stderr)
        return 2

    password = args.password or os.environ.get("NIFI_PASSWORD")
    if not password:
        print("no password: pass --password or set NIFI_PASSWORD", file=sys.stderr)
        return 2

    nifi = Nifi(args.url)
    nifi.login(args.user, password)
    if args.list:
        for entity in nifi.list_templates():
            print(f"{entity['id']}  {entity['name']}")
        return 0

    template_id = nifi.import_template(template)
    group_id = nifi.instantiate(template_id)
    if args.start:
        nifi.set_state(group_id, "RUNNING")
    if args.cleanup_template:
        nifi.delete_template(template_id)
    print("done")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

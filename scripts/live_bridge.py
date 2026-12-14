#!/usr/bin/env python3
# احمد ابوبكر حنفى عبدالخالق
"""Stream the wiki-deletions Kafka topic to the control room over SSE.

The dashboard is a static page, so it cannot read Kafka by itself. This
bridge runs one Kafka console consumer and fans every message out to all
connected browsers:

    GET /events   text/event-stream, one JSON alert per ``data:`` line
    GET /health   {"ok", "topic", "subscribers"}

Usage:
    python3 scripts/live_bridge.py                 # port 8765, latest messages
    python3 scripts/live_bridge.py --from-beginning # replay the whole topic
    ./run.sh bridge                                # same, with the paths set

Requires a local Kafka broker and its CLI scripts (KAFKA_HOME or
~/tools/kafka_*), plus Java (JAVA_HOME or ~/tools/jdk-*).
"""

from __future__ import annotations

import argparse
import collections
import json
import os
import queue
import signal
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


def find_kafka_home() -> Path | None:
    candidates = [Path(os.environ["KAFKA_HOME"])] if os.environ.get("KAFKA_HOME") else []
    candidates += sorted(Path.home().glob("tools/kafka_*"))
    for candidate in candidates:
        if (candidate / "bin" / "kafka-console-consumer.sh").exists():
            return candidate
    return None


def find_java_home() -> Path | None:
    candidates = [Path(os.environ["JAVA_HOME"])] if os.environ.get("JAVA_HOME") else []
    candidates += sorted(Path.home().glob("tools/jdk-*"))
    for candidate in candidates:
        if (candidate / "bin" / "java").exists():
            return candidate
    return None


class Broker:
    """One Kafka console consumer, fanned out to every SSE client."""

    def __init__(self, kafka_home: Path, brokers: str, topic: str, from_beginning: bool) -> None:
        self.topic = topic
        self.subscribers: set[queue.Queue[str]] = set()
        self.lock = threading.Lock()
        # replayed to every new browser; below the per-client queue size
        self.history: collections.deque[str] = collections.deque(maxlen=900)
        command = [
            str(kafka_home / "bin" / "kafka-console-consumer.sh"),
            "--bootstrap-server", brokers,
            "--topic", topic,
        ]
        if from_beginning:
            command.append("--from-beginning")
        env = dict(os.environ)
        java_home = find_java_home()
        if java_home:
            env["JAVA_HOME"] = str(java_home)
            env["PATH"] = f"{java_home / 'bin'}:{env.get('PATH', '')}"
        self.process = subprocess.Popen(
            command,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            bufsize=1,
            env=env,
        )
        threading.Thread(target=self._pump, daemon=True).start()

    def _pump(self) -> None:
        assert self.process.stdout is not None
        for line in self.process.stdout:
            line = line.strip()
            if not line:
                continue
            with self.lock:
                self.history.append(line)
                subscribers = list(self.subscribers)
            for subscriber in subscribers:
                try:
                    subscriber.put_nowait(line)
                except queue.Full:
                    pass

    def subscribe(self) -> queue.Queue[str]:
        channel: queue.Queue[str] = queue.Queue(maxsize=1000)
        with self.lock:
            for line in self.history:
                channel.put_nowait(line)
            self.subscribers.add(channel)
        return channel

    def unsubscribe(self, channel: queue.Queue[str]) -> None:
        with self.lock:
            self.subscribers.discard(channel)

    def subscriber_count(self) -> int:
        with self.lock:
            return len(self.subscribers)

    def stop(self) -> None:
        self.process.terminate()
        try:
            self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.process.kill()


class Handler(BaseHTTPRequestHandler):
    broker: Broker
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: object) -> None:
        """Keep the console quiet -- the bridge prints one line at startup."""

    def _cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def do_OPTIONS(self) -> None:  # noqa: N802 (http.server API)
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path == "/health":
            body = json.dumps({
                "ok": self.broker.process.poll() is None,
                "topic": self.broker.topic,
                "subscribers": self.broker.subscriber_count(),
            }).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self._cors()
            self.end_headers()
            self.wfile.write(body)
        elif path == "/events":
            self._stream()
        else:
            self.send_error(404)

    def _stream(self) -> None:
        channel = self.broker.subscribe()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "keep-alive")
        self._cors()
        self.end_headers()
        try:
            while True:
                try:
                    line = channel.get(timeout=15)
                except queue.Empty:
                    self.wfile.write(b": keep-alive\n\n")
                else:
                    self.wfile.write(f"data: {line}\n\n".encode())
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            self.broker.unsubscribe(channel)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1", help="interface to bind")
    parser.add_argument("--port", type=int, default=8765, help="SSE port")
    parser.add_argument("--brokers", default=os.environ.get("KAFKA_BROKERS", "localhost:9092"))
    parser.add_argument("--topic", default="wiki-deletions")
    parser.add_argument("--from-beginning", action="store_true", help="replay the topic from offset 0")
    args = parser.parse_args(argv)

    kafka_home = find_kafka_home()
    if kafka_home is None:
        print("Kafka not found: set KAFKA_HOME or install it under ~/tools/kafka_*", file=sys.stderr)
        return 2

    def _terminate(*_: object) -> None:
        # `stop` / `stop-app` send SIGTERM: take the same path as Ctrl+C so the
        # console consumer is stopped too instead of being orphaned.
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, _terminate)
    broker = Broker(kafka_home, args.brokers, args.topic, args.from_beginning)
    Handler.broker = broker
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"Bridge on http://{args.host}:{args.port} -- topic {args.topic} @ {args.brokers}", file=sys.stderr)
    print("Endpoints: GET /events (SSE)   GET /health", file=sys.stderr)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n stopping ...", file=sys.stderr)
    finally:
        server.server_close()
        broker.stop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

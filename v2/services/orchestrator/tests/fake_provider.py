"""A small OpenAI-compatible provider on this machine, for the tests."""

import json
import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any


@dataclass
class Answer:
    chunks: list[str] = field(default_factory=list)
    status: int = 200
    headers: dict[str, str] = field(default_factory=dict)
    stall: bool = False
    """Sends the chunks and then says nothing until the test ends."""


@dataclass
class Request:
    path: str
    headers: dict[str, str]
    body: Any


@dataclass
class Provider:
    url: str
    requests: list[Request]


@contextmanager
def fake_provider(answer: Callable[[], Answer]) -> Iterator[Provider]:
    requests: list[Request] = []
    finished = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            body = json.loads(self.rfile.read(int(self.headers["content-length"])))
            requests.append(Request(self.path, {k.lower(): v for k, v in self.headers.items()}, body))
            reply = answer()
            self.send_response(reply.status)
            for name, value in {"content-type": "text/event-stream", **reply.headers}.items():
                self.send_header(name, value)
            self.end_headers()
            for chunk in reply.chunks:
                self.wfile.write(chunk.encode())
                self.wfile.flush()
            if reply.stall:
                finished.wait(5)

        def log_message(self, format: str, *args: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield Provider(f"http://127.0.0.1:{server.server_address[1]}/v1", requests)
    finally:
        finished.set()
        server.shutdown()
        server.server_close()

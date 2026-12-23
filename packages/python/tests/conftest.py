import json
import re
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import urlparse

import pytest

from momo_ghana.http import TransportResponse


@dataclass
class Call:
    method: str
    url: str
    headers: Dict[str, str]
    body: Any


@dataclass
class FakeTransport:
    """Answers from [("METHOD path-regex", handler)] routes and records every call."""

    routes: List[Tuple[str, Callable[[Call], Any]]] = field(default_factory=list)
    calls: List[Call] = field(default_factory=list)

    def __call__(self, method: str, url: str, headers: Dict[str, str], body: Optional[bytes], timeout: float) -> TransportResponse:
        call = Call(method, url, {k.lower(): v for k, v in headers.items()}, json.loads(body) if body else None)
        self.calls.append(call)
        path = urlparse(url).path
        for key, handler in self.routes:
            route_method, pattern = key.split(" ", 1)
            if route_method == method and re.fullmatch(pattern, path):
                result = handler(call)
                if isinstance(result, Exception):
                    raise result
                status, payload = result if isinstance(result, tuple) else (result, None)
                data = b"" if payload is None else json.dumps(payload).encode()
                return TransportResponse(status, {}, data)
        return TransportResponse(599, {}, json.dumps({"message": f"no route for {method} {path}"}).encode())


@pytest.fixture
def no_sleep():
    return lambda _seconds: None

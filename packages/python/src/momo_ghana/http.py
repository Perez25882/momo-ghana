"""A tiny HTTP layer on the standard library, with timeouts and bounded retries."""

from __future__ import annotations

import base64
import json
import random
import socket
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, Mapping, Optional

from .errors import MomoError


@dataclass
class TransportResponse:
    status: int
    headers: Mapping[str, str]
    body: bytes


#: (method, url, headers, body, timeout_seconds) -> TransportResponse. Raise OSError on network failure.
Transport = Callable[[str, str, Dict[str, str], Optional[bytes], float], TransportResponse]


def urllib_transport(method: str, url: str, headers: Dict[str, str], body: Optional[bytes], timeout: float) -> TransportResponse:
    if not url.startswith(("https://", "http://")):
        raise MomoError("INVALID_REQUEST", f"Refusing to open non-HTTP URL {url!r}")
    request = urllib.request.Request(url, data=body, method=method, headers=headers)  # noqa: S310 (scheme checked above)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310
            return TransportResponse(response.status, dict(response.headers.items()), response.read())
    except urllib.error.HTTPError as error:
        return TransportResponse(error.code, dict(error.headers.items()) if error.headers else {}, error.read() or b"")


@dataclass
class RetryOptions:
    retries: int = 2
    base_delay: float = 0.3
    max_delay: float = 3.0


@dataclass
class HttpResponse:
    status: int
    headers: Mapping[str, str]
    body: Any
    text: str


_RETRYABLE_STATUS = {429, 500, 502, 503, 504}


@dataclass
class HttpClient:
    provider: str
    base_url: str
    transport: Transport = urllib_transport
    timeout: float = 30.0
    retry: RetryOptions = field(default_factory=RetryOptions)
    sleep: Callable[[float], None] = time.sleep

    def request(
        self,
        method: str,
        path: str,
        *,
        headers: Optional[Dict[str, str]] = None,
        body: Any = None,
        idempotent: bool = False,
    ) -> HttpResponse:
        can_retry = method == "GET" or idempotent
        attempts = self.retry.retries + 1 if can_retry else 1
        for attempt in range(1, attempts + 1):
            try:
                response = self._once(method, path, headers or {}, body)
            except MomoError as error:
                if not error.retryable or attempt >= attempts:
                    raise
                self.sleep(self._delay(attempt, None))
                continue
            if response.status in _RETRYABLE_STATUS and attempt < attempts:
                self.sleep(self._delay(attempt, _header(response.headers, "retry-after")))
                continue
            return response
        raise AssertionError("unreachable")  # pragma: no cover

    def _once(self, method: str, path: str, headers: Dict[str, str], body: Any) -> HttpResponse:
        all_headers = {"Accept": "application/json", "User-Agent": "momo-ghana-python", **headers}
        data: Optional[bytes] = None
        if body is not None:
            data = json.dumps(body, separators=(",", ":")).encode("utf-8")
            all_headers["Content-Type"] = "application/json"
        url = self.base_url.rstrip("/") + path
        try:
            raw = self.transport(method, url, all_headers, data, self.timeout)
        except (socket.timeout, TimeoutError) as error:
            raise MomoError("TIMEOUT", f"{self.provider} did not respond within {self.timeout} s", provider=self.provider, retryable=True) from error
        except OSError as error:
            raise MomoError("NETWORK_ERROR", f"Could not reach {self.provider}: {error}", provider=self.provider, retryable=True) from error
        text = raw.body.decode("utf-8", errors="replace") if raw.body else ""
        parsed: Any = None
        if text:
            try:
                parsed = json.loads(text)
            except ValueError:
                parsed = text
        return HttpResponse(raw.status, raw.headers, parsed, text)

    def _delay(self, attempt: int, retry_after: Optional[str]) -> float:
        if retry_after is not None:
            try:
                return min(max(float(retry_after), 0.0), self.retry.max_delay)
            except ValueError:
                pass
        return min(self.retry.base_delay * 2 ** (attempt - 1) + random.random() * self.retry.base_delay, self.retry.max_delay)


def basic_auth(user: str, password: str) -> str:
    return "Basic " + base64.b64encode(f"{user}:{password}".encode()).decode("ascii")


def _header(headers: Mapping[str, str], name: str) -> Optional[str]:
    for key, value in headers.items():
        if key.lower() == name:
            return value
    return None

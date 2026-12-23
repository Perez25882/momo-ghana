"""Errors. Every error raised by this library is a MomoError with a stable ``code``."""

from __future__ import annotations

from typing import Any, Optional

ERROR_CODES = frozenset(
    {
        "INVALID_PHONE",
        "INVALID_AMOUNT",
        "INVALID_REQUEST",
        "UNSUPPORTED_NETWORK",
        "NOT_SUPPORTED",
        "AUTHENTICATION_FAILED",
        "DUPLICATE_REFERENCE",
        "NOT_FOUND",
        "PAYER_NOT_FOUND",
        "INSUFFICIENT_FUNDS",
        "LIMIT_REACHED",
        "REJECTED",
        "EXPIRED",
        "PROVIDER_UNAVAILABLE",
        "NETWORK_ERROR",
        "TIMEOUT",
        "INVALID_SIGNATURE",
        "UNKNOWN",
    }
)


class MomoError(Exception):
    def __init__(
        self,
        code: str,
        message: str,
        *,
        provider: Optional[str] = None,
        http_status: Optional[int] = None,
        provider_code: Optional[str] = None,
        retryable: bool = False,
        raw: Any = None,
    ) -> None:
        if code not in ERROR_CODES:
            raise ValueError(f"Unknown error code {code!r}")
        super().__init__(message)
        self.code = code
        self.message = message
        self.provider = provider
        self.http_status = http_status
        self.provider_code = provider_code
        self.retryable = retryable
        self.raw = raw

    def __repr__(self) -> str:
        return f"MomoError(code={self.code!r}, message={self.message!r}, provider={self.provider!r}, http_status={self.http_status!r})"

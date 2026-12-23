"""Shared types."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, Literal, Optional, Protocol, Tuple, runtime_checkable

Network = Literal["mtn", "telecel", "at"]
PaymentStatus = Literal["pending", "requires_action", "successful", "failed"]

NETWORKS: Tuple[Network, ...] = ("mtn", "telecel", "at")
NETWORK_NAMES: Dict[str, str] = {
    "mtn": "MTN Mobile Money",
    "telecel": "Telecel Cash",
    "at": "AT Money",
}


@dataclass
class NextAction:
    type: Literal["submit_otp", "approve_on_phone"]
    message: Optional[str] = None


@dataclass
class PaymentResult:
    """Normalised result returned by every provider."""

    reference: str
    provider: str
    network: Network
    status: PaymentStatus
    amount: str
    """Amount in cedis as a two-decimal string, e.g. "10.50"."""
    currency: str
    phone: str
    """International format without "+", e.g. "233241234567"."""
    provider_transaction_id: Optional[str] = None
    failure_reason: Optional[str] = None
    next_action: Optional[NextAction] = None
    raw: Any = field(default=None, repr=False)

    @property
    def is_final(self) -> bool:
        return self.status in ("successful", "failed")


@runtime_checkable
class PaymentProvider(Protocol):
    """The contract every provider adapter implements."""

    name: str
    networks: Tuple[Network, ...]

    def collect(
        self,
        *,
        amount: Any,
        phone: str,
        network: Optional[Network] = None,
        reference: Optional[str] = None,
        currency: Optional[str] = None,
        description: Optional[str] = None,
        email: Optional[str] = None,
        callback_url: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> PaymentResult: ...

    def get_status(self, reference: str) -> PaymentResult: ...

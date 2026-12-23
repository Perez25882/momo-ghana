"""Amounts are handled as integer pesewas to avoid floating point error."""

from __future__ import annotations

import re
from decimal import Decimal
from typing import Union

from .errors import MomoError

Amount = Union[str, int, float, Decimal]
_AMOUNT = re.compile(r"^(\d+)(?:\.(\d{1,2}))?$")


def to_pesewas(amount: Amount) -> int:
    """ "10.50", 10.5, Decimal("10.5") -> 1050. Rejects zero, negatives and more than two decimals."""
    if isinstance(amount, bool):
        raise MomoError("INVALID_AMOUNT", "Amount must be a number of cedis, not a boolean")
    if isinstance(amount, float):
        if amount != amount or amount in (float("inf"), float("-inf")):
            raise MomoError("INVALID_AMOUNT", f"Amount {amount} is not a finite number")
        text = repr(amount)
        if "e" in text.lower():
            raise MomoError("INVALID_AMOUNT", f"Amount {amount} is out of range")
    elif isinstance(amount, Decimal):
        if not amount.is_finite():
            raise MomoError("INVALID_AMOUNT", f"Amount {amount} is not finite")
        text = format(amount, "f")
        if "." in text:
            text = text.rstrip("0").rstrip(".")
    elif isinstance(amount, int):
        text = str(amount)
    elif isinstance(amount, str):
        text = amount.strip()
    else:
        raise MomoError("INVALID_AMOUNT", "Amount must be a string or a number")

    match = _AMOUNT.match(text)
    if not match:
        raise MomoError("INVALID_AMOUNT", f"Amount {amount!r} must be a positive number of cedis with at most two decimal places")
    total = int(match.group(1)) * 100 + int((match.group(2) or "").ljust(2, "0"))
    if total <= 0:
        raise MomoError("INVALID_AMOUNT", "Amount must be greater than zero")
    return total


def format_cedis(pesewas: int) -> str:
    if not isinstance(pesewas, int) or isinstance(pesewas, bool) or pesewas < 0:
        raise MomoError("INVALID_AMOUNT", f"Invalid pesewa amount {pesewas!r}")
    return f"{pesewas // 100}.{pesewas % 100:02d}"


def normalize_amount(amount: Amount) -> str:
    return format_cedis(to_pesewas(amount))

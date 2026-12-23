"""Ghanaian mobile number parsing and network detection."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Dict, Optional, Tuple

from .errors import MomoError
from .types import Network

#: Mobile prefixes per network (NCA numbering plan). Ghana has number portability,
#: so a prefix only tells you the network the number was first issued on.
NETWORK_PREFIXES: Dict[str, Tuple[str, ...]] = {
    "mtn": ("024", "025", "053", "054", "055", "059"),
    "telecel": ("020", "050"),
    "at": ("026", "027", "056", "057"),
}

#: Valid mobile prefixes with no supported mobile money wallet.
OTHER_MOBILE_PREFIXES: Tuple[str, ...] = ("023", "028")

_PREFIX_TO_NETWORK: Dict[str, str] = {p: n for n, ps in NETWORK_PREFIXES.items() for p in ps}
_ALLOWED = re.compile(r"^[+\d\s().-]+$")

_ALIASES: Dict[str, str] = {
    "mtn": "mtn",
    "mtnmomo": "mtn",
    "mtnmobilemoney": "mtn",
    "telecel": "telecel",
    "telecelcash": "telecel",
    "vodafone": "telecel",
    "vodafonecash": "telecel",
    "vod": "telecel",
    "at": "at",
    "atmoney": "at",
    "airteltigo": "at",
    "airteltigomoney": "at",
    "tigo": "at",
    "airtel": "at",
    "atl": "at",
}


@dataclass(frozen=True)
class ParsedPhone:
    msisdn: str
    """233241234567 (what MTN expects)"""
    e164: str
    """+233241234567"""
    local: str
    """0241234567 (what Paystack shows)"""
    network: Optional[Network]


def parse_phone(value: str) -> ParsedPhone:
    """Parse a Ghanaian mobile number written in any common way.

    Raises ``MomoError("INVALID_PHONE")`` when it is not a Ghanaian mobile number.
    """
    if not isinstance(value, str):
        raise MomoError("INVALID_PHONE", "Phone number must be a string")
    trimmed = value.strip()
    if not trimmed or not _ALLOWED.match(trimmed):
        raise MomoError("INVALID_PHONE", f"{value!r} contains characters that are not allowed in a phone number")
    digits = re.sub(r"\D", "", trimmed)

    if digits.startswith("00233"):
        digits = digits[5:]
    elif digits.startswith("233"):
        digits = digits[3:]
    if len(digits) == 10 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) == 10 and digits.startswith("0"):  # "+233 (0) 24 ..."
        digits = digits[1:]

    if not re.fullmatch(r"\d{9}", digits):
        raise MomoError("INVALID_PHONE", f"{value!r} is not a Ghanaian mobile number (expected 9 digits after 0 or +233)")
    if digits[0] not in "25":
        raise MomoError("INVALID_PHONE", f"{value!r} is not a Ghanaian mobile number (mobile numbers start with 02 or 05)")

    local = "0" + digits
    prefix = local[:3]
    network = _PREFIX_TO_NETWORK.get(prefix)
    if network is None and prefix not in OTHER_MOBILE_PREFIXES:
        raise MomoError("INVALID_PHONE", f"{value!r} uses prefix {prefix}, which is not assigned to a Ghanaian mobile network")
    return ParsedPhone(msisdn="233" + digits, e164="+233" + digits, local=local, network=network)  # type: ignore[arg-type]


def is_valid_phone(value: str) -> bool:
    try:
        parse_phone(value)
        return True
    except MomoError:
        return False


def detect_network(value: str) -> Optional[Network]:
    try:
        return parse_phone(value).network
    except MomoError:
        return None


def normalize_network(value: str) -> Network:
    """Accepts "Vodafone Cash", "AirtelTigo", "MTN MoMo"... and returns mtn, telecel or at."""
    key = re.sub(r"[\s_-]+", "", value.strip().lower())
    network = _ALIASES.get(key)
    if network is None:
        raise MomoError("UNSUPPORTED_NETWORK", f"Unknown network {value!r}. Use one of: mtn, telecel, at")
    return network  # type: ignore[return-value]

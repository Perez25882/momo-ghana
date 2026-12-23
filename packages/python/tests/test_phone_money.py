from decimal import Decimal

import pytest

from momo_ghana import MomoError, detect_network, format_cedis, is_valid_phone, normalize_network, parse_phone, to_pesewas, to_provider_uuid
from momo_ghana.reference import is_uuid


@pytest.mark.parametrize(
    "value",
    ["0241234567", "024 123 4567", "024-123-4567", "+233241234567", "233241234567", "00233241234567", "+233 (0) 24 123 4567", "241234567", " +233 24 123 4567 "],
)
def test_parse_formats(value):
    parsed = parse_phone(value)
    assert parsed.msisdn == "233241234567"
    assert parsed.e164 == "+233241234567"
    assert parsed.local == "0241234567"
    assert parsed.network == "mtn"


@pytest.mark.parametrize(
    "phone,network",
    [
        ("0244000000", "mtn"),
        ("0254000000", "mtn"),
        ("0534000000", "mtn"),
        ("0544000000", "mtn"),
        ("0554000000", "mtn"),
        ("0594000000", "mtn"),
        ("0204000000", "telecel"),
        ("0504000000", "telecel"),
        ("0264000000", "at"),
        ("0274000000", "at"),
        ("0564000000", "at"),
        ("0574000000", "at"),
        ("0234000000", None),
    ],
)
def test_networks(phone, network):
    assert detect_network(phone) == network


@pytest.mark.parametrize("bad", ["", "abc", "0302123456", "024123456", "02412345678", "+234241234567", "0214000000", "0294000000"])
def test_invalid_phone(bad):
    assert not is_valid_phone(bad)
    with pytest.raises(MomoError) as info:
        parse_phone(bad)
    assert info.value.code == "INVALID_PHONE"


def test_normalize_network():
    assert normalize_network("Vodafone Cash") == "telecel"
    assert normalize_network("AirtelTigo") == "at"
    with pytest.raises(MomoError):
        normalize_network("glo")


@pytest.mark.parametrize(
    "value,expected", [("10", 1000), ("10.5", 1050), ("10.50", 1050), (0.1, 10), (19.99, 1999), (3.3, 330), (7, 700), (Decimal("2.50"), 250), (Decimal("2.500"), 250)]
)
def test_to_pesewas(value, expected):
    assert to_pesewas(value) == expected


@pytest.mark.parametrize("bad", ["0", 0, -1, "-1", "1.234", "abc", "", float("nan"), float("inf"), "1e3", 1e21, True, None])
def test_bad_amounts(bad):
    with pytest.raises(MomoError) as info:
        to_pesewas(bad)
    assert info.value.code == "INVALID_AMOUNT"


def test_format():
    assert format_cedis(1050) == "10.50"
    assert format_cedis(5) == "0.05"


def test_references_match_the_node_package():
    # Same namespace and algorithm as packages/node, so both SDKs map an order id to the same MTN request id.
    value = to_provider_uuid("ORDER-1001")
    assert is_uuid(value)
    assert value == to_provider_uuid("ORDER-1001") != to_provider_uuid("ORDER-1002")
    assert value == "864e49b9-b922-5019-a0a3-dfaa2bf2e0fe"  # same constant is asserted in packages/node/test/reference.test.ts

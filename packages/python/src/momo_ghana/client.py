"""Route payments to the right provider for each network."""

from __future__ import annotations

import time
from typing import Any, Callable, Dict, List, Optional, cast

from .errors import MomoError
from .phone import parse_phone
from .types import Network, PaymentResult


class MomoClient:
    """One entry point for every network.

    >>> client = MomoClient(providers={"mtn": mtn, "telecel": paystack, "at": paystack})
    >>> client.collect(amount="10.00", phone="0241234567")  # doctest: +SKIP
    """

    def __init__(self, providers: Dict[str, Any], *, sleep: Callable[[float], None] = time.sleep) -> None:
        if not providers:
            raise MomoError("INVALID_REQUEST", "Configure at least one provider")
        for network, provider in providers.items():
            if network not in ("mtn", "telecel", "at"):
                raise MomoError("INVALID_REQUEST", f"Unknown network {network!r}")
            if network not in provider.networks:
                raise MomoError("INVALID_REQUEST", f"Provider {provider.name!r} does not support the {network} network")
        self._providers = dict(providers)
        self._sleep = sleep

    @property
    def networks(self) -> List[str]:
        return list(self._providers)

    def provider_for(self, network: str) -> Any:
        provider = self._providers.get(network)
        if provider is None:
            raise MomoError("UNSUPPORTED_NETWORK", f"No provider configured for {network}")
        return provider

    def collect(self, *, phone: str, network: Optional[Network] = None, **kwargs: Any) -> PaymentResult:
        net = self._resolve(phone, network)
        return cast(PaymentResult, self.provider_for(net).collect(phone=phone, network=net, **kwargs))

    def get_status(self, reference: str, *, network: Network) -> PaymentResult:
        return cast(PaymentResult, self.provider_for(network).get_status(reference))

    def submit_otp(self, reference: str, otp: str, *, network: Network) -> PaymentResult:
        provider = self.provider_for(network)
        if not hasattr(provider, "submit_otp"):
            raise MomoError("NOT_SUPPORTED", f"Provider {provider.name!r} does not use OTPs", provider=provider.name)
        return cast(PaymentResult, provider.submit_otp(reference, otp))

    def disburse(self, *, phone: str, network: Optional[Network] = None, **kwargs: Any) -> PaymentResult:
        net = self._resolve(phone, network)
        provider = self.provider_for(net)
        if not hasattr(provider, "disburse"):
            raise MomoError("NOT_SUPPORTED", f"Provider {provider.name!r} does not support payouts yet", provider=provider.name)
        return cast(PaymentResult, provider.disburse(phone=phone, network=net, **kwargs))

    def get_disbursement_status(self, reference: str, *, network: Network) -> PaymentResult:
        provider = self.provider_for(network)
        if not hasattr(provider, "get_disbursement_status"):
            raise MomoError("NOT_SUPPORTED", f"Provider {provider.name!r} does not support payouts yet", provider=provider.name)
        return cast(PaymentResult, provider.get_disbursement_status(reference))

    def wait_for_completion(
        self,
        reference: str,
        *,
        network: Network,
        interval: float = 5.0,
        timeout: float = 180.0,
        is_done: Optional[Callable[[PaymentResult], bool]] = None,
    ) -> PaymentResult:
        """Poll until the payment finishes or ``timeout`` seconds pass. Prefer webhooks in production."""
        done = is_done or (lambda r: r.is_final)
        waited = 0.0
        result = self.get_status(reference, network=network)
        while not done(result) and waited + interval <= timeout:
            self._sleep(interval)
            waited += interval
            result = self.get_status(reference, network=network)
        return result

    @staticmethod
    def _resolve(phone: str, network: Optional[Network]) -> Network:
        if network:
            return network
        detected = parse_phone(phone).network
        if detected is None:
            raise MomoError("UNSUPPORTED_NETWORK", f"Could not tell the mobile money network for {phone}. Pass network=.")
        return detected

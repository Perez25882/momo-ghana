# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/). Until 1.0.0, minor versions may contain breaking changes.

## [Unreleased]

## [0.1.0] - 2026-12-23

First release, for Node.js and Python.

### Added
- `MomoClient`: routes each payment to the provider configured for the customer's network.
- `MtnMomoProvider`: MTN MoMo Open API collections (Request to Pay), disbursements (Transfer),
  status checks, account balance and account holder checks, with token caching and refresh.
- `PaystackProvider`: collections from MTN, Telecel and AT wallets through Paystack's Charge API,
  including the OTP step and transaction verification.
- Ghanaian phone number parsing, validation and network detection.
- Exact cedi and pesewa conversion.
- Stable request ids derived from your own references, so retries never charge twice.
- Typed `MomoError` with stable codes.
- Paystack webhook verification (`Paystack-Signature` and `X-Paystack-Signature`).
- Safe handling of unsigned MTN callbacks by confirming with MTN.
- MTN sandbox API user provisioning.

[Unreleased]: https://github.com/Perez25882/momo-ghana/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/Perez25882/momo-ghana/releases/tag/v0.1.0

# Security policy

This library moves money, so security reports get priority.

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's private vulnerability reporting instead: the **Security** tab of the repository → **Report a vulnerability**. If that is not available, contact the maintainer through the details on the [maintainer's GitHub profile](https://github.com/Perez25882).

Include what you found, how to reproduce it, and the impact you expect. You should get an acknowledgement within 72 hours and a plan within 7 days. Please give us a reasonable time to release a fix before disclosing publicly; we will credit you unless you ask us not to.

## Supported versions

Until 1.0, only the latest minor release gets security fixes.

## Things this library does for you

- Verifies Paystack webhook signatures with constant-time comparison and rejects stale timestamps.
- Never trusts MTN callback bodies; `confirmMtnCallback` re-checks the status with MTN.
- Keeps API keys in private fields so they do not appear in logs, `JSON.stringify` or `repr`.
- Validates phone numbers, amounts and references before sending anything.

## Things you still need to do

- Keep keys in environment variables or a secret manager, never in source control.
- Serve webhooks over HTTPS and verify every one.
- Confirm a payment's status with the provider before giving value.
- Restrict who can trigger payouts in your own application.

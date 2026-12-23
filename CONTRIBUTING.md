# Contributing

Thanks for helping make mobile money easier to build with. Bug reports, provider adapters, docs fixes and real-world feedback are all welcome.

## Ground rules

- Be kind. This project follows the [Code of Conduct](CODE_OF_CONDUCT.md).
- Never paste real API keys, customer phone numbers or transaction ids in issues, tests or commits. Use the fake values the tests already use.
- Report security problems privately, as described in [SECURITY.md](SECURITY.md).
- Only document what a provider's official docs or your own tested integration show. If you are not sure, say so in the PR.

## Setup

```bash
git clone https://github.com/Perez25882/momo-ghana.git
cd momo-ghana

# Node (18+)
cd packages/node
npm ci
npm test          # builds, then runs node:test
npm run typecheck

# Python (3.9+)
cd ../python
python -m venv .venv && . .venv/bin/activate
pip install -e ".[dev]"
pytest
mypy
ruff check . && ruff format --check .
```

The tests mock all HTTP, so they need no keys and no network.

## Making a change

1. Open an issue first for anything bigger than a small fix, so we can agree on the approach.
2. Keep the Node and Python SDKs in step. A behaviour change in one needs the same change, and the same test, in the other. If you can only do one, say so in the PR and open an issue for the other.
3. Add or update tests. Every bug fix should come with a test that fails without it.
4. Update the docs and add a line under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md).
5. Keep runtime dependencies at zero. Dev dependencies are fine.

## Adding a provider

Read [docs/adding-a-provider.md](docs/adding-a-provider.md). Link the provider's official documentation in your PR.

## Commit messages

Short, imperative and specific: `Map MTN PAYER_LIMIT_REACHED to LIMIT_REACHED`, not `fix stuff`.

## Releases

Maintainers tag `vX.Y.Z` after updating the version in `packages/node/package.json`, `packages/python/pyproject.toml`, `packages/python/src/momo_ghana/__init__.py` and the changelog.

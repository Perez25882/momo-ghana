import { test } from "node:test";
import assert from "node:assert/strict";
import { toProviderUuid, uuidV5, isUuid, newReference } from "../src/index.js";

test("uuid v5 matches the RFC 4122 test vector", () => {
  // Python: uuid.uuid5(uuid.NAMESPACE_DNS, "python.org") == 886313e1-3b8a-5372-9b90-0c9aee199e5d
  assert.equal(uuidV5("python.org", "6ba7b810-9dad-11d1-80b4-00c04fd430c8"), "886313e1-3b8a-5372-9b90-0c9aee199e5d");
});

test("order ids map to a stable UUID so retries are deduplicated", () => {
  const a = toProviderUuid("ORDER-1001");
  assert.equal(a, toProviderUuid("ORDER-1001"));
  assert.notEqual(a, toProviderUuid("ORDER-1002"));
  assert.ok(isUuid(a));
  // Same constant is asserted in packages/python/tests/test_phone_money.py, so both SDKs agree.
  assert.equal(a, "864e49b9-b922-5019-a0a3-dfaa2bf2e0fe");
});

test("UUIDs pass through unchanged", () => {
  const id = newReference();
  assert.equal(toProviderUuid(id), id);
  assert.equal(toProviderUuid(id.toUpperCase()), id);
});

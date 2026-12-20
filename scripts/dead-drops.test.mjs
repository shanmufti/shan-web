// Unit tests for dead drop rules.
// Run: npm test   (node --experimental-strip-types --test scripts/*.test.mjs)
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  destroyedReason,
  isExpired,
  normalisePassphrase,
} from "../lib/dead-drop-rules.ts";

test("passphrase ignores case and extra spaces", () => {
  assert.equal(
    normalisePassphrase("  ordinary   Tuesday "),
    "ORDINARY TUESDAY",
  );
  assert.equal(normalisePassphrase("ORDINARY\tTUESDAY"), "ORDINARY TUESDAY");
  assert.equal(normalisePassphrase("   "), "");
});

test("expiry is at or after expiresAt", () => {
  const at = new Date("2026-12-19T12:00:00Z");
  assert.equal(isExpired(null, at), false);
  assert.equal(isExpired(new Date("2026-12-19T12:00:01Z"), at), false);
  assert.equal(isExpired(at, at), true);
});

test("burned vs expired is read from the burn time", () => {
  const expires = new Date("2026-12-19T12:30:00Z");
  assert.equal(
    destroyedReason(new Date("2026-12-19T12:10:00Z"), expires),
    "burned",
  );
  assert.equal(destroyedReason(expires, expires), "expired");
  assert.equal(destroyedReason(new Date(), null), "burned");
});

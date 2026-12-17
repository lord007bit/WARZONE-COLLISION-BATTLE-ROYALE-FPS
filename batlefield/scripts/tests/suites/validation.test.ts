// ============================================================
// VALIDATION — the collecting payload reader every route depends on
// ============================================================
//
// `PayloadReader` is the only thing between an untrusted JSON body and SQL, so
// its contract is pinned: it collects every problem instead of throwing on the
// first one, it never invents a value for an optional field, and `NaN` /
// `Infinity` / out-of-range numbers are rejected rather than clamped.

import assert from "node:assert/strict";
import {
  CALLSIGN_PATTERN,
  ID_PATTERN,
  MAX_CALLSIGN_LENGTH,
  MAX_ID_LENGTH,
  MIN_CALLSIGN_LENGTH,
  PayloadReader,
} from "../../../src/lib/validation";
import { suite, section, test } from "../harness";

suite("validation");

section("integer fields");

test("a good integer is read and reported valid", () => {
  const reader = new PayloadReader({ kills: 7 });
  assert.equal(reader.int("kills", { min: 0, max: 100 }), 7);
  assert.equal(reader.valid, true);
  assert.deepEqual(reader.issues, []);
});

test("missing required integers are reported, missing optional ones are not", () => {
  const reader = new PayloadReader({});
  assert.equal(reader.int("kills", { min: 0, max: 10 }), null);
  assert.equal(reader.issues.length, 1);
  assert.equal(reader.issues[0].field, "kills");

  const optional = new PayloadReader({});
  assert.equal(optional.int("kills", { min: 0, max: 10, required: false }), null);
  assert.equal(optional.valid, true, "an absent optional field is not an issue");
});

test("wrong types, floats, NaN, Infinity and out-of-range values are rejected", () => {
  const cases: [string, unknown, string][] = [
    ["kills", "7", "a numeric string is not a number"],
    ["kills", null, "null is present-but-malformed, not absent"],
    ["kills", 1.5, "floats are not integers"],
    ["kills", Number.NaN, "NaN"],
    ["kills", Number.POSITIVE_INFINITY, "Infinity"],
    ["kills", -1, "below the minimum"],
    ["kills", 11, "above the cap"],
  ];
  for (const [field, value, label] of cases) {
    const reader = new PayloadReader({ [field]: value });
    assert.equal(reader.int(field, { min: 0, max: 10 }), null, label);
    assert.equal(reader.valid, false, label);
  }
});

test("intOr falls back for absent fields but still reports bad ones", () => {
  const absent = new PayloadReader({});
  assert.equal(absent.intOr("placement", { min: 1, max: 60 }, 60), 60);
  assert.equal(absent.valid, true, "a fallback must not raise an issue");

  const malformed = new PayloadReader({ placement: 0 });
  assert.equal(malformed.intOr("placement", { min: 1, max: 60 }, 60), 60);
  assert.equal(malformed.valid, false, "a malformed value still fails the payload");
});

test("every issue is collected, not only the first", () => {
  const reader = new PayloadReader({ kills: "x", deaths: -3, assists: 5 });
  reader.int("kills", { min: 0, max: 10 });
  reader.int("deaths", { min: 0, max: 10 });
  reader.int("assists", { min: 0, max: 10 });
  assert.equal(reader.issues.length, 2);
  assert.deepEqual(reader.issues.map((i) => i.field), ["kills", "deaths"]);
});

section("booleans and strings");

test("bool honours required, fallbacks and type checks", () => {
  const good = new PayloadReader({ won: true });
  assert.equal(good.bool("won"), true);
  assert.equal(good.valid, true);

  const missing = new PayloadReader({});
  assert.equal(missing.bool("won", { fallback: true }), true);
  assert.equal(missing.valid, false, "required by default");

  const optional = new PayloadReader({});
  assert.equal(optional.bool("won", { required: false, fallback: true }), true);
  assert.equal(optional.valid, true);

  const junk = new PayloadReader({ won: "yes" });
  assert.equal(junk.bool("won"), false);
  assert.equal(junk.valid, false);
});

test("str trims, enforces length and applies the pattern", () => {
  const reader = new PayloadReader({ callsign: "  Ghost_1  " });
  assert.equal(reader.str("callsign", { minLength: 3, maxLength: 16, pattern: CALLSIGN_PATTERN }), "Ghost_1");
  assert.equal(reader.valid, true);

  const tooShort = new PayloadReader({ callsign: "ab" });
  assert.equal(tooShort.str("callsign", { minLength: 3, maxLength: 16 }), null);

  const tooLong = new PayloadReader({ callsign: "x".repeat(17) });
  assert.equal(tooLong.str("callsign", { maxLength: 16 }), null);

  const badPattern = new PayloadReader({ callsign: "bad<script>" });
  assert.equal(
    badPattern.str("callsign", { maxLength: 16, pattern: CALLSIGN_PATTERN, patternMessage: "letters only" }),
    null,
  );
  assert.equal(badPattern.issues[0].message, "letters only");

  const notString = new PayloadReader({ callsign: 42 });
  assert.equal(notString.str("callsign", { maxLength: 16 }), null);

  const empty = new PayloadReader({ callsign: "   " });
  assert.equal(empty.str("callsign", { maxLength: 16 }), null, "whitespace-only fails the min length");
});

section("nested objects and presence");

test("object() returns nested records and flags the wrong shape", () => {
  const reader = new PayloadReader({ settings: { fov: 90 }, other: 3 });
  assert.deepEqual(reader.object("settings"), { fov: 90 });
  assert.equal(reader.object("missing"), null, "absent nests are simply null");
  assert.equal(reader.object("other"), null);
  assert.equal(reader.valid, false);
  assert.equal(reader.issues[0].field, "other");
  assert.equal(new PayloadReader({ list: [] }).object("list"), null, "arrays are not objects");
});

test("has() and rawString() expose the untrusted shape without casting", () => {
  const reader = new PayloadReader({ id: "abc", count: 0, settings: { a: 1 } });
  assert.equal(reader.has("id"), true);
  assert.equal(reader.has("count"), true, "a falsy value is still present");
  assert.equal(reader.has("nope"), false);
  assert.equal(reader.rawString("id"), "abc");
  assert.equal(reader.rawString("count"), null);
  assert.equal(reader.valid, true);
});

test("a non-object body is rejected once, with every field still readable", () => {
  for (const body of [null, "text", 42, [1, 2]]) {
    const reader = new PayloadReader(body);
    assert.equal(reader.valid, false, `body ${JSON.stringify(body)} must be rejected`);
    assert.equal(reader.issues.length, 1);
    assert.equal(reader.issues[0].field, "body");
    // Reading a field adds its own issue but never throws.
    assert.equal(reader.int("kills", { min: 0, max: 1 }), null);
  }
});

test("add() lets a route record a cross-field rule", () => {
  const reader = new PayloadReader({ hits: 5, shots: 2 });
  const hits = reader.int("hits", { min: 0, max: 100 }) ?? 0;
  const shots = reader.int("shots", { min: 0, max: 100 }) ?? 0;
  if (hits > shots) reader.add("hits", "cannot exceed shots");
  assert.equal(reader.valid, false);
  assert.deepEqual(reader.issues, [{ field: "hits", message: "cannot exceed shots" }]);
});

section("shared patterns");

test("the id and callsign patterns match what the routes accept", () => {
  assert.ok(ID_PATTERN.test("abc-123_XYZ"));
  assert.ok(!ID_PATTERN.test("abc 123"));
  assert.ok(!ID_PATTERN.test("abc/../etc"));
  assert.ok(CALLSIGN_PATTERN.test("Ghost_1"));
  assert.ok(CALLSIGN_PATTERN.test("Big Boss"));
  assert.ok(!CALLSIGN_PATTERN.test("bad<script>"));
  assert.ok(MAX_ID_LENGTH >= 36, "a UUID must fit the id column");
  assert.equal(MAX_CALLSIGN_LENGTH, 16);
  assert.equal(MIN_CALLSIGN_LENGTH, 3);
});

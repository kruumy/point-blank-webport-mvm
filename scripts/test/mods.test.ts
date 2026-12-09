// node --test scripts/test/mods.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Json } from "../modMerge.ts";
import { claims } from "../mods.ts";

test("claims: the values a mod sets, by path; list entries by identity", () => {
  const base: Json = { chars: [{ id: "x", hp: 100, tags: ["a"] }], pos: [1, 2] };
  assert.deepEqual(Object.fromEntries(claims(base, { chars: [{ id: "x", hp: 120, tags: ["b"] }, { id: "y", hp: 90 }], pos: { $replace: [3, 4] }, n: 1 })), {
    "chars[id=x].id": '"x"', "chars[id=x].hp": "120", "chars[id=y].id": '"y"', "chars[id=y].hp": "90", pos: "[3,4]", n: "1",
  });
  assert.deepEqual(Object.fromEntries(claims(undefined, 5)), { "": "5" });
});

test("claims: a JSON file that is one \"$replace\" claims the whole file", () => {
  assert.deepEqual(Object.fromEntries(claims({ a: 1 }, { $replace: { b: 2 } })), { "": '{"b":2}' });
});

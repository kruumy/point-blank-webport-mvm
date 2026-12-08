// node --test scripts/test/modMerge.test.ts. The merge vectors are the same as pb-extract-tools test/mod-json.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { diffStats, idKey, merge, type Json } from "../modMerge.ts";

const MERGE: [string, Json, Json, Json][] = [
  ["objects key by key", { a: 1, b: { c: 2 } }, { b: { d: 3 }, e: 4 }, { a: 1, b: { c: 2, d: 3 }, e: 4 }],
  ["scalar: the mod wins", { a: 1 }, { a: 2 }, { a: 2 }],
  ["entries by id: merged, new ones appended", { list: [{ id: "x", v: 1 }, { id: "y", v: 2 }] }, { list: [{ id: "y", w: 3 }, { id: "z", v: 4 }] },
    { list: [{ id: "x", v: 1 }, { id: "y", v: 2, w: 3 }, { id: "z", v: 4 }] }],
  ["entries by name when one lacks an id", [{ id: 1, name: "a" }, { name: "b" }], [{ name: "b", v: 1 }], [{ id: 1, name: "a" }, { name: "b", v: 1 }]],
  ["primitives: the union", { ids: [1, 2] }, { ids: [2, 3] }, { ids: [1, 2, 3] }],
  ["objects without an id: appended unless present", [{ a: 1 }], [{ a: 1 }, { a: 2 }], [{ a: 1 }, { a: 2 }]],
  ["a repeated name is no identity: appended unless present", [{ name: "r", p: [1, 2] }, { name: "r", p: [3, 4] }], [{ name: "r", p: [5, 6] }],
    [{ name: "r", p: [1, 2] }, { name: "r", p: [3, 4] }, { name: "r", p: [5, 6] }]],
  ["type change: the mod wins", { a: [1] }, { a: { b: 1 } }, { a: { b: 1 } }],
  ["a \"__proto__\" key stays an own key", { a: 1 }, JSON.parse('{"__proto__":{"b":2}}') as Json, JSON.parse('{"a":1,"__proto__":{"b":2}}') as Json],
  ["\"$replace\": the mod's list replaces the base's", { pos: [1, 0, 3] }, { pos: { $replace: [4, 0, 3] } }, { pos: [4, 0, 3] }],
  ["\"$replace\" in a new key or entry is resolved", { a: 1, list: [{ id: "x" }] }, { b: { $replace: [1] }, list: [{ id: "y", p: { $replace: [2] } }] },
    { a: 1, b: [1], list: [{ id: "x" }, { id: "y", p: [2] }] }],
  ["a scalar over a list: the mod wins", { a: [1] }, { a: 2 }, { a: 2 }],
];

for (const [name, base, mod, want] of MERGE) test(`merge: ${name}`, () => assert.deepEqual(merge(base, mod), want));

test("idKey: first shared field, null for non-objects", () => {
  assert.equal(idKey([{ id: 1, name: "a" }], [{ id: 2, name: "b" }]), "id");
  assert.equal(idKey([{ itemId: 1 }], [{ itemId: 2, id: 3 }]), "itemId");
  assert.equal(idKey([1, 2], [3]), null);
  assert.equal(idKey([{ v: 1 }], [{ v: 2 }]), null);
  assert.equal(idKey([{ id: 1, name: "a" }, { id: 1, name: "b" }], [{ id: 2, name: "c" }]), "name");
  assert.equal(idKey([{ name: "a" }], [{ name: "b" }, { name: "b" }]), null);
});

test("diffStats: per top-level collection, its new and changed entries", () => {
  const base = { generated: "a", chars: [{ id: "x", hp: 100 }], equip: { charas: { x: { helmet: "h" } } }, tags: { a: 1 } };
  const mod = { generated: "b", chars: [{ id: "y", hp: 120 }, { id: "x", hp: 90 }], equip: { charas: { y: { helmet: null } } }, tags: { b: 2 } };
  assert.deepEqual(Object.fromEntries(diffStats(base, mod)), {
    chars: { added: 1, changed: 1 },
    equip: { added: 0, changed: 1 },
    tags: { added: 1, changed: 0 },
  });
  assert.deepEqual(Object.fromEntries(diffStats([{ id: "a" }], [{ id: "b" }])), { "": { added: 1, changed: 0 } });
});

// node --test scripts/test/frameDelta.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { BLOCK, deltaDecode, deltaEncode, deltaValid } from "../../src/mvm/frameDelta.ts";

// a size whose last block is short
const SIZE = BLOCK * 5 + 12;
const frame = (seed: number, changed: number[]) => {
  const f = new Uint8Array(SIZE);
  for (const b of changed) for (let i = b * BLOCK; i < Math.min(SIZE, (b + 1) * BLOCK); i++) f[i] = (i * 31 + seed) & 255 || 1;
  return f;
};

test("a run of frames comes back byte for byte, only the changed blocks sent", () => {
  const frames = [frame(1, []), frame(2, [0, 5]), frame(2, [0, 5]), frame(3, [2]), frame(4, [0, 1, 2, 3, 4, 5])];
  let sent = new Uint8Array(SIZE), got = new Uint8Array(SIZE);
  const sizes: number[] = [];
  for (const f of frames) {
    const d = deltaEncode(f, sent);
    sent = f;
    assert.ok(deltaValid(SIZE, d));
    got = deltaDecode(got, d) as Uint8Array<ArrayBuffer>;
    assert.deepEqual(got, f);
    sizes.push(d.length);
  }
  const head = Math.ceil(6 / 8);
  assert.deepEqual(sizes, [head, head + BLOCK + 12, head, head + 2 * BLOCK + 12, head + 5 * BLOCK + 12]);
});

test("one changed byte sends its block", () => {
  const f = new Uint8Array(SIZE);
  f[3 * BLOCK + 7] = 9;
  assert.equal(deltaEncode(f, new Uint8Array(SIZE)).length, 1 + BLOCK);
});

test("a delta of the wrong length is refused", () => {
  const d = deltaEncode(frame(1, [1]), new Uint8Array(SIZE));
  assert.ok(!deltaValid(SIZE, d.subarray(0, d.length - 1)));
  assert.ok(!deltaValid(SIZE, new Uint8Array([...d, 0])));
  assert.ok(!deltaValid(SIZE, new Uint8Array(0)));
});

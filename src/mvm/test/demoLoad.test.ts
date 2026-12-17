import { test } from "node:test";
import assert from "node:assert/strict";

let served: Uint8Array<ArrayBuffer> = new Uint8Array();
(globalThis as any).fetch = async () => ({ ok: true, body: new Blob([served]).stream() });
const { loadDemo } = await import("../../mvm/demo.ts");

const gzip = async (text: string) => new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
const head = JSON.stringify({ v: 1, map: "m", mode: "DM", date: "", pov: "a" });
const rec = (t: number) => JSON.stringify({ t, k: "leave", id: "a" });

test("a bad line is skipped and counted, the rest loads", async () => {
  served = await gzip([head, rec(0), "{not json", rec(1)].join("\n") + "\n");
  const d = await loadDemo("x.pbdemo");
  assert.deepEqual(d.recs.map((r) => r.t), [0, 1]);
  assert.equal(d.lost, 1);
});

test("a gzip cut short keeps the records decoded before the cut", async () => {
  const lines = [head, ...Array.from({ length: 4000 }, (_, i) => rec(i))];
  const full = await gzip(lines.join("\n") + "\n");
  served = full.slice(0, Math.floor(full.length * 0.6));
  const d = await loadDemo("x.pbdemo");
  assert.ok(d.recs.length > 100 && d.recs.length < 4000, `${d.recs.length} records`);
  d.recs.forEach((r, i) => assert.equal(r.t, i));
});

test("an intact demo has no lost count", async () => {
  served = await gzip([head, rec(0)].join("\n") + "\n");
  assert.equal((await loadDemo("x.pbdemo")).lost, undefined);
});

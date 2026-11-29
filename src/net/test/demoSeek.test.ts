import { test } from "node:test";
import assert from "node:assert/strict";
import type { Demo, DemoRecord } from "../../mvm/demo.ts";
import type { PlayerState } from "../../game/netAdapter.ts";

const { DemoNet } = await import("../../mvm/demoNet.ts");

// the linear versions DemoNet.seek / trackOf replaced: the oracle
function oldSeek(recs: DemoRecord[], t: number): PlayerState[] {
  const last = new Map<string, PlayerState>();
  for (let i = 0; i < recs.length && recs[i].t <= t; i++) {
    const r = recs[i];
    if (r.k === "state") last.set(r.s.id, r.s);
    else if (r.k === "leave") last.delete(r.id);
  }
  return [...last.values()];
}
function oldTrackOf(recs: DemoRecord[], id: string, t: number) {
  const tt: number[] = [], ss: PlayerState[] = [], leaves: number[] = [];
  for (const r of recs) {
    if (r.k === "state" && r.s.id === id) { tt.push(r.t); ss.push(r.s); }
    if (r.k === "leave" && r.id === id) leaves.push(r.t);
  }
  if (!tt.length) return undefined;
  const left = Math.max(-Infinity, ...leaves.filter((x) => x <= t)), from = tt.findIndex((x) => x > left);
  return from < 0 ? undefined : { t: tt.slice(from), s: ss.slice(from) };
}

test("binary-search seek and trackOf match the linear versions", () => {
  let seed = 7;
  const rnd = () => ((seed = Math.imul(seed, 1103515245) + 12345 >>> 0) / 2 ** 32);
  const recs: DemoRecord[] = [], ids = ["a", "b", "c", "d"], inGame = new Set<string>();
  for (let tick = 0; tick < 600; tick++) {
    const t = Math.round(tick * 50) / 1000;
    for (const id of ids) {
      const x = rnd();
      if (inGame.has(id) && x < 0.01) { recs.push({ t, k: "leave", id }); inGame.delete(id); continue; }
      if (!inGame.has(id) && x > 0.3) continue;
      inGame.add(id);
      if (x < 0.02) recs.push({ t, k: "equip", id, eq: { head: 701000 + tick, face: 0, beret: 0 } });
      recs.push({ t, k: "state", s: { id, name: id, team: 1, pos: [tick, 0, 0], vel: [0, 0, 0], yaw: 0, pitch: 0, crouch: false, alive: x > 0.1, hp: 100, weapon: "K-2", firing: false, t: 0 } });
      // a state and a leave on the same tick: record order decides
      if (x > 0.995) { recs.push({ t, k: "leave", id }); inGame.delete(id); }
    }
  }
  const demo: Demo = { v: 1, map: "m", mode: "DM", date: "", pov: "a", name: "x", dur: recs.at(-1)!.t, recs };
  const net = new DemoNet(demo), byId = (l: PlayerState[]) => [...l].sort((p, q) => p.id.localeCompare(q.id));
  for (let n = 0; n < 500; n++) {
    const t = n % 50 === 0 ? recs[Math.floor(rnd() * recs.length)].t : rnd() * (demo.dur + 2) - 1;
    assert.deepEqual(byId(net.seek(t)), byId(oldSeek(recs, t)), `seek ${t}`);
    for (const id of ids) assert.deepEqual(net.trackOf(id, t), oldTrackOf(recs, id, t), `trackOf ${id} ${t}`);
  }
});

test("throwsLive keeps what still shows; brokenBy lists the props broken so far", () => {
  const th = (t: number, idx: number, state: "throw" | "explode"): DemoRecord => ({ t, k: "throw", e: { actorId: "a", idx, state, weaponId: 1, pos: [0, 0, 0], vel: [0, 0, 0] } });
  const recs: DemoRecord[] = [
    th(1, 0, "throw"), // a claymore: never goes off
    th(10, 1, "throw"), th(12, 1, "explode"), // a smoke
    th(30, 2, "throw"), th(32, 2, "explode"),
    { t: 33, k: "prop", i: 4 }, { t: 40, k: "prop", i: 7 },
  ];
  const net = new DemoNet({ v: 1, map: "m", mode: "DM", date: "", pov: "a", name: "x", dur: 50, recs });
  const times = (t: number) => net.throwsLive(t, 15).map((r) => r.t);
  assert.deepEqual(times(0.5), []);
  assert.deepEqual(times(20), [1, 10, 12]); // from the open claymore on
  const noClaymore = new DemoNet({ v: 1, map: "m", mode: "DM", date: "", pov: "a", name: "x", dur: 50, recs: recs.slice(1) });
  assert.deepEqual(noClaymore.throwsLive(20, 15).map((r) => r.t), [10, 12]); // the smoke went off 8 s before
  assert.deepEqual(noClaymore.throwsLive(28, 15).map((r) => r.t), []); // its cloud is over
  assert.deepEqual(noClaymore.throwsLive(31, 15).map((r) => r.t), [30]); // in flight
  assert.deepEqual(net.brokenBy(32), []);
  assert.deepEqual(net.brokenBy(33), [4]);
  assert.deepEqual(net.brokenBy(45), [4, 7]);
});

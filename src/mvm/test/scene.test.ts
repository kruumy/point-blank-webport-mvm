import { test } from "node:test";
import assert from "node:assert/strict";
import type { DemoRecord } from "../../mvm/demo.ts";
import type { PlayerState } from "../../game/netAdapter.ts";

const { Scene, ipOf } = await import("../../mvm/scene.ts");
const { DemoNet } = await import("../../mvm/demoNet.ts");

const st = (id: string, t: number, x: number, extra: Partial<PlayerState> = {}): DemoRecord => ({
  t, k: "state", s: { id, name: id, team: 0, pos: [x, 0, 0], vel: [0, 0, 0], yaw: 0, pitch: 0, crouch: false, alive: true, hp: 100, weapon: "K-2", firing: false, t: 0, ...extra },
});

test("an unedited recording plays its own records", () => {
  const recs = [st("a", 0, 0), { t: 0.05, k: "kill", e: { killerId: "a", victimId: "b", weapon: "K-2", headshot: false, t: 0 } } as DemoRecord, st("a", 0.05, 1)];
  assert.equal(new Scene(recs).compile(), recs);
});

test("a made actor walks between two keys, its legs from the motion", () => {
  const sc = new Scene([], [{ id: "m", name: "Bot", team: 1 }], 4);
  sc.setKey("m", 0, { pos: [0, 0, 0], yaw: 0 }, "linear");
  sc.setKey("m", 2, { pos: [0, 0, -6] }); // 3 m/s forward (-z): a walk
  const recs = sc.compile(), states = recs.flatMap((r) => (r.k === "state" ? [r] : []));
  assert.ok(states.length > 100, "sampled to the scene's end");
  assert.equal(states.at(-1)!.t, 4);
  const mid = states.find((r) => Math.abs(r.t - 1) < 1e-6)!.s;
  assert.deepEqual(mid.pos.map((v) => Math.round(v * 1000) / 1000), [0, 0, -3]);
  assert.equal(mid.moving, true);
  assert.equal(mid.running, false);
  assert.equal(mid.moveDir, 0);
  assert.equal(mid.alive, true);
  const end = states.at(-1)!.s;
  assert.equal(end.moving, false, "standing after the last key");
  // DemoNet plays it as any actor
  const net = new DemoNet({ v: 2, map: "m", mode: "Scene", date: "", pov: "", name: "s", dur: 0, recs: [], actors: [{ id: "m", name: "Bot", team: 1 }], len: 4 });
  net.scene.setKey("m", 0, { pos: [5, 0, 0] });
  net.rebuild();
  assert.equal(net.demo.dur, 4);
  assert.deepEqual(net.seek(3).map((s) => s.pos[0]), [5]);
  assert.deepEqual(net.roster().map((a) => a.id), ["m"]);
});

test("a key on a recorded actor fills its motion between the ticks around it; save and load keep it", () => {
  const recs = [0, 1, 2, 3].map((i) => st("a", i * 0.05, i));
  const sc = new Scene(recs);
  sc.setKey("a", 0.075, { pos: [10, 0, 0] });
  const out = sc.compile().flatMap((r) => (r.k === "state" ? [r] : []));
  assert.ok(out.some((r) => r.s.pos[0] === 10));
  assert.ok(out.length > 4);
  const saved = sc.toRecs();
  assert.equal(saved.filter((r) => r.k === "key").length, 1);
  assert.equal(saved.filter((r) => r.k === "state").length, 4);
  const back = new Scene(saved);
  assert.deepEqual(back.compile().map((r) => r.t), sc.compile().map((r) => r.t));
});

test("simplify keeps a straight run to its ends and every change of a held channel", () => {
  const recs = Array.from({ length: 41 }, (_, i) => st("a", i * 0.05, i * 0.1, i === 20 ? { crouch: true } : {}));
  const sc = new Scene(recs);
  const removed = sc.simplify("a", 0, 2);
  const keys = sc.actors.get("a")!.keys;
  assert.ok(removed > 30);
  assert.ok(keys.some((k) => k.v.crouch === true));
  assert.ok(keys.every((k) => !k.rec));
  // the path still plays the same
  const s = sc.stateAt(sc.actors.get("a")!, 0.5);
  assert.ok(Math.abs(s.pos[0] - 1) < 0.06);
});

test("simplify on picked keys thins only those, the others kept as they were", () => {
  const recs = Array.from({ length: 41 }, (_, i) => st("a", i * 0.05, i * 0.1));
  const sc = new Scene(recs), K = sc.actors.get("a")!.keys, os = new Set(K.slice(10, 21).map((k) => k.o!)), rest = K.filter((k) => !os.has(k.o!));
  const removed = sc.simplify("a", K[10].t, K[20].t, undefined, undefined, (o) => os.has(o));
  const after = sc.actors.get("a")!.keys;
  assert.equal(removed, 9, "the picked run's ends stay");
  for (const k of rest) assert.ok(after.includes(k), `key at ${k.t} untouched`);
});

test("simplify on keys picked on one row keeps the other rows of those keys", () => {
  const recs = Array.from({ length: 41 }, (_, i) => st("a", i * 0.05, i * 0.1, { yaw: i * 0.001 }));
  const sc = new Scene(recs), K = sc.actors.get("a")!.keys, os = new Set(K.slice(10, 21).map((k) => k.o!));
  sc.simplify("a", K[10].t, K[20].t, undefined, undefined, (o, c) => os.has(o) && c !== "yaw" && c !== "pitch");
  const after = sc.actors.get("a")!.keys.filter((k) => k.t >= K[10].t - 1e-6 && k.t <= K[20].t + 1e-6);
  assert.equal(after.filter((k) => k.v.yaw !== undefined).length, 11, "every aim key stays");
  assert.ok(after.filter((k) => k.v.x !== undefined).length < 11, "the path thins");
});

test("floorSpan keys a straight leg onto a bump in the floor, and nothing on flat floor", () => {
  const made = () => {
    const sc = new Scene([], [{ id: "m", name: "Bot", team: 1 }], 4);
    sc.setKey("m", 0, { pos: [0, 0, 0] }, "linear");
    sc.setKey("m", 2, { pos: [6, 0, 0] }, "linear");
    return sc;
  };
  const flat = made();
  assert.equal(flat.floorSpan("m", 0, 2, () => 0), 0);
  const sc = made(), bump = (p: number[]) => (p[0] > 2 && p[0] < 4 ? 0.5 : 0);
  const n = sc.floorSpan("m", 0, 2, bump);
  assert.ok(n >= 2, `${n} keys`);
  const a = sc.actors.get("m")!;
  for (const t of [0.8, 1, 1.2]) assert.ok(Math.abs(sc.posAt(a, t)![1] - 0.5) < 0.05, `on the bump at ${t}`);
  for (const t of [0.3, 1.7]) assert.ok(Math.abs(sc.posAt(a, t)![1]) < 0.05, `on the floor at ${t}`);
  assert.ok(a.keys.every((k) => k.t >= 0 && k.t <= 2), "no key past the leg's ends");
});

test("undo puts an actor and the events back", () => {
  const sc = new Scene([st("a", 0, 0)]);
  const snap = sc.snapshot(["a", "n"]);
  sc.addActor({ id: "n", name: "N", team: 1 }, [{ t: 0, v: { pos: [1, 1, 1] } }]);
  sc.removeActor("a");
  sc.restore(snap);
  assert.deepEqual([...sc.actors.keys()], ["a"]);
});

test("a held channel set over a range takes every tick there and the recording carries on after it", () => {
  const recs = Array.from({ length: 10 }, (_, i) => st("a", i * 0.05, i));
  const sc = new Scene(recs), a = sc.actors.get("a")!;
  sc.setRange("a", 0.1, 0.3, { crouch: true });
  assert.deepEqual([0, 0.1, 0.2, 0.3, 0.35].map((t) => sc.stateAt(a, t).crouch), [false, true, true, true, false]);
  assert.ok(a.keys.every((k) => k.rec), "no extra key: the recorded tick after the range says crouch itself");
  sc.unsetRange("a", 0.1, 0.2, ["crouch"]);
  assert.equal(sc.stateAt(a, 0.15).crouch, false, "held from the tick before the range");
  assert.equal(sc.stateAt(a, 0.3).crouch, true, "the rest of the range keeps it");
});

test("a made player's held channel set over a range is put back after it", () => {
  const sc = new Scene([], [{ id: "m", name: "M", team: 0 }], 5);
  sc.setKey("m", 0, { pos: [0, 0, 0], crouch: false });
  sc.setRange("m", 1, 2, { crouch: true });
  const a = sc.actors.get("m")!;
  assert.deepEqual([0.5, 1.5, 3].map((t) => sc.stateAt(a, t).crouch), [false, true, false]);
});

test("a held value on a recorded run holds until the recording changes that channel", () => {
  const recs = Array.from({ length: 10 }, (_, i) => st("a", i * 0.05, i, i >= 6 ? { crouch: true } : {}));
  const sc = new Scene(recs), a = sc.actors.get("a")!;
  sc.setHold("a", 0.1, { weapon: "Colt45" });
  assert.deepEqual([0.05, 0.1, 0.3, 0.45].map((t) => sc.stateAt(a, t).weapon), ["K-2", "Colt45", "Colt45", "Colt45"]);
  sc.setHold("a", 0.1, { crouch: true });
  assert.deepEqual([0.05, 0.1, 0.25, 0.3].map((t) => sc.stateAt(a, t).crouch), [false, true, true, true]);
});

test("a move on a recorded run bends it around the playhead and fades out", () => {
  const recs = Array.from({ length: 41 }, (_, i) => st("a", i * 0.05, 0));
  const sc = new Scene(recs), a = sc.actors.get("a")!;
  sc.proportional("a", 1, 0.5, [0, 2, 0], 0);
  const y = (t: number) => sc.stateAt(a, t).pos[1];
  assert.ok(Math.abs(y(1) - 2) < 1e-6);
  assert.ok(y(0.75) > 0 && y(0.75) < 2);
  assert.equal(y(0.4), 0);
  assert.equal(y(1.6), 0);
});

test("an action block moved on a recording starts where it is dropped and is gone where it was", () => {
  const recs = Array.from({ length: 40 }, (_, i) => st("a", i * 0.05, i * 0.1, i >= 10 && i < 20 ? { torsoAction: "reload" } : { torsoAction: "idle" }));
  const sc = new Scene(recs), a = sc.actors.get("a")!;
  const r = sc.runs(a, "torsoAction", 2).find((x) => x.v === "reload")!;
  assert.deepEqual([r.a, r.b].map((v) => Math.round(v * 1000) / 1000), [0.5, 1]);
  sc.moveRun("a", { torsoAction: "reload" }, { torsoAction: "idle" }, r.a, r.b, r.a + 0.75, r.b + 0.75);
  const at = (t: number) => sc.stateAt(a, t).torsoAction;
  assert.deepEqual([0.6, 0.95, 1.25, 1.7, 1.75, 1.9].map(at), ["idle", "idle", "reload", "reload", "idle", "idle"]);
  assert.equal(sc.stateAt(a, 1.25).pos[0], 2.5, "the path is the recording's");
});

test("a weapon block moved on a recording to tick times leaves no keys: the ticks carry it", () => {
  const recs = Array.from({ length: 40 }, (_, i) => st("a", Math.round(i * 50) / 1000, i, { weaponId: i < 20 ? 1 : 2 } as Partial<PlayerState>));
  const sc = new Scene(recs), a = sc.actors.get("a")!;
  sc.moveRun("a", { weaponId: 2 }, { weaponId: 1 }, 1, Infinity, 0.5, Infinity);
  assert.deepEqual([0.45, 0.5, 0.75, 1.2].map((t) => (sc.stateAt(a, t) as { weaponId?: number }).weaponId), [1, 2, 2, 2]);
  assert.equal(a.keys.filter((k) => !k.rec).length, 0);
});

test("the Fire row shows a shot recorded as the fire action alone, with the trigger up", async () => {
  const { DOPE } = await import("../../mvm/sceneRows.ts");
  const recs = Array.from({ length: 20 }, (_, i) => st("a", Math.round(i * 50) / 1000, i, i === 5 || i === 6 ? { torsoAction: "fire" } : i >= 12 && i < 15 ? { firing: true, torsoAction: "fire" } : { torsoAction: "idle" }));
  const sc = new Scene(recs), F = DOPE.find((r) => r.c === "firing")!;
  const runs = sc.runsOf(sc.actors.get("a")!, F.group, F.val!, 1).filter((x) => F.on(x.v)).map((x) => [x.a, x.b]);
  assert.deepEqual(runs, [[0.25, 0.35], [0.6, 0.75]]);
});

test("the Zoom row's channel is the scope as recorded (through a shot until idle or a reload), and edits to it touch nothing else", () => {
  const acts = ["idle", "zoom", "zoom", "fire", "zoom", "reload", "reload", "zoom", "idle", "idle"] as const;
  const recs = acts.map((ta, i) => st("a", Math.round(i * 50) / 1000, i, { torsoAction: ta, zoomType: 2 }));
  const sc = new Scene(recs), a = sc.actors.get("a")!, on = () => sc.runs(a, "scoped", 1).filter((x) => x.v === true).map((x) => [x.a, x.b]);
  assert.deepEqual(on(), [[0.05, 0.25], [0.35, 0.4]]);
  sc.fill("a", 0.05, 0.4, { scoped: false });
  assert.deepEqual(on(), []);
  sc.fill("a", 0.1, 0.17, { scoped: true });
  assert.deepEqual(on(), [[0.1, 0.17]], "it can end inside a shot");
  assert.deepEqual(a.keys.filter((k) => k.rec).map((k) => k.v.torsoAction), acts);
});

test("simplify keeps a respawn a jump and the held changes where they were, without path keys for them", () => {
  const recs = Array.from({ length: 40 }, (_, i) => st("a", Math.round(i * 50) / 1000, i < 20 ? i * 0.1 : 50, { alive: i !== 19, crouch: i >= 10 && i < 14 }));
  const sc = new Scene(recs), a = sc.actors.get("a")!;
  const crouchAt = (t: number) => sc.stateAt(a, t).crouch;
  sc.simplify("a", 0, 2);
  assert.ok(a.keys.length < 15, `${a.keys.length} keys`);
  assert.deepEqual([0.45, 0.5, 0.65, 0.7].map(crouchAt), [false, true, true, false]);
  assert.equal(Math.round(sc.stateAt(a, 0.97).pos[0] * 1000) / 1000, 1.9, "the dead body holds until the respawn");
  assert.equal(sc.stateAt(a, 1).pos[0], 50);
  assert.ok(!a.keys.some((k) => k.t === 0.5 && k.v.x !== undefined), "the crouch's key carries no path");
});

test("a recorded tick given a blend plays it, as a key of the user's would", () => {
  const recs = [st("a", 0, 0), st("a", 1, 10), st("a", 2, 20)];
  const sc = new Scene(recs), a = sc.actors.get("a")!;
  sc.setInterp("a", [0], "constant");
  const s = sc.compile().flatMap((r) => (r.k === "state" && r.t > 0.4 && r.t < 0.6 ? [r.s.pos[0]] : []));
  assert.ok(s.length && s.every((x) => x === 0), "held at the tick's value between it and the next");
});

test("a block moved on a made player moves its keys and leaves none behind", () => {
  const sc = new Scene([]);
  sc.addActor({ id: "n", name: "N", team: 1 }, [{ t: 0, v: { pos: [0, 0, 0], crouch: false } }, { t: 4, v: { pos: [4, 0, 0] } }]);
  const a = sc.actors.get("n")!, at = (t: number) => sc.stateAt(a, t).crouch;
  sc.fill("n", 1, 2, { crouch: true });
  assert.deepEqual([0.5, 1, 1.5, 2, 3].map(at), [false, true, true, false, false]);
  sc.moveRun("n", { crouch: true }, { crouch: false }, 1, 2, 2.5, 3.5);
  assert.deepEqual([1.5, 2.2, 2.5, 3.4, 3.5].map(at), [false, false, true, true, false]);
  assert.deepEqual(a.keys.filter((k) => k.v.crouch !== undefined).map((k) => [k.t, k.v.crouch]), [[0, false], [2.5, true], [3.5, false]]);
  sc.moveRun("n", { crouch: true }, { crouch: false }, 2.5, 3.5, 2.5, 2.5);
  assert.deepEqual(a.keys.filter((k) => k.v.crouch !== undefined).map((k) => k.t), [0], "deleted: no keys left of it");
  assert.equal(a.keys.length, 2, "the pose keys stay");
});

test("a key row's diamond moves only its channels; the key's others stay", () => {
  const sc = new Scene([]);
  sc.addActor({ id: "n", name: "N", team: 1 }, [{ t: 0, v: { pos: [0, 0, 0], yaw: 0 } }, { t: 2, v: { pos: [4, 0, 0], yaw: 1 } }, { t: 3, v: { yaw: 2 } }]);
  const a = sc.actors.get("n")!, o2 = a.keys[1].o!;
  const os = sc.moveChans("n", [o2], ["x", "y", "z", "vel"], 1);
  assert.deepEqual(a.keys.map((k) => [k.t, Object.keys(k.v).sort().join()]), [[0, "x,y,yaw,z"], [2, "yaw"], [3, "x,y,yaw,z"]], "landed in the key at 3");
  assert.deepEqual(os, [a.keys[2].o]);
  sc.moveChans("n", [a.keys[1].o!], ["yaw", "pitch"], 0.5);
  assert.deepEqual(a.keys.map((k) => k.t), [0, 2.5, 3], "the key left empty went");
});

test("a block open to the end stays open when moved", () => {
  const sc = new Scene([]);
  sc.addActor({ id: "n", name: "N", team: 1 }, [{ t: 0, v: { pos: [0, 0, 0] } }, { t: 2, v: { alive: false, hp: 0 } }]);
  const a = sc.actors.get("n")!;
  sc.moveRun("n", { alive: false, hp: 0 }, { alive: true, hp: 100 }, 2, Infinity, 3, Infinity);
  assert.deepEqual([1, 2.5, 3, 9].map((t) => sc.stateAt(a, t).alive), [true, true, false, false]);
});

test("a player hidden over a range leaves the match there and comes back after it", () => {
  const recs = Array.from({ length: 40 }, (_, i) => st("a", i * 0.05, i));
  const sc = new Scene(recs);
  sc.setRange("a", 0.5, 1, { hidden: true });
  const out = sc.compile(), leaves = out.filter((r) => r.k === "leave");
  assert.deepEqual(leaves.map((r) => r.t), [0.5]);
  const states = out.flatMap((r) => (r.k === "state" ? [r] : []));
  assert.ok(!states.some((r) => r.t >= 0.5 - 1e-9 && r.t <= 1 + 1e-9), "no state while hidden");
  assert.ok(states.some((r) => r.t > 1 && r.t < 1.1), "back right after it");
  assert.ok(states.every((r) => r.s.hidden === undefined));
  const net = new DemoNet({ v: 2, map: "m", mode: "Scene", date: "", pov: "", name: "s", dur: 0, recs: sc.toRecs() });
  assert.deepEqual([0.3, 0.7, 1.5].map((t) => net.seek(t).length), [1, 0, 1]);
});

test("an ease key leaves slowly and arrives slowly, through the same middle", () => {
  const sc = new Scene([], [{ id: "m", name: "M", team: 0 }], 2);
  sc.setKey("m", 0, { pos: [0, 0, 0] }, "ease");
  sc.setKey("m", 1, { pos: [10, 0, 0] }, "ease");
  const a = sc.actors.get("m")!, x = (t: number) => sc.stateAt(a, t).pos[0];
  assert.ok(x(0.1) < 0.5, "slow out");
  assert.ok(Math.abs(x(0.5) - 5) < 1e-9);
  assert.ok(x(0.9) > 9.5, "slow in");
});

test("an eased key slows the curve coming into it too, not only the one leaving it", () => {
  const sc = new Scene([], [{ id: "m", name: "M", team: 0 }], 2);
  sc.setKey("m", 0, { pos: [0, 0, 0] }, "linear");
  sc.setKey("m", 1, { pos: [10, 0, 0] }, "ease");
  const a = sc.actors.get("m")!, x = (t: number) => sc.stateAt(a, t).pos[0];
  assert.ok(Math.abs(x(0.01) - 0.1) < 0.01, "leaves the linear key at the chord's speed");
  assert.ok(10 - x(0.99) < 0.01, "arrives at the eased key flat");
});

test("a Fire block with a grenade in hand throws it, unless the recording threw there", () => {
  const nade = { weaponId: 407001, weapon: "K-400" };
  const recs = Array.from({ length: 20 }, (_, i) => st("a", i * 0.1, 0, { ...nade, torsoAction: i === 5 || i === 15 ? "fire" : "idle", firing: false }));
  recs.push({ t: 1.5, k: "throw", e: { actorId: "a", idx: 0, state: "throw", weaponId: 407001, pos: [0, 1.5, 0], vel: [0, 0, -18] } } as DemoRecord);
  const sc = new Scene(recs);
  sc.setThrowable((id) => (id === 407001 ? { speed: 18, fuse: 2 } : undefined));
  sc.touch("a");
  const th = sc.compile().flatMap((r) => (r.k === "throw" ? [[r.t, r.e.state] as const] : []));
  assert.deepEqual(th, [[0.5, "throw"], [1.5, "throw"], [2.5, "explode"]], "a throw at the Fire block's start, its blast a fuse later; the recorded one alone at 1.5");
  const made = sc.compile().flatMap((r) => (r.k === "throw" && r.t !== 1.5 ? [r.e.idx] : []));
  assert.ok(made.every((i) => i >= 256), "its index is apart from the recorded throws' (slot * 16 + seq % 16)");
});

test("health holds between keys unless its row blends; a row's blend leaves the others' alone", () => {
  const sc = new Scene([], [{ id: "m", name: "Bot", team: 0 }], 3);
  sc.setKey("m", 0, { pos: [0, 0, 0], hp: 100 });
  sc.setKey("m", 2, { pos: [2, 0, 0], hp: 0 });
  const a = sc.actors.get("m")!;
  assert.equal(sc.channelAt(a, "hp", 1), 100, "held by default");
  sc.setInterp("m", [0], "linear", ["hp"]);
  assert.equal(sc.channelAt(a, "hp", 1), 50);
  assert.equal(ipOf(a.keys[0], "x"), "bezier", "the position row keeps its blend");
});

test("moveChans with a time map stretches keys about a pivot, the row's channels only", () => {
  const sc = new Scene([], [{ id: "m", name: "Bot", team: 0 }], 10);
  for (const t of [1, 2, 3]) sc.setKey("m", t, { pos: [t, 0, 0], hp: 100 });
  const a = sc.actors.get("m")!, os = a.keys.map((k) => k.o!);
  sc.moveChans("m", os, ["x", "y", "z", "vel"], (t) => 1 + (t - 1) * 2);
  assert.deepEqual(a.keys.filter((k) => k.v.x !== undefined).map((k) => [k.t, k.v.x]), [[1, 1], [3, 2], [5, 3]]);
  assert.deepEqual(a.keys.filter((k) => k.v.hp !== undefined).map((k) => k.t), [1, 2, 3], "health keys stay put");
});

test("offsetKeys changes the picked keys by as much, or to a typed value, health kept in range", () => {
  const sc = new Scene([], [{ id: "m", name: "Bot", team: 0 }], 10);
  for (const t of [1, 2, 3]) sc.setKey("m", t, { pos: [t, 0, 0], yaw: 0, hp: 90 });
  const a = sc.actors.get("m")!, os = a.keys.slice(0, 2).map((k) => k.o!);
  assert.equal(sc.offsetKeys("m", os, { z: 2, hp: 20 }), 2);
  assert.deepEqual(a.keys.map((k) => [k.v.z, k.v.hp]), [[2, 100], [2, 100], [0, 90]]);
  sc.offsetKeys("m", os, { z: 7, hp: 40 }, { abs: true });
  assert.deepEqual(a.keys.map((k) => [k.v.x, k.v.z, k.v.hp]), [[1, 7, 40], [2, 7, 40], [3, 0, 90]], "typed: set, the other axes kept");
});

test("a hit's point follows its victim when the victim is moved and turned", () => {
  const sc = new Scene([st("v", 0, 0, { pos: [10, 0, 0], yaw: 0 }), st("v", 2, 0, { pos: [10, 0, 0], yaw: 0 }),
    { t: 1, k: "hit", e: { attackerId: "x", victimId: "v", weapon: "K-2", zone: "torso", baseDamage: 30, helmetPenetrate: 0, falloff: 1, point: [10.3, 1.2, 0], t: 1000 } } as DemoRecord]);
  const e = sc.compile().find((r) => r.k === "hit")!.e as import("../../game/netAdapter.ts").HitEvent;
  sc.offsetKeys("v", sc.actors.get("v")!.keys.map((k) => k.o!), { z: 5, yaw: Math.PI / 2 });
  const p = sc.hitPoint(e, 1);
  assert.deepEqual(p.map((x) => Math.round(x * 1000) / 1000), [10, 1.2, 4.7]);
});

test("position axes are channels of their own: an X key retimes alone, and an older file's pos keys load as x, y, z", () => {
  const sc = new Scene([{ t: 1, k: "key", id: "m", v: { pos: [1, 2, 3] }, ips: { pos: "linear" } } as unknown as DemoRecord], [{ id: "m", name: "Bot", team: 0 }], 10);
  const a = sc.actors.get("m")!;
  assert.deepEqual([a.keys[0].v.x, a.keys[0].v.y, a.keys[0].v.z, ipOf(a.keys[0], "y")], [1, 2, 3, "linear"]);
  sc.setKey("m", 3, { pos: [5, 2, 3] });
  sc.moveChans("m", [a.keys[1].o!], ["x"], 1);
  assert.deepEqual(a.keys.map((k) => [k.t, k.v.x, k.v.y]), [[1, 1, 2], [3, undefined, 2], [4, 5, undefined]]);
  assert.deepEqual(sc.stateAt(a, 4).pos, [5, 2, 3], "the state still carries the whole place");
  assert.equal(sc.toRecs().find((r) => r.k === "key" && r.t === 4)?.k, "key");
});

test("a curve that overshoots its keys keeps health and aim in range", () => {
  const sc = new Scene([], [{ id: "m", name: "M", team: 0 }], 3);
  for (const [t, hp, p] of [[0, 100, 0], [1, 100, 1.5], [1.2, 20, -1.5]] as const) sc.setKey("m", t, { pos: [0, 0, 0], hp, pitch: p }, "bezier", { hp: "bezier" });
  const a = sc.actors.get("m")!, hs = [], ps = [];
  for (let t = 0; t <= 1.2; t += 0.01) { const s = sc.stateAt(a, t); hs.push(s.hp); ps.push(s.pitch); }
  assert.ok(hs.every((h) => h >= 0 && h <= 100), `hp ${Math.min(...hs)}..${Math.max(...hs)}`);
  assert.ok(ps.every((p) => Math.abs(p) <= (89 * Math.PI) / 180 + 1e-9));
});

test("a recorded trigger-up shot moved as the theater moves it leaves no shot behind", async () => {
  const { DOPE } = await import("../../mvm/sceneRows.ts");
  const sc = new Scene(Array.from({ length: 10 }, (_, i) => st("a", i / 10, i, { torsoAction: i === 2 ? "fire" : "idle" })));
  const A = sc.actors.get("a")!, F = DOPE.find((r) => r.c === "firing")!;
  const shots = () => sc.runsOf(A, F.reads ?? F.group, F.val!, 1).filter((x) => F.on(x.v)).map((x) => [x.a, x.b]);
  assert.deepEqual(shots(), [[0.2, 0.3]]);
  // Theater.placeBlock: groupAt reads the recorded "fire" as the trigger, moveRun moves it, clearFire takes the "fire" off
  sc.moveRun("a", { firing: true, heavy: false }, { firing: false, heavy: false }, 0.2, 0.3, 0.6, 0.7);
  sc.unsetRange("a", 0.2, 0.3 - 1e-3, ["torsoAction"], (v) => v === "fire");
  assert.deepEqual(shots(), [[0.6, 0.7]]);
});

/** the scene as a save and a reload give it back */
const reload = (sc: InstanceType<typeof Scene>) => new Scene(JSON.parse(JSON.stringify(sc.toRecs())), JSON.parse(JSON.stringify(sc.defs())), sc.len);
const ticks = (id: string, from: number, to: number, extra: Partial<PlayerState> = {}) => Array.from({ length: Math.round((to - from) * 20) + 1 }, (_, i) => st(id, Math.round((from + i / 20) * 1000) / 1000, i * 0.1, extra));

test("a recorded player decimated from end to end survives a save, as a recorded one", () => {
  const sc = new Scene([...ticks("a", 0, 2), ...ticks("b", 0, 2)]);
  sc.simplify("a", 0, 2);
  assert.ok(sc.actors.get("a")!.keys.every((k) => !k.rec));
  const back = reload(sc);
  assert.deepEqual([...back.actors.keys()].sort(), ["a", "b"]);
  assert.ok(!back.actors.get("a")!.made);
  assert.deepEqual(back.actors.get("a")!.keys.map((k) => k.t), sc.actors.get("a")!.keys.map((k) => k.t));
  assert.deepEqual(new Scene(ticks("a", 0, 2)).defs(), [], "an untouched recording needs no header entry");
});

test("edits on recorded ticks alone play after a save: a player hidden throughout, a throw, a blend", () => {
  const hid = new Scene(ticks("a", 0, 2));
  hid.fill("a", 0, Infinity, { hidden: true });
  assert.equal(reload(hid).compile().filter((r) => r.k === "state").length, 0);
  const thr = new Scene(ticks("a", 0, 2, { weaponId: 407001 }));
  thr.fill("a", 0.5, 0.6, { firing: true, heavy: false });
  const back = reload(thr);
  back.setThrowable(() => ({ speed: 18, fuse: 1 }));
  assert.equal(back.compile().filter((r) => r.k === "throw").length, 2);
  const ip = new Scene(ticks("a", 0, 2));
  ip.setInterp("a", [10], "constant");
  assert.equal(ipOf(reload(ip).actors.get("a")!.keys[10], "x"), "constant");
});

test("a player who left stays gone until its next key, decimated or not", () => {
  const sc = new Scene([...ticks("a", 0, 2), { t: 2, k: "leave", id: "a" }, ...ticks("a", 10, 12)]);
  sc.simplify("a", 0, 12);
  const t = sc.compile().flatMap((r) => (r.k === "state" ? [r.t] : []));
  assert.ok(!t.some((x) => x >= 2 && x < 10), "no state after the leave");
  assert.ok(t.some((x) => x >= 10));
});

test("a new scene length is the made players' too: shorter ends sooner, longer leaves them standing", () => {
  const sc = new Scene([], [{ id: "m", name: "M", team: 0 }], 30);
  sc.setKey("m", 0, { pos: [0, 0, 0] }, "linear");
  sc.setKey("m", 5, { pos: [15, 0, 0] }, "linear");
  assert.equal(sc.dur(sc.compile()), 30);
  sc.len = 5;
  assert.equal(sc.dur(sc.compile()), 5);
  sc.len = 6;
  const last = sc.compile().at(-1)!;
  assert.deepEqual([last.t, last.k === "state" && last.s.moving], [6, false]);
});

test("a made player hidden for the whole scene has no state at all, and the scene keeps its length", () => {
  const sc = new Scene([], [{ id: "m", name: "M", team: 0 }], 10);
  sc.setKey("m", 0, { pos: [0, 0, 0] });
  sc.fill("m", 0, Infinity, { hidden: true });
  assert.equal(sc.compile().length, 0);
  sc.fill("m", 0, Infinity, { hidden: false });
  assert.equal(sc.dur(sc.compile()), 10);
});

test("a key moved onto another keeps its own blend, and the other's rows keep theirs", () => {
  const sc = new Scene([], [{ id: "m", name: "M", team: 0 }], 5);
  sc.setKey("m", 1, { pos: [0, 0, 0] });
  sc.setKey("m", 2, { yaw: 1 }, "linear");
  const a = sc.actors.get("m")!;
  sc.moveChans("m", [a.keys[1].o!], ["yaw", "pitch"], -1);
  assert.equal(a.keys.length, 1);
  assert.deepEqual([ipOf(a.keys[0], "x"), ipOf(a.keys[0], "yaw")], ["bezier", "linear"]);
});

test("an edit that changes nothing reads as unchanged; undoing a delete keeps the players' order", () => {
  const sc = new Scene([...ticks("a", 0, 2), st("b", 0, 0), st("c", 0, 0)]);
  const s0 = sc.snapshot(["a"]);
  sc.removeKeys("a", []);
  assert.ok(sc.unchanged(s0));
  sc.simplify("a", 0, 2);
  assert.ok(!sc.unchanged(s0));
  const s1 = sc.snapshot(["a"]);
  sc.simplify("a", 0, 2);
  assert.ok(sc.unchanged(s1), "thinned already");
  sc.removeActor("a");
  sc.restore(s1);
  assert.deepEqual([...sc.actors.keys()], ["a", "b", "c"]);
});

test("an edit that changes nothing, or one undone, leaves a player playing its recording", () => {
  const sc = new Scene(ticks("a", 0, 2)), s = sc.snapshot(["a"]);
  sc.removeKeys("a", []);
  sc.untouch(s);
  assert.deepEqual(sc.defs(), []);
  sc.setKey("a", 1, { yaw: 1 });
  assert.equal(sc.defs().length, 1);
  sc.restore(s);
  assert.deepEqual(sc.defs(), []);
});

test("a channel taken off a key takes its blend along", () => {
  const sc = new Scene([], [{ id: "m", name: "M", team: 0 }], 4), a = sc.actors.get("m")!;
  sc.setKey("m", 1, { pos: [0, 0, 0], yaw: 0 });
  sc.setInterp("m", [0], "constant", ["yaw"]);
  sc.unsetKey("m", 1, ["yaw"]);
  sc.setKey("m", 1, { yaw: 1 });
  assert.equal(ipOf(a.keys[0], "yaw"), "bezier");
});

test("a made player that left does not come back at the scene's end", () => {
  const sc = new Scene([{ t: 2, k: "leave", id: "m" }], [{ id: "m", name: "M", team: 0 }], 10);
  sc.setKey("m", 0, { pos: [0, 0, 0] });
  assert.ok(sc.compile().every((r) => r.k !== "state" || r.t < 2));
});

test("an object keys as a player does, but plays no state and is no player", () => {
  const sc = new Scene([], [{ id: "p", name: "Crate", team: 0, kind: "prop", obj: { model: "box" } }, { id: "l", name: "Lamp", team: 0, kind: "light", obj: { light: "spot", shadow: true } }], 4);
  sc.setKey("p", 0, { pos: [0, 0, 0], scale: 1, roll: 0 }, "linear");
  sc.setKey("p", 2, { pos: [4, 0, 0], scale: 3, roll: Math.PI });
  sc.setKey("l", 0, { pos: [0, 3, 0], color: [1, 0, 0], power: 2 }, "linear");
  sc.setKey("l", 1, { color: [0, 0, 1], power: 6 });
  assert.equal(sc.compile().length, 0, "no records: the theater draws objects itself");
  const p = sc.objAt(sc.actors.get("p")!, 1), l = sc.objAt(sc.actors.get("l")!, 0.5);
  assert.deepEqual(p.pos, [2, 0, 0]);
  assert.equal(p.scale, 2);
  assert.ok(Math.abs(p.roll - Math.PI / 2) < 1e-9, "roll blends");
  assert.deepEqual(l.color, [0.5, 0, 0.5]);
  assert.equal(l.power, 4);
  assert.equal(l.range, 8, "unkeyed: the object default");
  // saved and loaded back: kind and settings in the header, keys as key records
  const again = new Scene(sc.toRecs(), sc.defs(), 4);
  assert.deepEqual(again.actors.get("l")?.obj, { light: "spot", shadow: true });
  assert.equal(again.actors.get("p")?.kind, "prop");
  assert.deepEqual(again.objAt(again.actors.get("p")!, 1).pos, [2, 0, 0]);
  const net = new DemoNet({ v: 2, map: "m", mode: "Scene", date: "", pov: "", name: "s", dur: 0, recs: sc.toRecs(), actors: sc.defs(), len: 4 });
  assert.deepEqual(net.roster(), []);
});

test("an FX spawner fires at each Emit block's start, and on its repeat while the block lasts", () => {
  const sc = new Scene([], [{ id: "f", name: "Boom", team: 0, kind: "fx", obj: { fx: "Exp_Gr_01", every: 0.5 } }], 10);
  sc.setKey("f", 0, { pos: [0, 0, 0] });
  sc.fill("f", 1, 2.2, { emit: true });
  sc.fill("f", 5, 5.1, { emit: true });
  const a = sc.actors.get("f")!;
  assert.deepEqual(sc.emitTimes(a, -1, 10), [1, 1.5, 2, 5]);
  assert.deepEqual(sc.emitTimes(a, 1, 1.6), [1.5], "(from, to]: a step fires what it crossed");
  assert.equal(sc.objAt(a, 3).emit, false, "a block ends: emit back to its rest");
});

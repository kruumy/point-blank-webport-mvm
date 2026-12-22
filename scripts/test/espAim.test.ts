// node --test scripts/test/espAim.test.ts: the esp-aim mod's logic (mvm/mods/esp-aim)
import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { Aim, DEG, Trigger, angleBetween, anglesTo, dirOf, rayBodies, rayBox, wrap } from "../../mvm/mods/esp-aim/aim.js";
import { corners, links, project, screenRect } from "../../mvm/mods/esp-aim/esp.js";
import { RecoilShare } from "../../src/game/recoilShare.ts";
import { ITEMS, defaults, normalize } from "../../mvm/mods/esp-aim/settings.js";

type V = { x: number; y: number; z: number };
const v = (x: number, y: number, z: number): V => ({ x, y, z });
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const Q = { x: 0, y: 0, z: 0, w: 1 };
const box = (zone: string, center: V, h = 0.15, bone: object | null = null, quat = Q) => ({ zone, center, quat, half: v(h, h, h), bone });
const body = (id: string, x: number, z: number, hp = 100) => ({ id, hp, boxes: [box("head", v(x, 1.6, z)), box("torso", v(x, 1.2, z), 0.25), box("limb", v(x, 0.5, z))] });
const eye = v(0, 1.6, 0);
const frame = (o = {}) => ({ dt: 1 / 60, turn: { yaw: 0, pitch: 0 }, hiddenRecoil: 0, ...o });
const S = (o = {}) => ({ ...defaults(), ...o });
const all = () => true;

/** runs the assist `n` frames from `view`; returns the view it ends on */
function run(aim: Aim, s: object, bodies: (i: number) => object[], view: { yaw: number; pitch: number }, n: number, f = {}, sees: (p: V) => boolean = all) {
  for (let i = 0; i < n; i++) {
    const t = aim.step(s, frame(f), bodies(i), eye, view, true, sees);
    view = { yaw: view.yaw + t.yaw, pitch: view.pitch + t.pitch };
  }
  return view;
}

test("angles: the game's yaw and pitch, wrapped", () => {
  assert.deepEqual(Object.values(anglesTo(eye, v(0, 1.6, -5))).map((a) => Math.abs(a)), [0, 0]);
  near(anglesTo(eye, v(-5, 1.6, 0)).yaw, Math.PI / 2); // the left is a positive yaw
  near(anglesTo(eye, v(0, 6.6, -5)).pitch, Math.PI / 4);
  near(wrap(3 * Math.PI / 2), -Math.PI / 2);
  near(wrap(-7), -7 + 2 * Math.PI);
  const d = dirOf(0.4, 0.3), a = anglesTo(v(0, 0, 0), d);
  near(a.yaw, 0.4); near(a.pitch, 0.3);
  near(angleBetween({ yaw: Math.PI - 0.05, pitch: 0 }, { yaw: -Math.PI + 0.05, pitch: 0 }), 0.1);
});

test("rayBox: turned boxes, from inside, misses and what is behind", () => {
  near(rayBox(v(0, 0, 0), v(0, 0, -1), box("head", v(0, 0, -5), 1))!, 4);
  assert.equal(rayBox(v(0, 0, 0), v(0, 0, 1), box("head", v(0, 0, -5), 1)), null);
  assert.equal(rayBox(v(1.2, 0, 0), v(0, 0, -1), box("head", v(0, 0, -5), 1)), null);
  const turned = { x: 0, y: Math.sin(Math.PI / 8), z: 0, w: Math.cos(Math.PI / 8) }; // 45 deg: its edge reaches sqrt 2
  near(rayBox(v(1.2, 0, 0), v(0, 0, -1), box("head", v(0, 0, -5), 1, null, turned))!, 5 - (Math.SQRT2 - 1.2));
  assert.equal(rayBox(v(0, 0, -5), v(0, 0, -1), box("head", v(0, 0, -5), 1)), 0);
  const hit = rayBodies(eye, v(0, 0, -1), [body("far", 0, -20), body("near", 0, -10)]);
  assert.equal(hit!.body.id, "near");
  assert.equal(rayBodies(eye, v(0, 0, -1), [body("far", 0, -20)], 10), null);
});

test("rayBox and corners: as three.js has them, for boxes turned any way", () => {
  for (let i = 1; i < 40; i++) {
    const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(i * 1.3, i * 0.7, i * 2.1)), center = new THREE.Vector3(Math.sin(i) * 0.4, Math.cos(i) * 0.3, -4);
    const half = new THREE.Vector3(0.3, 0.6, 0.15), m = new THREE.Matrix4().compose(center, quat, new THREE.Vector3(1, 1, 1));
    const local = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, 0, -1)).applyMatrix4(m.clone().invert());
    const want = local.intersectBox(new THREE.Box3(half.clone().negate(), half), new THREE.Vector3()), got = rayBox(v(0, 0, 0), v(0, 0, -1), { center, quat, half });
    assert.equal(got === null, want === null, `box ${i}`);
    if (want) near(got!, want.applyMatrix4(m).length());
    const c = corners({ center, quat, half });
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
      const p = new THREE.Vector3(x, y, z).multiply(half).applyMatrix4(m);
      assert.ok(c.some((q: V) => p.distanceTo(new THREE.Vector3(q.x, q.y, q.z)) < 1e-6));
    }
  }
});

test("lock: on the head at once without smoothing, minus the recoil the camera hides", () => {
  const s = S({ aimMode: "lock", aimSmooth: 0, aimAt: "head", aimFov: 20 }), want = anglesTo(eye, v(1, 1.6, -10));
  const end = run(new Aim(), s, () => [body("a", 1, -10)], { yaw: 0, pitch: 0.02 }, 1, { hiddenRecoil: 0.03 });
  near(end.yaw, want.yaw); near(end.pitch, want.pitch - 0.03);
});

test("lock: a strafing target is followed without lag once it is on", () => {
  const s = S({ aimMode: "lock", aimSmooth: 80, aimAt: "head", aimFov: 20 }), at = (i: number) => (i / 60) * 5 - 1;
  const end = run(new Aim(), s, (i) => [body("a", at(i), -10)], { yaw: 0, pitch: 0 }, 60);
  near(end.yaw, anglesTo(eye, v(at(59), 1.6, -10)).yaw, 0.1 * DEG);
});

test("assist: eases onto the body, and leaves the view alone out of reach, out of sight or not asked", () => {
  const s = S({ aimFov: 10, aimAt: "body" }), b = () => [body("a", 1, -10)], want = anglesTo(eye, v(1, 1.2, -10)), start = { yaw: 0, pitch: 0 };
  const one = run(new Aim(), s, b, start, 1), end = run(new Aim(), s, b, start, 180);
  assert.ok(angleBetween(one, want) > angleBetween(start, want) * 0.95, "no snap on the first frame");
  assert.ok(angleBetween(end, want) < 0.3 * DEG);
  assert.deepEqual(run(new Aim(), s, () => [body("a", 5, -10)], start, 30), start);
  assert.deepEqual(run(new Aim(), s, b, start, 30, {}, () => false), start);
  assert.deepEqual(new Aim().step(s, frame(), b(), eye, start, false, all), { yaw: 0, pitch: 0 });
});

test("assist: a mouse turn away from the target gets out", () => {
  const s = S({ aimFov: 8, aimStrength: 100 }), aim = new Aim(), turn = 3 / 60; // 3 rad/s
  let view = run(aim, s, () => [body("a", 0, -10)], { yaw: 0, pitch: 0 }, 60);
  for (let i = 0; i < 20; i++) {
    view = { yaw: view.yaw + turn, pitch: view.pitch };
    const t = aim.step(s, frame({ turn: { yaw: turn, pitch: 0 } }), [body("a", 0, -10)], eye, view, true, all);
    view = { yaw: view.yaw + t.yaw, pitch: view.pitch + t.pitch };
  }
  assert.ok(view.yaw > 0.5, `stuck at ${view.yaw}`);
  assert.equal(aim.target, null);
});

test("picks: crosshair, distance or health; the target it has is kept over a slightly better one", () => {
  const near1 = body("near", 1, -8, 90), cross = body("cross", 0.4, -20, 80), weak = body("weak", -2.5, -18, 5), list = [near1, cross, weak];
  const first = (aimFirst: string) => { const a = new Aim(); a.step(S({ aimFirst, aimFov: 15 }), frame(), list, eye, { yaw: 0, pitch: 0 }, true, all); return a.target; };
  assert.deepEqual(["crosshair", "distance", "health"].map(first), ["cross", "near", "weak"]);
  const a = new Aim(), s = S({ aimFov: 15, aimAt: "head" }), view = { yaw: 0, pitch: 0 };
  a.step(s, frame(), [body("a", 1, -10)], eye, view, true, all);
  a.step(s, frame(), [body("a", 1, -10), body("b", -0.9, -10)], eye, view, true, all);
  assert.equal(a.target, "a");
  a.step(s, frame(), [body("a", 1, -10), body("b", -0.2, -10)], eye, view, true, all);
  assert.equal(a.target, "b");
});

test("a target behind something is waited for, then given up", () => {
  const a = new Aim(), s = S({ aimFov: 15 }), list = [body("a", 0.5, -10), body("b", -1, -10)], view = { yaw: 0, pitch: 0 }, hidden = (p: V) => p.x < 0;
  a.step(s, frame(), list, eye, view, true, all);
  assert.equal(a.target, "a");
  a.step(s, frame(), list, eye, view, true, hidden);
  assert.equal(a.target, "a");
  for (let i = 0; i < 20; i++) a.step(s, frame(), list, eye, view, true, hidden);
  assert.equal(a.target, "b");
});

/** a weapon as the game reports it: a pull while it is ready fires `burst` shots, `gap` frames each. Returns the trigger and the shots, per frame */
function shootWith(fireMode: string, gap: number, burst: number, line: (i: number) => boolean, n: number) {
  const s = S({ triggerDelay: 50 }), t = new Trigger(), down: boolean[] = [], shots: number[] = [];
  let busy = 0, was = false;
  for (let i = 0; i < n; i++) {
    const d = t.step(s, 1 / 60, line(i), { fireMode, ready: busy === 0 });
    if (busy > 0) busy--;
    else if (d && (!was || fireMode === "auto")) { shots.push(i); busy = gap * burst; }
    down.push(d);
    was = d;
  }
  return { down, shots, t };
}

test("auto-fire: after the reaction time; an automatic holds, others pull again once the weapon is ready", () => {
  const auto = shootWith("auto", 5, 1, () => true, 30);
  assert.deepEqual(auto.down, auto.down.map((_, i) => i >= 2));
  const semi = shootWith("semi", 5, 1, () => true, 30);
  assert.deepEqual(semi.shots, [2, 9, 16, 23]);
  // the trigger stays down through a burst
  const burst = shootWith("burst", 5, 3, () => true, 40);
  assert.deepEqual(burst.shots, [2, 19, 36]);
  assert.ok(burst.down.slice(2, 18).every(Boolean));
  assert.equal(burst.down[18], false);
});

test("auto-fire: off the line it lets go and the reaction time starts again; it counts as firing between two pulls", () => {
  const r = shootWith("semi", 5, 1, (i) => i !== 5, 12);
  assert.equal(r.down[5], false);
  assert.deepEqual([r.down[6], r.down[7]], [false, false]);
  const t = new Trigger(), s = S({ triggerDelay: 0 }), w = (ready: boolean) => ({ fireMode: "semi", ready });
  assert.deepEqual([t.step(s, 0.01, true, w(true)), t.firing], [true, true]);
  assert.deepEqual([t.step(s, 0.01, true, w(true)), t.firing], [false, true]);
  assert.deepEqual([t.step(s, 0.01, false, w(true)), t.firing], [false, false]);
});

test("recoil share: the view comes back to where it was, also when the share changes on the way", () => {
  const go = (steps: [number, number][]) => { const r = new RecoilShare(); return steps.reduce((v, [d, k]) => v + r.add(d, k), 0); };
  near(go([[2, 1], [1, 1], [-1, 1]]), 2);
  near(go([[2, 0.25]]), 0.5);
  near(go([[2, 1], [-0.5, 0], [-1.5, 0]]), 0);
  near(go([[2, 0], [-1, 1], [-1, 1]]), 0);
  near(go([[2, 1], [2, 0], [-2, 0.5], [-2, 1]]), 0);
  near(go([[1, 1], [-2, 0.5], [1, 0]]), 0); // through the middle, to the other side
});

test("projection: the middle of the view, what is behind, the rectangle and the box corners", () => {
  // a 90 deg camera at the origin, looking down -Z (near 0.1, far 100)
  const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1.002, -1, 0, 0, -0.2002, 0];
  assert.deepEqual(project(m, v(0, 0, -5), 200, 100), { x: 100, y: 50 });
  assert.deepEqual(project(m, v(5, 5, -5), 200, 100), { x: 200, y: 0 });
  assert.equal(project(m, v(0, 0, 5), 200, 100), null);
  const r = screenRect(m, [box("head", v(0, 0, -5), 1)], 200, 100)!;
  near(r.l, 75); near(r.r, 125); near(r.t, 37.5); near(r.b, 62.5);
  assert.equal(screenRect(m, [box("head", v(50, 0, -5), 1)], 200, 100), null);
  assert.equal(screenRect(m, [box("head", v(0, 0, 0), 1)], 200, 100), null);
  assert.equal(screenRect(m, [], 200, 100), null);
  const c = corners(box("head", v(1, 2, 3), 1));
  assert.equal(c.length, 8);
  assert.ok(c.every((p) => Math.abs(p.x - 1) === 1 && Math.abs(p.y - 2) === 1 && Math.abs(p.z - 3) === 1));
});

test("skeleton: each bone to the nearest one over it with a hitbox", () => {
  const root = { parent: null }, spine = { parent: root }, twist = { parent: spine }, arm = { parent: twist };
  assert.deepEqual(links([box("torso", v(0, 0, 0), 1, root), box("limb", v(0, 0, 0), 1, arm), box("torso", v(0, 0, 0), 1, spine)]), [[2, 1], [0, 2]]);
  assert.deepEqual(links([box("head", v(0, 0, 0))]), []);
});

test("options: broken or old saves fall back value by value; ids and hotkeys are unique", () => {
  assert.deepEqual(normalize(null), defaults());
  const o = normalize({ esp: "yes", aimFov: 500, aimSmooth: Number.NaN, aimMode: "warp", colorAlly: "red", skeleton: false, gone: 1 });
  assert.deepEqual(o, { ...defaults(), aimFov: 60, skeleton: false });
  for (const k of ["id", "key"] as const) {
    const vals = ITEMS.map((i) => (i as Record<string, unknown>)[k]).filter(Boolean);
    assert.equal(new Set(vals).size, vals.length);
  }
});

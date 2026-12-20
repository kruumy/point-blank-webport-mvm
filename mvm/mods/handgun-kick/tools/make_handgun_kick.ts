// handgun-kick: the shared handgun shot (handgun_Common Up_Attack) gets the Black Pearl's wrist flick on the normal hold.
//
//   node mvm/mods/handgun-kick/tools/make_handgun_kick.ts      (from the repository root, after npm run extract)
//
// Reads the base's anim3pv (public/assets/chars/<skeleton>/) and writes ../assets/chars/<skeleton>/anim3pv/handgun_Common.patch.glb.
// [RECRIADO] Each bone plays the handgun's first Up_Attack pose turned by the Black Pearl Up_Attack_A's own turn away from its
// first frame (H0 * B0^-1 * B(t), at the Black Pearl's keys). The Black Pearl fires one-handed, so the left arm is solved
// instead: two-bone IK keeps the left hand where the handgun pose holds it on the right hand, and L Twist1 (the forearm's
// twist, a sibling of L Forearm) keeps its turn against the forearm.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { diffGlb, readGlb, writeGlb, type Glb, type Gltf } from "../../../../scripts/glbPatch.ts";

const here = dirname(fileURLToPath(import.meta.url));
const BASE = resolve(here, "../../../../public/assets/chars"), OUT = resolve(here, "../assets/chars");
const SKELETONS = ["swat_male", "swat_female"];
const SHOT = "handgun/Common/Up_Attack", FLICK = "black-pearl/Black-Pearl/Up_Attack_A";
const ARM = { upper: "L UpperArm", fore: "L Forearm", hand: "L Hand", twist: "L Twist1", grip: "R Hand" };

type Track = { times: Float32Array; values: Float32Array; n: number };
type Clip = Map<string, Track>; // "<node>/<path>"

function floats(g: Glb, i: number): Float32Array {
  const a = g.json.accessors![i], v = g.json.bufferViews![a.bufferView!], n = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type]!;
  if (a.componentType !== 5126 || v.byteStride) throw new Error(`accessor ${i}: not tightly packed floats`);
  const start = g.bin.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  return new Float32Array(g.bin.buffer.slice(start, start + a.count * n * 4));
}

function clip(g: Glb, name: string): Clip {
  const an = g.json.animations?.find((a) => a.name === name);
  if (!an) throw new Error(`no animation ${name}`);
  return new Map(an.channels.map((c) => {
    const s = an.samplers[c.sampler], n = c.target.path === "rotation" ? 4 : 3;
    return [`${g.json.nodes![c.target.node!].name}/${c.target.path}`, { times: floats(g, s.input), values: floats(g, s.output), n }];
  }));
}

/** a track's value at `t` (linear; rotations slerped) */
function sample(tr: Track, t: number): number[] {
  const { times, values, n } = tr, at = (i: number) => Array.from(values.subarray(i * n, i * n + n));
  let i = 1;
  while (i < times.length && times[i] < t) i++;
  if (i >= times.length) return at(times.length - 1);
  if (t <= times[0]) return at(0);
  const u = (t - times[i - 1]) / (times[i] - times[i - 1]);
  if (n === 4) return new THREE.Quaternion(...(at(i - 1) as [number, number, number, number])).slerp(new THREE.Quaternion(...(at(i) as [number, number, number, number])), u).toArray();
  return at(i - 1).map((x, k) => x + (at(i)[k] - x) * u);
}

const quat = (v: number[]) => new THREE.Quaternion(v[0], v[1], v[2], v[3]);

/** the model's bones as an Object3D tree, by name, at their bind transforms */
function skeleton(model: Gltf): Map<string, THREE.Object3D> {
  const objs = model.nodes!.map((n) => {
    const o = new THREE.Object3D();
    o.name = n.name ?? "";
    if (n.translation) o.position.fromArray(n.translation);
    if (n.rotation) o.quaternion.fromArray(n.rotation);
    if (n.scale) o.scale.fromArray(n.scale);
    return o;
  });
  model.nodes!.forEach((n, i) => n.children?.forEach((c) => objs[i].add(objs[c])));
  return new Map(objs.map((o) => [o.name, o]));
}

/** the flick's frames: every channel of the shot at the Black Pearl's keys, the left arm solved to keep the grip */
function kick(shot: Clip, flick: Clip, bones: Map<string, THREE.Object3D>): { times: Float32Array; tracks: Clip } {
  const times = [...flick.values()].reduce((a, b) => (b.times.length > a.times.length ? b : a)).times;
  const bone = (name: string) => { const b = bones.get(name); if (!b) throw new Error(`the model has no ${name}`); return b; };
  const top = (() => { let o = bone(ARM.grip); while (o.parent) o = o.parent; return o; })();
  const pose = (t: number, from: (key: string, t: number) => number[] | undefined) => {
    for (const [key] of shot) {
      const [name, path] = key.split("/"), v = from(key, t), b = bones.get(name);
      if (!b || !v) continue;
      if (path === "rotation") b.quaternion.fromArray(v); else if (path === "translation") b.position.fromArray(v);
    }
    top.updateMatrixWorld(true);
  };
  const held = (key: string) => sample(shot.get(key)!, 0);
  const flicked = (key: string, t: number): number[] => {
    const h0 = held(key), b = flick.get(key);
    if (!b) return h0;
    if (key.endsWith("/rotation")) return quat(h0).multiply(quat(sample(b, 0)).invert().multiply(quat(sample(b, t)))).toArray();
    return h0.map((x, k) => x + sample(b, t)[k] - sample(b, 0)[k]);
  };

  // the grip: the left hand's world transform in the right hand's frame, as the handgun pose holds it
  pose(0, (k) => held(k));
  const grip = bone(ARM.grip).matrixWorld.clone().invert().multiply(bone(ARM.hand).matrixWorld);
  const fore0 = bone(ARM.fore).quaternion.clone(), twistOff = fore0.clone().invert().multiply(bone(ARM.twist).quaternion);

  const out = new Map([...shot].map(([k, tr]) => [k, { times, values: new Float32Array(times.length * tr.n), n: tr.n }]));
  const upper = bone(ARM.upper), fore = bone(ARM.fore), hand = bone(ARM.hand), twist = bone(ARM.twist);
  const wp = (o: THREE.Object3D) => new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
  const wq = (o: THREE.Object3D) => o.getWorldQuaternion(new THREE.Quaternion());
  /** turn `o` by the world rotation `r` */
  const turn = (o: THREE.Object3D, r: THREE.Quaternion) => {
    const p = wq(o.parent!);
    o.quaternion.copy(p.clone().invert().multiply(r).multiply(p).multiply(o.quaternion));
    o.updateMatrixWorld(true);
  };
  times.forEach((t, f) => {
    pose(t, flicked);
    const target = bone(ARM.grip).matrixWorld.clone().multiply(grip);
    const goal = new THREE.Vector3().setFromMatrixPosition(target), goalQ = new THREE.Quaternion().setFromRotationMatrix(target);
    // the elbow: bend in the arm's own plane to the goal's reach (law of cosines), then swing the arm onto the goal
    const s = wp(upper), e = wp(fore), w = wp(hand), a = e.distanceTo(s), b = w.distanceTo(e);
    const reach = Math.min(goal.distanceTo(s), a + b - 1e-6);
    const bend = (d: number) => Math.acos(THREE.MathUtils.clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1));
    const axis = new THREE.Vector3().subVectors(e, s).cross(new THREE.Vector3().subVectors(w, e)).normalize();
    if (axis.lengthSq() > 0) turn(fore, new THREE.Quaternion().setFromAxisAngle(axis, bend(w.distanceTo(s)) - bend(reach)));
    turn(upper, new THREE.Quaternion().setFromUnitVectors(wp(hand).sub(s).normalize(), goal.clone().sub(s).normalize()));
    hand.quaternion.copy(wq(hand.parent!).invert().multiply(goalQ));
    twist.quaternion.copy(fore.quaternion.clone().multiply(twistOff));
    for (const [key, tr] of out) {
      const [name, path] = key.split("/"), b = bones.get(name);
      const v = b && [ARM.upper, ARM.fore, ARM.hand, ARM.twist].includes(name) && path === "rotation" ? b.quaternion.toArray() : flicked(key, t);
      tr.values.set(v, f * tr.n);
    }
  });
  return { times, tracks: out };
}

/** a copy of `base` whose `name` animation plays `tracks` */
function withClip(base: Glb, name: string, times: Float32Array, tracks: Clip): Glb {
  const json = structuredClone(base.json), parts: Uint8Array[] = [base.bin];
  let size = base.bin.length;
  const add = (data: Float32Array, type: string, minmax: boolean) => {
    const pad = (4 - (size % 4)) % 4;
    parts.push(new Uint8Array(pad), new Uint8Array(data.buffer.slice(0)));
    size += pad;
    const view = json.bufferViews!.push({ buffer: 0, byteOffset: size, byteLength: data.byteLength }) - 1;
    size += data.byteLength;
    const n = { SCALAR: 1, VEC3: 3, VEC4: 4 }[type]!;
    return json.accessors!.push({ bufferView: view, componentType: 5126, count: data.length / n, type,
      ...(minmax && { min: [data[0]], max: [data[data.length - 1]] }) } as NonNullable<Gltf["accessors"]>[number]) - 1;
  };
  const an = json.animations!.find((a) => a.name === name)!, input = add(times, "SCALAR", true);
  for (const c of an.channels) {
    const tr = tracks.get(`${json.nodes![c.target.node!].name}/${c.target.path}`)!;
    an.samplers[c.sampler] = { ...an.samplers[c.sampler], input, output: add(tr.values, tr.n === 4 ? "VEC4" : "VEC3", false) };
  }
  const bin = new Uint8Array(size);
  let o = 0;
  for (const p of parts) { bin.set(p, o); o += p.length; }
  json.buffers = [{ byteLength: size }];
  return { json, bin };
}

for (const sk of SKELETONS) {
  const dir = join(BASE, sk, "anim3pv"), file = join(dir, "handgun_Common.glb");
  if (!existsSync(file)) { console.error(`${file} is missing: run npm run extract first`); process.exit(1); }
  const base = readGlb(readFileSync(file)), bp = readGlb(readFileSync(join(dir, "black-pearl_Black-Pearl.glb")));
  const bones = skeleton(readGlb(readFileSync(join(BASE, sk, "model.glb"))).json);
  const { times, tracks } = kick(clip(base, SHOT), clip(bp, FLICK), bones);
  const patch = diffGlb(base, withClip(base, SHOT, times, tracks));
  if (!patch) throw new Error(`${sk}: the clip cannot be written as a patch`);
  const to = join(OUT, sk, "anim3pv", "handgun_Common.patch.glb"), bytes = writeGlb(patch);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, bytes);
  console.log(`${sk}: ${times.length} keys, ${times[times.length - 1].toFixed(3)} s -> ${to} (${bytes.length} bytes)`);
}

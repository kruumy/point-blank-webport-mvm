import * as THREE from "three";
import type RAPIER from "@dimforge/rapier3d-compat";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { cloneGltf, loadGltfShared } from "../levelCache";
import { jsonOnce } from "../jsonOnce";
import { registerModelCompressedTextures } from "../render/compressedTex";
import { applyPbCharaLighting, createPbMtl, disposePbMtl, setPbSceneLights, type PbMtl, type PbSceneLight } from "../render/pbLighting";
import type { WeaponEffects } from "../weapons/effects";
import type { PropObjectDef } from "../game/mapProps";
import type { Vec3 } from "../game/netAdapter";
import type { Scene, SceneActor } from "./scene";

/**
 * [RECRIADO] The scene's objects (scene.ts ActorKind): props, lights and FX spawners, keyed as players are but drawn here from
 * their keys at the playhead, never through the match. A prop is a model of objects/index.json (a mod adds its own there), lit
 * as the game lights a map object; a light is a pbLighting scene light; a spawner plays a weaponfx.json effect from its Emit blocks.
 */

export type PropChoice = { id: string; label: string; group: string; glb: string; clips?: string[] };
const OBJECTS = "/assets/objects/index.json", FX = "/assets/weapons/fx/weaponfx.json";

/** a group name from the pack an object came from ("Object_billboard_AirPort.i3Pack:..." -> "Billboard"), else the mod's own `group` */
function groupOf(d: PropObjectDef & { group?: string; i3Obj?: string }): string {
  if (d.group) return d.group;
  const pack = /^Object_([A-Za-z]+)/.exec(d.i3Obj ?? "")?.[1];
  return pack ? pack[0].toUpperCase() + pack.slice(1).toLowerCase() : "Other";
}

/** every model a prop can be: each object of the overlay's objects/index.json, and its broken states */
export function propChoices(): Promise<PropChoice[]> {
  return jsonOnce<{ objects: Record<string, PropObjectDef & { name?: string; group?: string; i3Obj?: string }> }>(OBJECTS).then((j) => Object.values(j.objects ?? {}).flatMap((d) => {
    if (!d.glb || d.error) return [];
    const g = groupOf(d), label = d.name ?? d.id;
    const clips = (c?: { name: string }[]) => (c?.length ? { clips: c.map((x) => x.name) } : {});
    return [{ id: d.id, label, group: g, glb: d.glb, ...clips(d.clips) }, ...(d.brokenStates ?? []).flatMap((b, i) => (b.glb ? [{ id: `${d.id}#${i + 1}`, label: `${label} (broken${i ? ` ${i + 1}` : ""})`, group: g, glb: b.glb, ...clips(b.clips) }] : []))];
  }).sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label)), () => []);
}

/** the effects a spawner can play (weaponfx.json; a mod adds its own there), by kind */
export function fxChoices(): Promise<{ name: string; group: string }[]> {
  const KINDS: [RegExp, string][] = [[/^Exp/, "Explosions"], [/^Fir_/, "Muzzle flashes"], [/^Hit_/, "Impacts"], [/^[BH]mk_/, "Marks"], [/^break_/, "Breaks"], [/^Bul_/, "Bullets"]];
  return jsonOnce<{ effects?: Record<string, unknown> }>(FX).then((j) => Object.keys(j.effects ?? {}).map((name) => ({ name, group: KINDS.find(([re]) => re.test(name))?.[1] ?? "Other" }))
    .sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name)), () => []);
}

const loader = registerModelCompressedTextures(new GLTFLoader());
const viz = (o: THREE.MeshBasicMaterialParameters) => new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false, transparent: true, opacity: 0.9, ...o });
const LINE = new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false, depthWrite: false, transparent: true, opacity: 0.55 });
const FX_MAT = viz({ color: 0xf07a30 }), BOX_MAT = new THREE.LineBasicMaterial({ color: 0x9aa3ad, depthTest: false, transparent: true, opacity: 0.6 });
const UP = new THREE.Vector3(0, 1, 0), FWD = new THREE.Vector3(0, 0, -1);
/** [RECRIADO] the spot's cone drawn this long (m), whatever its range: its direction and width, not its reach */
const CONE_LEN = 1.2;

interface Live {
  kind: NonNullable<SceneActor["kind"]>;
  root: THREE.Group;
  /** the editor's mark (light bulb, spawner), in `viz`: its materials its own (LINE and BOX_MAT are cloned) */
  mark: THREE.Object3D;
  /** prop: what it was built for (model id), the model under `root` centred on its feet, its box, clips, material state */
  model?: string;
  body?: THREE.Object3D;
  box?: THREE.Box3;
  mixer?: THREE.AnimationMixer;
  clips?: THREE.AnimationClip[];
  clip?: string;
  mtl?: PbMtl;
  mats?: THREE.Material[];
  /** each node's transform as loaded: a clip that ends puts the model back to it */
  rest?: [THREE.Object3D, THREE.Vector3, THREE.Quaternion, THREE.Vector3][];
  light?: PbSceneLight;
}

export class SceneObjects {
  /** the editor's marks: the theater shows them with its other handles, never in a render */
  readonly viz = new THREE.Group();
  private readonly live = new Map<string, Live>();
  private choices: Promise<Map<string, PropChoice>> | null = null;
  private readonly feet = new THREE.Vector3();

  // plain fields, not parameter properties: node's type stripping (src/mvm/test) cannot run those
  private readonly scene: THREE.Scene;
  private readonly effects: WeaponEffects;
  /** a prop's model came in: the theater redraws what reads it (clips, the outline) */
  onLoad: (id: string) => void = () => {};
  constructor(scene: THREE.Scene, effects: WeaponEffects) { this.scene = scene; this.effects = effects; }

  /** every object posed as its keys have it at t (`held`: one the handles drag, where they put it); the lights handed to the shaders */
  sync(sc: Scene, t: number, dt: number, held?: { id: string; pos: Vec3; yaw: number; pitch: number; roll: number; scale: number }): void {
    const lights: PbSceneLight[] = [];
    for (const [id, L] of this.live) { const a = sc.actors.get(id); if (!a || a.kind !== L.kind || !a.keys.length) this.drop(id); }
    for (const a of sc.actors.values()) {
      if (!a.kind || !a.keys.length) continue;
      const L = this.liveOf(a), s = sc.objAt(a, t), q = held?.id === a.id ? held : s;
      L.root.position.set(...q.pos);
      L.root.rotation.set(q.pitch, q.yaw, q.roll);
      L.root.scale.setScalar(a.kind === "prop" ? q.scale : 1);
      L.root.visible = !s.hidden;
      L.mark.position.copy(L.root.position);
      L.mark.quaternion.copy(L.root.quaternion);
      L.mark.visible = a.kind !== "prop" || !L.body;
      // each mark's own materials, faded from their own opacity
      for (const m of L.mark.children) { const mat = (m as THREE.Mesh).material as THREE.MeshBasicMaterial; const base = (mat.userData.op ??= mat.opacity) as number; mat.opacity = s.hidden ? base * 0.3 : base; }
      if (a.kind === "prop") {
        if (L.model !== a.obj?.model) this.build(a, L);
        if (L.mtl) L.mtl.update(this.feet.copy(L.root.position), dt);
        this.playClip(L, s.clip, s.clipT);
      } else if (a.kind === "light") {
        const l = L.light ??= { pos: new THREE.Vector3(), dir: new THREE.Vector3(), color: new THREE.Vector3(), range: 1, cone: 0, blur: 0, shadow: false };
        l.pos.copy(L.root.position);
        l.dir.copy(FWD).applyQuaternion(L.root.quaternion);
        l.color.set(...s.color).multiplyScalar(s.power);
        Object.assign(l, { range: s.range, cone: a.obj?.light === "spot" ? s.cone : 0, blur: s.blur, shadow: !!a.obj?.shadow });
        this.lightMark(L, a, s.color, s.cone);
        if (!s.hidden && s.power > 0) lights.push(l);
      }
    }
    setPbSceneLights(lights);
  }

  /** each FX spawner's shots in (from, to]: its effect where and as it stands then (hidden: none) */
  emit(sc: Scene, from: number, to: number): void {
    if (to <= from) return;
    for (const a of sc.actors.values()) {
      if (a.kind !== "fx" || !a.obj?.fx || !a.keys.length) continue;
      for (const t of sc.emitTimes(a, from, to)) {
        const s = sc.objAt(a, t);
        if (s.hidden) continue;
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(s.pitch, s.yaw, s.roll, "YXZ"));
        this.effects.play(a.obj.fx, new THREE.Vector3(...s.pos), UP.clone().applyQuaternion(q), undefined, 0, undefined, s.scale);
      }
    }
  }

  /** a prop's model, for the selection's outline (a light or spawner has its handles) */
  rootOf(id: string): THREE.Object3D | undefined { return this.live.get(id)?.body; }

  /** the model's animations, by name */
  clipsOf(id: string): string[] { return this.live.get(id)?.clips?.map((c) => c.name) ?? []; }
  /** a clip's length (s) */
  clipLength(id: string, name: string): number | undefined { return this.live.get(id)?.clips?.find((c) => c.name === name)?.duration; }

  /** a prop's box in its own space at scale 1 (its feet at the origin), once its model is in */
  boxOf(id: string): THREE.Box3 | undefined { return this.live.get(id)?.box; }

  /** the object under the ray: a prop's model, or within 0.25 m of a mark; with the distance along the ray */
  pick(ray: THREE.Raycaster): { id: string; d: number } | null {
    let best: { id: string; d: number } | null = null;
    const on = new THREE.Vector3();
    for (const [id, L] of this.live) {
      let d = Infinity;
      if (L.body && L.root.visible) d = ray.intersectObject(L.body, true)[0]?.distance ?? Infinity;
      if (L.mark.visible && ray.ray.distanceSqToPoint(L.mark.position) < 0.25 * 0.25) d = Math.min(d, ray.ray.closestPointToPoint(L.mark.position, on).distanceTo(ray.ray.origin));
      if (d < (best?.d ?? Infinity)) best = { id, d };
    }
    return best;
  }

  dispose(): void {
    for (const id of [...this.live.keys()]) this.drop(id);
    setPbSceneLights([]);
    this.viz.removeFromParent();
  }

  private liveOf(a: SceneActor): Live {
    let L = this.live.get(a.id);
    if (L) return L;
    const root = new THREE.Group(), mark = new THREE.Group();
    root.rotation.order = "YXZ";
    if (a.kind === "light") {
      mark.add(new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 10), viz({ color: 0xffffff })));
      mark.add(new THREE.LineSegments(new THREE.BufferGeometry(), LINE.clone()));
    } else if (a.kind === "fx") {
      mark.add(new THREE.Mesh(new THREE.OctahedronGeometry(0.12), FX_MAT.clone()));
      mark.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0.6, 0)]), LINE.clone()));
    } else mark.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.5, 0.5, 0.5).translate(0, 0.25, 0)), BOX_MAT.clone())); // till the model is in
    mark.traverse((o) => (o.renderOrder = 999));
    this.scene.add(root);
    this.viz.add(mark);
    this.live.set(a.id, L = { kind: a.kind!, root, mark });
    return L;
  }

  /** the bulb in the light's colour, and a spot's cone */
  private lightMark(L: Live, a: SceneActor, color: Vec3, cone: number): void {
    const [bulb, lines] = L.mark.children as [THREE.Mesh, THREE.LineSegments];
    (bulb.material as THREE.MeshBasicMaterial).color.setRGB(...color);
    const sig = a.obj?.light === "spot" ? cone.toFixed(3) : "point";
    if (lines.userData.sig === sig) return;
    lines.userData.sig = sig;
    const pts: THREE.Vector3[] = [];
    if (a.obj?.light === "spot") {
      const r = Math.tan(cone) * CONE_LEN, n = 24;
      for (let i = 0; i < n; i++) {
        const p = (k: number) => new THREE.Vector3(Math.cos((k / n) * Math.PI * 2) * r, Math.sin((k / n) * Math.PI * 2) * r, -CONE_LEN);
        pts.push(p(i), p(i + 1));
        if (i % 6 === 0) pts.push(new THREE.Vector3(), p(i));
      }
    } else for (const d of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const) pts.push(new THREE.Vector3(...d).multiplyScalar(0.22), new THREE.Vector3(...d).multiplyScalar(-0.22)); // a point's rays
    lines.geometry.dispose();
    lines.geometry = new THREE.BufferGeometry().setFromPoints(pts);
  }

  /** (re)builds a prop's model; the old one goes once the new one is in */
  private build(a: SceneActor, L: Live): void {
    const want = a.obj?.model;
    L.model = want;
    if (!want) { this.unbuild(L); return; }
    this.choices ??= propChoices().then((c) => new Map(c.map((x) => [x.id, x])));
    void this.choices.then(async (all) => {
      const c = all.get(want);
      if (!c) throw new Error(`no object "${want}" in objects/index.json`);
      const g = cloneGltf(await loadGltfShared(loader, c.glb));
      if (L.model !== want || this.live.get(a.id) !== L) return; // changed or gone while it loaded
      this.unbuild(L);
      const body = g.scene, box = new THREE.Box3().setFromObject(body), c0 = box.getCenter(new THREE.Vector3());
      // its feet at the origin: an object is exported where it stood in its map
      body.position.set(-c0.x, -box.min.y, -c0.z);
      L.box = box.clone().translate(body.position);
      L.mtl = createPbMtl();
      L.mats = applyPbCharaLighting(body, L.mtl, { value: 1 });
      body.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.frustumCulled = false; } });
      L.body = body;
      L.rest = [];
      body.traverse((o) => L.rest!.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
      L.root.add(body);
      L.clips = g.animations;
      L.mixer = g.animations.length ? new THREE.AnimationMixer(body) : undefined;
      L.clip = undefined;
      this.onLoad(a.id);
    }).catch((e: unknown) => console.warn("[objects] prop model", want, e));
  }

  private unbuild(L: Live): void {
    L.mixer?.stopAllAction();
    L.body?.removeFromParent();
    for (const m of L.mats ?? []) m.dispose();
    if (L.mtl) disposePbMtl(L.mtl);
    Object.assign(L, { body: undefined, box: undefined, mixer: undefined, clips: undefined, clip: undefined, mtl: undefined, mats: undefined, rest: undefined });
  }

  /** the clip at its time: set from the playhead each frame, so a scrub or seek shows the same frame */
  private playClip(L: Live, name: string, t: number): void {
    if (!L.mixer) return;
    if (L.clip !== name) {
      L.mixer.stopAllAction();
      for (const [o, p, q, sc] of L.rest ?? []) { o.position.copy(p); o.quaternion.copy(q); o.scale.copy(sc); } // a stopped clip leaves its last pose
      const c = L.clips?.find((x) => x.name === name);
      if (c) L.mixer.clipAction(c).play();
      L.clip = name;
    }
    if (name) L.mixer.setTime(t);
  }

  private drop(id: string): void {
    const L = this.live.get(id);
    if (!L) return;
    this.unbuild(L);
    L.root.removeFromParent();
    L.mark.removeFromParent();
    L.mark.traverse((o) => { (o as THREE.Mesh).geometry?.dispose(); ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose(); });
    this.live.delete(id);
  }
}

/** [RECRIADO] a prop's fall, baked: a box `half` (centre `centre` in its own space) dropped from `pos` / `rot` with velocity `vel` onto the
 * map's fixed colliders (copied out of `world`: the match's world is never stepped), sampled every `step` s for `dur` s or until it rests */
export function bakeDrop(R: typeof RAPIER, world: RAPIER.World, o: { pos: Vec3; rot: THREE.Quaternion; half: Vec3; centre: Vec3; vel: Vec3; dur: number; step: number }): { t: number; pos: Vec3; quat: THREE.Quaternion }[] {
  const w = new R.World({ x: 0, y: -9.81, z: 0 });
  try {
    world.forEachCollider((c) => {
      const p = c.parent();
      // the map's own (its membership has the world bit, as WORLD_ONLY_QUERY reads it), no sensor
      if ((p && !p.isFixed()) || c.isSensor() || !((c.collisionGroups() >>> 16) & 1)) return;
      const t = c.translation(), r = c.rotation();
      w.createCollider(new R.ColliderDesc(c.shape).setTranslation(t.x, t.y, t.z).setRotation(r).setFriction(c.friction()));
    });
    const b = w.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(...o.pos).setRotation({ x: o.rot.x, y: o.rot.y, z: o.rot.z, w: o.rot.w })
      .setLinvel(...o.vel).setCcdEnabled(true).setAngularDamping(0.2));
    w.createCollider(R.ColliderDesc.cuboid(...o.half).setTranslation(...o.centre).setFriction(0.6).setRestitution(0.15).setDensity(300), b);
    const out: { t: number; pos: Vec3; quat: THREE.Quaternion }[] = [], sub = 4, h = o.step / sub;
    w.timestep = h;
    const at = (t: number) => { const p = b.translation(), q = b.rotation(); out.push({ t, pos: [p.x, p.y, p.z], quat: new THREE.Quaternion(q.x, q.y, q.z, q.w) }); };
    at(0);
    for (let n = 1; n * o.step <= o.dur + 1e-9; n++) {
      for (let i = 0; i < sub; i++) w.step();
      at(n * o.step);
      if (b.isSleeping() || b.translation().y < o.pos[1] - 200) break; // at rest, or fell out of the map
    }
    return out;
  } finally {
    w.free();
  }
}

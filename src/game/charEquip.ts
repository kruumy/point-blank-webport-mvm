// Head accessories on a character (PB 2017 client assets, pb-extract-tools export-headgear.mjs -> public/assets/equip/index.json):
// default helmet, head item (class 7), mask (class 8) and beret (class 27), attached to the chara's HelmetPointDummy.
// Rules (2017 client, see the exporter header): every accessory scene is rooted at "HelmetDummy" = its origin, which
// snaps to HelmetPointDummy (child of bone "Head"). A beret, or a head item whose mesh is "Model_Helmet" (hats,
// helmets), is drawn INSTEAD of the default helmet (beret first); masks are worn under the helmet (the face slot wins
// over a head-slot mask). Each item has one GLB per character family (index.charas[<chars name>].family); an item
// without a GLB for the family is not drawn (never another family's fit). No costume exception (Cross exe): every
// character's helmet slot falls back to its family Helmet, GetResNameHead 0x56b230 (case Helmet 0x56b302: the item's
// res name, else "Helmet" 0x56b318) and the equip preload 0x56b590 ("Equip/%s/%s_%s.I3CHR" 0xb4cabc, every family 1..0x2a)
// never branch on a character flag; the Cross pef has no PartsList / ResDftPartSkin (the 3.123 costume rule).
// Pure three + fetch, no DOM: used by src/game/charModel.ts (bots, remotes, local shadow).
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { registerModelCompressedTextures } from "../render/compressedTex";
import type { HeadEquip } from "./actorEquip";

export type { HeadEquip } from "./actorEquip";
export { actorEquip, actorHasBeret, actorHasHelmet, actorHelmetDefense, actorHeadgearOn, noteActorEquip, noteBotEquip } from "./actorEquip";

/** a GLB drawn on the head (path under /assets/equip); at = [x, y, z, scale] on the attach node, absent = as exported */
export interface HeadPiece { file: string; at?: [number, number, number, number] }
/** What takes the place of the model's own head: its meshes whose material name `hides` accepts are not drawn; `file` = the
 *  skinned head GLB drawn instead (path under /assets/equip, bones by the model's names), null = none (the item is the head).
 *  `bone`: only what that bone and those under it move changes place, for a model whose head mesh goes on into the neck and chest */
export interface HeadSwap { hides(material: string): boolean; file: string | null; bone?: string }
interface EquipEntry { cat: string; replacesHelmet: boolean; files: Record<string, string> }
/** The merged equip/index.json. A mod may add fields of its own, which only its HeadRule reads. */
export interface EquipIndex {
  attach: string;
  /** family null = no entry's per-family GLB fits it. helmet = the chara's default helmet entry, null = none, absent = helmet_default */
  charas: Record<string, { family: string | null; helmet?: string | null }>;
  entries: Record<string, EquipEntry>;
  items: Record<string, { key: string; slot: "head" | "face" | "beret"; name?: string }>;
}

/** How one character's head takes accessories: the Cross rule (crossHead), or a mod's (ModApi.headgear). */
export interface CharaHead {
  /** the node the pieces hang on: the first of these names the model has */
  attach: string[];
  /** the GLB of an index entry on this head, null = the entry has none for it (not drawn) */
  piece(key: string): HeadPiece | null;
  /** the entries worn with no item: the default helmet (a hat or a mask takes it off) and the default mask; null = none */
  helmet: string | null;
  mask: string | null;
  /** the head under the entry in the helmet slot (null = nothing there), undefined = the model's own */
  under?(key: string | null): HeadSwap | undefined;
  /** the entry in the helmet slot hides the mask */
  hidesMask?(key: string): boolean;
}
/** A mod's head rule: the head of `chara`, or undefined to leave it to the rules below (in the end the Cross one). */
export type HeadRule = (chara: string, ix: EquipIndex) => CharaHead | undefined;

const rules: HeadRule[] = [];
/** ModApi.headgear: mods register bottom first, so the last rule is the top mod's and is asked first */
export function addHeadRule(rule: HeadRule): void { rules.unshift(rule); }

/** Cross: an entry's GLB for the chara's family, on HelmetPointDummy (a mod's index may name another attach node) */
function crossHead(ix: EquipIndex, chara: string): CharaHead | null {
  const ch = ix.charas[chara];
  if (!ch) return null;
  return {
    attach: [ix.attach, "HelmetPointDummy"],
    piece: (key) => { const file = ch.family ? ix.entries[key]?.files[ch.family] : undefined; return file ? { file } : null; },
    helmet: ch.helmet === null ? null : ch.helmet ?? "helmet_default",
    mask: null,
  };
}

/** rules that threw once: said once, then skipped */
const failed = new Set<HeadRule>();
function ruleFailed(rule: HeadRule, chara: string, e: unknown): void {
  if (!failed.has(rule)) console.error(`[equip] a mod's head rule failed on ${chara}, and is no longer asked`, e);
  failed.add(rule);
}

function headOf(ix: EquipIndex, chara: string): CharaHead | null {
  for (const rule of rules) {
    if (failed.has(rule)) continue;
    try {
      const h = rule(chara, ix);
      if (!h) continue;
      // a mod's functions run later, in pick and hatChoices: a throw there is the rule's failure too, never the caller's
      const guard = <R>(run: () => R, none: R): R => {
        if (failed.has(rule)) return none;
        try { return run(); } catch (e) { ruleFailed(rule, chara, e); return none; }
      };
      return { ...h, piece: (key) => guard(() => h.piece(key), null), under: (key) => guard(() => h.under?.(key), undefined), hidesMask: (key) => guard(() => !!h.hidesMask?.(key), false) };
    } catch (e) { ruleFailed(rule, chara, e); }
  }
  return crossHead(ix, chara);
}

const BASE = "/assets/equip";
let index: EquipIndex | null = null;
let loading: Promise<EquipIndex | null> | null = null;

export function loadEquipIndex(): Promise<EquipIndex | null> {
  return (loading ??= fetch(`${BASE}/index.json`)
    .then((r) => (r.ok ? (r.json() as Promise<EquipIndex>) : null))
    .then((j) => (index = j))
    .catch(() => null));
}

export interface HatChoice { itemId: number; slot: "head" | "beret"; label: string }
export interface HatChoices {
  hats: HatChoice[];
  /** null: a head no per-family GLB fits */
  familyOf: Record<string, string | null>;
  /** each chara's hats: the head and beret items its head has a GLB for (no entry: not in the index) */
  wears: Record<string, Set<number>>;
}

/** Every head-slot and beret item the index can draw, by name, each chara's family, and the hats each chara can wear
 * (theater hat picker): a hat is drawn only on a head it has a GLB for. */
export async function hatChoices(): Promise<HatChoices> {
  const ix = await loadEquipIndex();
  if (!ix) return { hats: [], familyOf: {}, wears: {} };
  const items = Object.entries(ix.items).filter(([, it]) => it.slot !== "face");
  const hats = items
    .map(([id, it]) => ({ itemId: +id, slot: it.slot as "head" | "beret", label: (it.name ?? it.key).replace(/_/g, " ") }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const wears: HatChoices["wears"] = {};
  for (const chara of Object.keys(ix.charas)) {
    const h = headOf(ix, chara);
    if (h) wears[chara] = new Set(items.filter(([, it]) => h.piece(it.key)).map(([id]) => +id));
  }
  return { hats, familyOf: Object.fromEntries(Object.entries(ix.charas).map(([k, c]) => [k, c.family])), wears };
}

export const equipKey = (e: HeadEquip | null | undefined): string => `${e?.head ?? 0}/${e?.face ?? 0}/${e?.beret ?? 0}${e?.ownHelmet === false ? "/bare" : ""}`;

/** bare, bareMask = the head and the mask once the equipped item popped off (bareMask: only one that item hides) */
interface Picked { attach: string[]; helmet: HeadPiece | null; mask: HeadPiece | null; head: HeadPiece | null; under?: HeadSwap; bare?: HeadSwap; bareMask: HeadPiece | null }

function pick(ix: EquipIndex, charaName: string, eq: HeadEquip | null | undefined): Picked | null {
  const h = headOf(ix, charaName);
  if (!h) return null;
  const item = (id?: number) => {
    const it = id ? ix.items[String(id)] : undefined;
    const e = it ? ix.entries[it.key] : undefined, p = it ? h.piece(it.key) : null;
    return e && p ? { key: it!.key, p, replacesHelmet: e.replacesHelmet } : null;
  };
  const beret = item(eq?.beret), head = item(eq?.head), face = item(eq?.face);
  const helmetSlot = beret ?? (head?.replacesHelmet ? head : null);
  const mask = face ?? (head && !head.replacesHelmet ? head : null);
  // a mask on the head takes the default hat off (it clipped through the mask); a beret / hat item stays
  const ownKey = h.helmet === null || eq?.ownHelmet === false || mask ? null : ix.entries[h.helmet] ? h.helmet : "helmet_default";
  const own = ownKey ? h.piece(ownKey) : null;
  const key = helmetSlot?.key ?? (own ? ownKey : null), face0 = mask?.p ?? (h.mask ? h.piece(h.mask) : null);
  const hidden = !!key && !!h.hidesMask?.(key);
  return { attach: h.attach, helmet: helmetSlot?.p ?? own, under: h.under?.(key), bare: h.under?.(null), mask: hidden ? null : face0, bareMask: hidden ? face0 : null, head: head?.p ?? null };
}

/** The pieces drawn, in attach order. Pure. */
function headgearPieces(p: Picked | null): HeadPiece[] {
  return [p?.helmet, p?.mask].filter((x) => x != null);
}

/**
 * The GLB that pops off on HELMET PROTECTION: the equipped head item (class 7) when it is drawn on the character, else
 * the helmet-slot GLB (chara default helmet). null = nothing drawn to pop (a beret holds the slot and no head item shows). Pure.
 */
function poppedFile(p: Picked | null): string | null {
  if (!p) return null;
  if (p.head && (p.head === p.helmet || p.head === p.mask)) return p.head.file;
  return p.helmet?.file ?? null; // a beret holds the helmet slot: it pops off like a helmet on a headshot
}

const loader = registerModelCompressedTextures(new GLTFLoader());
const glbCache = new Map<string, Promise<THREE.Group | null>>();

/** Death clips move a skinned body about this far (m) from its bind pose. */
const CULL_REACH = 2;

/**
 * Re-enables frustum culling on a character mesh. A SkinnedMesh is culled by its bind-pose sphere, so that sphere is
 * grown by CULL_REACH (kept in mesh-local units through the world scale) to cover every animation; rigid meshes
 * follow their node, so their geometry bounds are right. Call after `root.updateMatrixWorld(true)`; clones keep the sphere.
 */
export function keepCharaCulling(o: THREE.Object3D): void {
  const m = o as THREE.SkinnedMesh;
  if (!m.isMesh) return;
  if (m.isSkinnedMesh) {
    m.computeBoundingSphere();
    const s = m.boundingSphere;
    if (!s) return; // no sphere: stay drawn
    s.radius += CULL_REACH / (m.matrixWorld.getMaxScaleOnAxis() || 1);
  }
  m.frustumCulled = true;
}

/** The accessory's i3-space content (AxisRotate stripped, HelmetDummy at the origin), cached per file. */
function template(file: string): Promise<THREE.Group | null> {
  let p = glbCache.get(file);
  if (!p) {
    p = loader.loadAsync(`${BASE}/${file}`).then((gltf) => {
      const axis = gltf.scene.children.length === 1 && !(gltf.scene.children[0] as THREE.Mesh).isMesh ? gltf.scene.children[0] : gltf.scene;
      const g = new THREE.Group();
      g.name = `equip:${file}`;
      for (const c of [...axis.children]) g.add(c);
      g.updateMatrixWorld(true);
      g.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) { m.castShadow = true; keepCharaCulling(m); }
      });
      return g;
    }, (err) => { console.warn(`[equip] ${file} failed`, err); return null; });
    glbCache.set(file, p);
  }
  return p;
}

const cuts = new WeakMap<THREE.BufferGeometry, Map<string, THREE.BufferGeometry>>();
/** `m`'s geometry cut down to the triangles `bone` and its children move (`inside`: every corner mostly theirs), or to the others */
function cutAt(m: THREE.SkinnedMesh, bone: string, inside: boolean): THREE.BufferGeometry {
  const src = m.geometry, key = `${bone}|${inside}`;
  let made = cuts.get(src);
  if (!made) cuts.set(src, (made = new Map()));
  let g = made.get(key);
  if (g) return g;
  const under = new Set<number>();
  m.skeleton.bones.forEach((b, i) => { for (let o: THREE.Object3D | null = b; o; o = o.parent) if (o.name === bone) { under.add(i); break; } });
  const ji = src.getAttribute("skinIndex"), jw = src.getAttribute("skinWeight"), idx = src.index, out: number[] = [];
  const moved = (v: number) => { let w = 0; for (let k = 0; k < 4; k++) if (under.has(ji.getComponent(v, k))) w += jw.getComponent(v, k); return w > 0.5; };
  for (let i = 0, n = idx ? idx.count : ji.count; i + 2 < n; i += 3) {
    const t = [i, i + 1, i + 2].map((k) => (idx ? idx.getX(k) : k));
    if (t.every(moved) === inside) out.push(...t);
  }
  g = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(src.attributes)) g.setAttribute(name, a);
  g.setIndex(out);
  made.set(key, g);
  return g;
}

/** A fresh copy of a head GLB's meshes on `model`'s own skeleton: they pose with its animation. */
function skinnedHead(tpl: THREE.Group, model: THREE.Object3D, bone?: string): THREE.Group {
  const out = new THREE.Group();
  out.name = tpl.name;
  const fallback = model.getObjectByName("Head") as THREE.Bone;
  tpl.traverse((o) => {
    const src = o as THREE.SkinnedMesh;
    if (!src.isSkinnedMesh) return;
    const m = src.clone(false);
    m.userData.ownSkeleton = true; // detachHeadgear frees it
    if (bone) m.geometry = cutAt(src, bone, true);
    m.bind(new THREE.Skeleton(src.skeleton.bones.map((b) => (model.getObjectByName(b.name) as THREE.Bone | undefined) ?? fallback), src.skeleton.boneInverses), src.bindMatrix);
    out.add(m);
  });
  return out;
}

/** What attachHeadgear put on a model. `own` = the model's head meshes to hide, `bareOwn` = those once the equipped item popped off.
 *  objs: userData.helmet = goes with that item, userData.bare = drawn only once it popped off */
export interface Headgear { objs: THREE.Object3D[]; own: THREE.Object3D[]; bareOwn: THREE.Object3D[] }

/** Takes attached head accessories off, and frees the skeletons made for them (the others are the model's) */
export function detachHeadgear(objs: THREE.Object3D[]): void {
  for (const o of objs) {
    o.removeFromParent();
    o.traverse((m) => { if (m.userData.ownSkeleton) (m as THREE.SkinnedMesh).skeleton.dispose(); });
  }
}

/** Puts the head of `swap` on `model`: the objects added, and the model's own meshes they stand in for */
function swapHead(model: THREE.Object3D, swap: HeadSwap, tpl: THREE.Group | null): { stand: THREE.Object3D[]; own: THREE.Object3D[] } {
  const own: THREE.SkinnedMesh[] = [];
  model.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (m.isSkinnedMesh && !m.userData.headSwap && !Array.isArray(m.material) && swap.hides(m.material.name)) own.push(m);
  });
  const stand = tpl && own.length ? [skinnedHead(tpl, model, swap.bone)] : [];
  for (const m of swap.bone ? own : []) {
    const rest = new THREE.Group(), c = m.clone(false); // no children: the theater hangs its selection outline there
    c.geometry = cutAt(m, swap.bone!, false);
    c.visible = true;
    rest.add(c);
    stand.push(rest);
  }
  for (const o of stand) {
    o.traverse((m) => { m.userData.headSwap = true; });
    model.add(o);
  }
  return { stand, own };
}

/**
 * Attaches the head accessories of `eq` to `model` (a chars/index.json GLB instance named `charaName`): fresh clones
 * parented to the attach node, and the head worn under them (HeadSwap). Returns the attached objects (remove them to change
 * the equipment) and the model's own head meshes to hide, which stay as they are here; none when the chara has no attach node /
 * no accessory data.
 */
export async function attachHeadgear(model: THREE.Object3D, charaName: string, eq: HeadEquip | null | undefined): Promise<Headgear> {
  const ix = index ?? (await loadEquipIndex());
  if (!ix) return { objs: [], own: [], bareOwn: [] };
  const p = pick(ix, charaName, eq);
  const dummy = p?.attach.map((n) => model.getObjectByName(n)).find((o) => o);
  if (!p || !dummy) return { objs: [], own: [], bareOwn: [] };
  // userData.helmet marks the accessory CharVisual.setHelmet toggles (equipped and not popped off). The chara's own
  // default helmet is not an item: no Head item = no helmet roll (0x5425e0) and nothing to pop, so it stays on the head.
  // Without this gate a default character (parts[0] 0) spawned bare-headed: actorHeadgearOn() is false for it.
  const helmet = eq?.head || eq?.beret ? poppedFile(p) : null;
  const { under } = p, bare = helmet ? p.bare : undefined, bareMask = helmet ? p.bareMask : null;
  const pieces = [...headgearPieces(p), ...(bareMask ? [bareMask] : [])];
  const [headTpl, bareTpl, ...tpls] = await Promise.all([under, bare].map((s) => (s?.file ? template(s.file) : null)).concat(pieces.map((p) => template(p.file))));
  const out: THREE.Object3D[] = [];
  for (const [i, t] of tpls.entries()) {
    if (!t) continue;
    const o = t.clone(true);
    const { file, at } = pieces[i];
    if (at) { o.position.set(at[0], at[1], at[2]); o.scale.setScalar(at[3]); }
    o.userData.helmet = !!helmet && file === helmet;
    o.userData.bare = pieces[i] === bareMask;
    dummy.add(o);
    out.push(o);
  }
  // a head GLB that failed to load leaves the model's own, as does an accessory that is the head itself
  const put = (swap: HeadSwap | undefined, tpl: THREE.Group | null, tag: "helmet" | "bare"): THREE.Object3D[] => {
    if (!swap || !(swap.file ? tpl : tpls.every((t) => t))) return [];
    const { stand, own } = swapHead(model, swap, tpl);
    for (const o of stand) o.userData[tag] = !!helmet;
    out.push(...stand);
    return own;
  };
  return { objs: out, own: put(under, headTpl, "helmet"), bareOwn: put(bare, bareTpl, "bare") };
}

/** Match preload: the head accessory GLBs `charaName` wears with `eq` (and the helmet that pops off), into the template cache. */
export async function preloadHeadgear(charaName: string, eq: HeadEquip | null | undefined): Promise<THREE.Group[]> {
  const ix = index ?? (await loadEquipIndex());
  if (!ix) return [];
  const p = pick(ix, charaName, eq);
  const files = new Set([...headgearPieces(p).map((x) => x.file), poppedFile(p), p?.under?.file, ...(eq?.head || eq?.beret ? [p?.bare?.file, p?.bareMask?.file] : [])].filter((f): f is string => !!f));
  return (await Promise.all([...files].map(template))).filter((g): g is THREE.Group => !!g);
}

/** A fresh copy of the helmet `charaName` wears with `eq` (the dropped helmet), null = none. */
export async function loadHelmetModel(charaName: string, eq: HeadEquip | null | undefined): Promise<THREE.Object3D | null> {
  const ix = index ?? (await loadEquipIndex());
  const file = ix ? poppedFile(pick(ix, charaName, eq)) : null;
  const t = file ? await template(file) : null;
  return t ? t.clone(true) : null;
}

import type { ActorKind, Chan, KeyVals, SceneActor } from "./scene";
import type { Vec3 } from "../game/netAdapter";

/** what a row is for: players (no kind) and the object kinds */
export type RowFor = "player" | ActorKind;
/** a row shows and adds only on the actors it is for (players, when it says nothing) */
export const fits = (R: { kinds?: readonly RowFor[] }, A: Pick<SceneActor, "kind">): boolean => (R.kinds ?? ["player"]).includes(A.kind ?? "player");
const ALL: readonly RowFor[] = ["player", "prop", "light", "fx"];

/** [RECRIADO] the dope sheet's rows (Blender's action editor): a double-click adds `make` for `add` s, a moved block leaves `rest` */
export type DopeRow = { label: string; noun: string; c: Chan; group: readonly Chan[]; on: (v: unknown) => boolean; col: string; tip: string; rest: KeyVals; make?: KeyVals; add: number;
  /** the row's value from its channels (`reads`, else its group), where one channel alone does not say it */
  val?: (get: (c: Chan) => unknown) => unknown; reads?: readonly Chan[];
  /** rows sharing a lane show on one line under its name (Attack: shots and heavy attacks) */
  lane?: string;
  /** offered to add only while the held weapon's right click does this (Theater.rightKind) */
  right?: RightClick; kinds?: readonly RowFor[] };
/** what a weapon's right click does (Theater.rightKind) */
export type RightClick = "heavy" | "scope" | "ext";
const CLICK: readonly Chan[] = ["firing", "torsoAction", "heavy"];
// what a shot block writes: the trigger alone, never torsoAction (a recorded "fire" action reads as a shot, CLICK)
const SHOT: readonly Chan[] = ["firing", "heavy"];
export const DOPE: readonly DopeRow[] = [
  { label: "Shot", lane: "Attack", noun: "shots", c: "firing", group: SHOT, reads: CLICK, on: (v) => v === true, val: (get) => (get("firing") === true || get("torsoAction") === "fire") && get("heavy") !== true, col: "#e86a3a", tip: "Shots and swings, a grenade's throw, and (orange) a melee heavy attack. Drag to attack earlier or later (their hits and kill go too)", rest: { firing: false, heavy: false }, make: { firing: true, heavy: false }, add: 0.1 },
  { label: "Heavy attack", lane: "Attack", right: "heavy", noun: "a heavy attack", c: "firing", group: SHOT, reads: CLICK, on: (v) => v === true, val: (get) => (get("firing") === true || get("torsoAction") === "fire") && get("heavy") === true, col: "#e8a03a", tip: "A knife's or the M1887's right click: its heavy attack", rest: { firing: false, heavy: false }, make: { firing: true, heavy: true }, add: 0.1 },
  { label: "Action", lane: "Action", noun: "a reload", c: "torsoAction", group: ["torsoAction"], on: (v) => typeof v === "string" && v !== "idle" && v !== "fire" && v !== "change" && v !== "zoom", col: "#d0a040", tip: "Reload, grenade ready, plant and defuse. Drag a block to start it elsewhere", rest: { torsoAction: "idle" }, make: { torsoAction: "reload" }, add: 2 },
  { label: "Zoom", right: "scope", noun: "a zoom", c: "scoped", group: ["scoped"], on: (v) => v === true, col: "#9a7ad8", tip: "Zoomed or scoped in", rest: { scoped: false }, make: { scoped: true }, add: 1 },
  { label: "Extension", right: "ext", noun: "an extension", c: "ext", group: ["ext"], on: (v) => v === true, col: "#b08a5a", tip: "The weapon's right-click mode on: silencer, crossed pistols, raised launcher, magazine flip", rest: { ext: false }, make: { ext: true }, add: 2 },
  { label: "Weapon", noun: "weapon", c: "weaponId", group: ["weaponId", "weaponSlot", "weapon"], on: () => true, col: "#6a8fb8", tip: "What the player holds: each swap plays the draw animation; drag an end to swap sooner or later, right-click to remove a swap", rest: {}, add: 0 },
  { label: "Crouch", noun: "a crouch", c: "crouch", group: ["crouch"], on: (v) => v === true, col: "#7bb06a", tip: "Crouching", rest: { crouch: false }, make: { crouch: true }, add: 1 },
  { label: "Jump", noun: "a jump", c: "airborne", group: ["airborne"], on: (v) => v === true, reads: ["airborne", "ladder"], val: (get) => get("airborne") === true && get("ladder") !== true, col: "#5ab0b0", tip: "In the air (the jump and fall animation)", rest: { airborne: false }, make: { airborne: true }, add: 0.6 },
  { label: "Helmet off", noun: "a helmet-off stretch", c: "helmetOff", group: ["helmetOff"], on: (v) => v === true, col: "#8a7a9a", tip: "Helmet off", rest: { helmetOff: false }, make: { helmetOff: true }, add: 2 },
  { label: "Hidden", noun: "a hidden stretch", c: "hidden", group: ["hidden"], on: (v) => v === true, col: "#7a828c", tip: "Out of the shot: gone over the block (a player as if it left) and back after it", rest: { hidden: false }, make: { hidden: true }, add: 2, kinds: ALL },
  { label: "Clip", noun: "a clip", c: "clip", group: ["clip"], on: (v) => typeof v === "string" && v !== "", col: "#5a9ad8", tip: "The model's own animation, from the block's start; right-click for another clip", rest: { clip: "" }, add: 2, kinds: ["prop"] },
  { label: "Emit", noun: "an emit", c: "emit", group: ["emit"], on: (v) => v === true, col: "#f07a30", tip: "The effect plays at the block's start, and again every Repeat seconds while it lasts", rest: { emit: false }, make: { emit: true }, add: 0.1, kinds: ["fx"] },
  { label: "Dead", noun: "a death", c: "alive", group: ["alive", "hp"], on: (v) => v === false, col: "#a05060", tip: "Dead: drag to die earlier or later (the kill-feed line goes too)", rest: { alive: true, hp: 100 }, make: { alive: false, hp: 0 }, add: 3 },
];
export const DS_ROW = 12;

/** [RECRIADO] the dope sheet's key rows: a diamond per key that sets `chans`; a double-click keys `key` */
export type KeyRow = { label: string; noun: string; chans: readonly Chan[]; key: readonly Chan[]; col: string; tip: string; kinds?: readonly RowFor[] };
export const KEYROWS: readonly KeyRow[] = [
  { label: "Position", noun: "Position key", chans: ["x", "y", "z", "vel"], key: ["x", "y", "z"], col: "#e8c060", tip: "Position keys: drag to retime, Shift + click picks more, right-click for blend or delete, double-click keys where the player is", kinds: ALL },
  { label: "Rotation", noun: "Rotation key", chans: ["yaw", "pitch", "roll"], key: ["yaw", "pitch", "roll"], col: "#c890e8", tip: "Facing and aim keys (an object's roll too): drag to retime, Shift + click picks more, right-click for blend or delete, double-click keys the aim there", kinds: ALL },
  { label: "Health", noun: "Health key", chans: ["hp"], key: ["hp"], col: "#60c0c0", tip: "Health keys: drag to retime, Shift + click picks more, right-click for blend or delete, double-click keys the health there" },
  { label: "Scale", noun: "Scale key", chans: ["scale"], key: ["scale"], col: "#8ad070", tip: "Size keys: drag to retime, right-click for blend or delete, double-click keys the size there", kinds: ["prop", "fx"] },
  { label: "Light", noun: "Light key", chans: ["color", "power", "range", "cone", "blur"], key: ["color", "power", "range", "cone", "blur"], col: "#f0d860", tip: "Colour, power, range and cone keys: drag to retime, right-click for blend or delete, double-click keys the light as it is there", kinds: ["light"] },
];
/** a key row's code among the shown rows: KR + its index (DOPE rows are their index) */
export const KR = 100;

/** [RECRIADO] the graph editor's curves: a channel (or a part of the position) as a number, and back into a key's value */
export type GraphCh = "x" | "y" | "z" | "yaw" | "pitch" | "hp" | "roll" | "scale" | "r" | "g" | "b" | "power" | "range" | "cone" | "blur";
export type GraphDef = { k: GraphCh; label: string; col: string; ch: Chan; on: boolean; min: number; of: (v: unknown) => number; to: (n: number, old: unknown, kind?: ActorKind) => KeyVals; fmt: (n: number) => string; kinds?: readonly RowFor[] };
export const DEG = 180 / Math.PI, GP = 10; // GP: the graph's top and bottom margin (px)
// each axis its own channel: a key on one retimes, blends and deletes apart from the others
const posAxis = (i: number) => ({
  ch: (["x", "y", "z"] as const)[i] as Chan, min: 0.25, fmt: (n: number) => `${n.toFixed(1)} m`, of: (v: unknown) => v as number,
  to: (n: number): KeyVals => ({ [(["x", "y", "z"] as const)[i]]: n }),
});
// a light's colour, a curve a component: one curve's edit keeps the key's other two
const rgb = (i: number) => ({
  ch: "color" as Chan, min: 0.05, kinds: ["light"] as const, fmt: (n: number) => n.toFixed(2), of: (v: unknown) => (v as Vec3)[i],
  to: (n: number, old: unknown): KeyVals => ({ color: (old as Vec3).map((x, j) => (j === i ? Math.max(0, n) : x)) as Vec3 }),
});
export const GRAPH: readonly GraphDef[] = [
  { k: "x", label: "X", col: "#e0605a", on: true, ...posAxis(0) },
  { k: "y", label: "Y", col: "#70c060", on: true, ...posAxis(1) },
  { k: "z", label: "Z", col: "#5a8ae0", on: true, ...posAxis(2) },
  { k: "yaw", label: "Yaw", col: "#e0c050", ch: "yaw", on: false, min: 5, fmt: (n) => `${n.toFixed(0)}°`, of: (v) => (v as number) * DEG, to: (n) => ({ yaw: n / DEG }) },
  { k: "pitch", label: "Pitch", col: "#c070e0", ch: "pitch", on: false, min: 5, fmt: (n) => `${n.toFixed(0)}°`, of: (v) => (v as number) * DEG, to: (n, _old, kind) => ({ pitch: (kind ? n : Math.max(-89, Math.min(89, n))) / DEG }) }, // an object turns past vertical
  { k: "hp", label: "Health", col: "#60c0c0", ch: "hp", on: false, min: 5, fmt: (n) => n.toFixed(0), of: (v) => v as number, to: (n) => ({ hp: Math.max(0, Math.min(100, Math.round(n))) }), kinds: ["player"] },
  { k: "roll", label: "Roll", col: "#e070a0", ch: "roll", on: false, min: 5, fmt: (n) => `${n.toFixed(0)}°`, of: (v) => (v as number) * DEG, to: (n) => ({ roll: n / DEG }), kinds: ["prop", "light", "fx"] },
  { k: "scale", label: "Scale", col: "#8ad070", ch: "scale", on: false, min: 0.1, fmt: (n) => `${n.toFixed(2)}×`, of: (v) => v as number, to: (n) => ({ scale: Math.max(0.01, n) }), kinds: ["prop", "fx"] },
  { k: "r", label: "Red", col: "#ff7a70", on: false, ...rgb(0) },
  { k: "g", label: "Green", col: "#7ae07a", on: false, ...rgb(1) },
  { k: "b", label: "Blue", col: "#7aa8ff", on: false, ...rgb(2) },
  { k: "power", label: "Power", col: "#f0d860", ch: "power", on: false, min: 0.5, fmt: (n) => n.toFixed(1), of: (v) => v as number, to: (n) => ({ power: Math.max(0, n) }), kinds: ["light"] },
  { k: "range", label: "Range", col: "#d0a040", ch: "range", on: false, min: 0.5, fmt: (n) => `${n.toFixed(1)} m`, of: (v) => v as number, to: (n) => ({ range: Math.max(0.1, n) }), kinds: ["light"] },
  { k: "cone", label: "Cone", col: "#e0a0f0", ch: "cone", on: false, min: 2, fmt: (n) => `${n.toFixed(0)}°`, of: (v) => (v as number) * DEG, to: (n) => ({ cone: Math.max(1, Math.min(89, n)) / DEG }), kinds: ["light"] },
  { k: "blur", label: "Edge", col: "#a0b0c0", ch: "blur", on: false, min: 0.05, fmt: (n) => n.toFixed(2), of: (v) => v as number, to: (n) => ({ blur: Math.max(0, Math.min(1, n)) }), kinds: ["light"] },
];
/** the key row a curve's keys are picked on (Position, Rotation, Health) */
export const graphRow = (c: GraphDef): number => KR + KEYROWS.findIndex((R) => R.chans.includes(c.ch));

/** the first block ending at or after t (blocks in time order) */
export function runFrom(R: readonly { b: number }[], t: number): number {
  let lo = 0, hi = R.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (R[m].b < t) lo = m + 1; else hi = m; }
  return lo;
}

/** the first key at or after t (keys in time order) */
export function keyFrom(K: readonly { t: number }[], t: number): number {
  let lo = 0, hi = K.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (K[m].t < t) lo = m + 1; else hi = m; }
  return lo;
}

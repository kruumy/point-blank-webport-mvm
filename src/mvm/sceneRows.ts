import type { Vec3 } from "../game/netAdapter";
import type { Chan, KeyVals } from "./scene";

/** [RECRIADO] the dope sheet's rows: a held channel's stretches as blocks to drag (Blender's action editor); a block of
 *  `make` is what a double-click adds, `add` s long, and `rest` what a moved block leaves behind where no value was before it */
export type DopeRow = { label: string; noun: string; c: Chan; group: readonly Chan[]; on: (v: unknown) => boolean; col: string; tip: string; rest: KeyVals; make?: KeyVals; add: number;
  /** the row's value from its channels (`reads`, else its group), where one channel alone does not say it */
  val?: (get: (c: Chan) => unknown) => unknown; reads?: readonly Chan[];
  /** the scope: worked out over time as playback does (Scene.scopeRuns), edited by Scene.setScope */
  scope?: true;
  /** rows sharing a lane show on one line under its name (Attack: shots and heavy attacks; Action: reloads and the like, and zooms) */
  lane?: string;
  /** offered to add only while the held weapon's right click does this (Theater.rightKind) */
  right?: RightClick };
/** what a weapon's right click does (Theater.rightKind) */
export type RightClick = "heavy" | "scope" | "ext";
const CLICK: readonly Chan[] = ["firing", "torsoAction", "heavy"];
// what a shot block writes: its "fire" in torsoAction goes around the reloads and zooms there (Theater.shotTorso)
const SHOT: readonly Chan[] = ["firing", "heavy"];
export const DOPE: readonly DopeRow[] = [
  { label: "Shots", lane: "Attack", noun: "shots", c: "firing", group: SHOT, reads: CLICK, on: (v) => v === true, val: (get) => (get("firing") === true || get("torsoAction") === "fire") && get("heavy") !== true, col: "#e86a3a", tip: "Shots and swings, a grenade's throw, and (orange) a melee heavy attack. Drag to attack earlier or later (their hits and kill go too)", rest: { firing: false, heavy: false }, make: { firing: true, heavy: false }, add: 0.1 },
  { label: "Heavy attack", lane: "Attack", right: "heavy", noun: "a heavy attack", c: "firing", group: SHOT, reads: CLICK, on: (v) => v === true, val: (get) => (get("firing") === true || get("torsoAction") === "fire") && get("heavy") === true, col: "#e8a03a", tip: "A knife's or the M1887's right click: its heavy attack", rest: { firing: false, heavy: false }, make: { firing: true, heavy: true }, add: 0.1 },
  { label: "Action", lane: "Action", noun: "a reload", c: "torsoAction", group: ["torsoAction"], on: (v) => typeof v === "string" && v !== "idle" && v !== "fire" && v !== "change" && v !== "zoom", col: "#d0a040", tip: "Reload, grenade ready, plant, defuse, and (purple) a zoom or scope: from the zoom until the player goes idle, reloads or swaps (shots keep it, as in the game). Drag a block to start it elsewhere, a zoom's ends to retime it", rest: { torsoAction: "idle" }, make: { torsoAction: "reload" }, add: 2 },
  { label: "Zoom", lane: "Action", right: "scope", noun: "a zoom", c: "torsoAction", group: ["torsoAction"], on: (v) => v === true, col: "#9a7ad8", tip: "Zoomed or scoped in", rest: {}, make: { torsoAction: "zoom" }, add: 1, scope: true },
  { label: "Extension", right: "ext", noun: "an extension", c: "ext", group: ["ext"], on: (v) => v === true, col: "#b08a5a", tip: "The weapon's right-click mode on: silencer, crossed pistols, raised launcher, magazine flip", rest: { ext: false }, make: { ext: true }, add: 2 },
  { label: "Weapon", noun: "weapon", c: "weaponId", group: ["weaponId", "weaponSlot", "weapon"], on: () => true, col: "#6a8fb8", tip: "What the player holds: each swap plays the draw animation; drag an end to swap sooner or later, right-click to remove a swap", rest: {}, add: 0 },
  { label: "Crouch", noun: "a crouch", c: "crouch", group: ["crouch"], on: (v) => v === true, col: "#7bb06a", tip: "Crouching", rest: { crouch: false }, make: { crouch: true }, add: 1 },
  { label: "Jump", noun: "a jump", c: "airborne", group: ["airborne"], on: (v) => v === true, reads: ["airborne", "ladder"], val: (get) => get("airborne") === true && get("ladder") !== true, col: "#5ab0b0", tip: "In the air (the jump and fall animation)", rest: { airborne: false }, make: { airborne: true }, add: 0.6 },
  { label: "Helmet off", noun: "a helmet-off stretch", c: "helmetOff", group: ["helmetOff"], on: (v) => v === true, col: "#8a7a9a", tip: "Helmet off", rest: { helmetOff: false }, make: { helmetOff: true }, add: 2 },
  { label: "Hidden", noun: "a hidden stretch", c: "hidden", group: ["hidden"], on: (v) => v === true, col: "#7a828c", tip: "Out of the shot: the player is gone over the block (as if it left) and back after it", rest: { hidden: false }, make: { hidden: true }, add: 2 },
  { label: "Dead", noun: "a death", c: "alive", group: ["alive", "hp"], on: (v) => v === false, col: "#a05060", tip: "Dead: drag to die earlier or later (the kill-feed line goes too)", rest: { alive: true, hp: 100 }, make: { alive: false, hp: 0 }, add: 3 },
];
export const DS_ROW = 12;

/** [RECRIADO] the dope sheet's key rows: a diamond per key of the user's that sets `chans`, retimed or deleted on its own;
 *  `key` is what a double-click keys there, from where the player is */
export type KeyRow = { label: string; noun: string; chans: readonly Chan[]; key: readonly Chan[]; col: string; tip: string };
export const KEYROWS: readonly KeyRow[] = [
  { label: "Position", noun: "Position key", chans: ["x", "y", "z", "vel"], key: ["x", "y", "z"], col: "#e8c060", tip: "Position keys: drag to retime, Shift + click picks more, right-click for blend or delete, double-click keys where the player is" },
  { label: "Rotation", noun: "Rotation key", chans: ["yaw", "pitch"], key: ["yaw", "pitch"], col: "#c890e8", tip: "Facing and aim keys: drag to retime, Shift + click picks more, right-click for blend or delete, double-click keys the aim there" },
  { label: "Health", noun: "Health key", chans: ["hp"], key: ["hp"], col: "#60c0c0", tip: "Health keys: drag to retime, Shift + click picks more, right-click for blend or delete, double-click keys the health there" },
];
/** a key row's code among the shown rows: KR + its index (DOPE rows are their index) */
export const KR = 100;

/** [RECRIADO] the graph editor's curves: a channel (or a part of the position) as a number, and back into a key's value */
export type GraphCh = "x" | "y" | "z" | "yaw" | "pitch" | "hp";
export type GraphDef = { k: GraphCh; label: string; col: string; ch: Chan; on: boolean; min: number; of: (v: unknown) => number; to: (n: number, old: unknown) => KeyVals; fmt: (n: number) => string };
export const DEG = 180 / Math.PI, GP = 10; // GP: the graph's top and bottom margin (px)
// each axis its own channel: a key on one retimes, blends and deletes apart from the others
const posAxis = (i: number) => ({
  ch: (["x", "y", "z"] as const)[i] as Chan, min: 0.25, fmt: (n: number) => `${n.toFixed(1)} m`, of: (v: unknown) => v as number,
  to: (n: number): KeyVals => ({ [(["x", "y", "z"] as const)[i]]: n }),
});
export const GRAPH: readonly GraphDef[] = [
  { k: "x", label: "X", col: "#e0605a", on: true, ...posAxis(0) },
  { k: "y", label: "Y", col: "#70c060", on: true, ...posAxis(1) },
  { k: "z", label: "Z", col: "#5a8ae0", on: true, ...posAxis(2) },
  { k: "yaw", label: "Yaw", col: "#e0c050", ch: "yaw", on: false, min: 5, fmt: (n) => `${n.toFixed(0)}°`, of: (v) => (v as number) * DEG, to: (n) => ({ yaw: n / DEG }) },
  { k: "pitch", label: "Pitch", col: "#c070e0", ch: "pitch", on: false, min: 5, fmt: (n) => `${n.toFixed(0)}°`, of: (v) => (v as number) * DEG, to: (n) => ({ pitch: Math.max(-89, Math.min(89, n)) / DEG }) },
  { k: "hp", label: "Health", col: "#60c0c0", ch: "hp", on: false, min: 5, fmt: (n) => n.toFixed(0), of: (v) => v as number, to: (n) => ({ hp: Math.max(0, Math.min(100, Math.round(n))) }) },
];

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

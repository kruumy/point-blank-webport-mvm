import type { HitEvent, PlayerState, Vec3 } from "../game/netAdapter";
import type { Team } from "../game/types";
import { r3, type DemoRecord } from "./demo.ts";
import { zoomOf } from "../game/replicatedZoom.ts";

/** [RECRIADO] A demo as a scene to animate, after Blender: every actor is keyframes, sampled into the states a match would have sent */

/** ease: the curve flat at the key, so it slows out of it and into it, whatever the keys around do */
export type Interp = "constant" | "linear" | "bezier" | "ease";
/** [RECRIADO] what a prop, light or FX spawner keys beyond its place and facing (a player has none of them). roll, cone: radians;
 * color: a light's rgb (0-1), times power; clip: the model's animation playing ("" none); emit: an FX spawner firing */
export interface ObjVals { roll: number; scale: number; color: Vec3; power: number; range: number; cone: number; blur: number; clip: string; emit: boolean }
/** a scene actor that is no player: compiled into no state stream, drawn by the theater (objects.ts) */
export type ActorKind = "prop" | "light" | "fx";
/** an object's own settings over the whole demo: `model` an objects/index.json id, `fx` a weaponfx.json effect, `every` an
 * FX spawner's repeat (s; 0 = once a block), `shadow` a light's shadows */
export interface ObjDef { model?: string; light?: "point" | "spot"; shadow?: boolean; fx?: string; every?: number }
/** a state's fields but who the actor is and the clocks; its pos as x, y and z, each keyed alone (After Effects' separate dimensions) */
export type Chan = Exclude<keyof PlayerState, "id" | "name" | "team" | "bot" | "t" | "deathPick" | "deathKind" | "pos"> | "x" | "y" | "z" | keyof ObjVals;
export type KeyVals = { [C in Chan]?: C extends keyof PlayerState ? PlayerState[C] : C extends keyof ObjVals ? ObjVals[C] : number };
/** a key's values as an edit may give them: a whole place as pos, split into x, y and z when set */
export type KeyIn = KeyVals & { pos?: Vec3 };
export const AXES = ["x", "y", "z"] as const;
/** pos as its three channels (a state's own fields kept: a recorded tick saves back as the state it was) */
export function splitPos(v: KeyIn): KeyVals {
  if (!v.pos) return v;
  const { pos, ...rest } = v;
  return { ...rest, x: pos[0], y: pos[1], z: pos[2] };
}
/** a recorded tick's key back as its state */
function stateOfKey(v: KeyVals): PlayerState {
  const { x, y, z, ...rest } = v;
  return { ...rest, pos: [x ?? 0, y ?? 0, z ?? 0] } as unknown as PlayerState;
}
/** channel c's value in a state (an axis from its pos) */
export function chanOf(s: PlayerState, c: Chan): unknown {
  const i = AXES.indexOf(c as (typeof AXES)[number]);
  return i >= 0 ? s.pos[i] : s[c as keyof PlayerState];
}
/** the numbers picked keys change by (or, typed, to) */
export type KeyDelta = Partial<Record<(typeof DELTA)[number], number>>;
/** the channels picked keys change together (offsetKeys) */
export const DELTA = ["x", "y", "z", "yaw", "pitch", "hp", "roll", "scale"] as const;
/** the place a key sets whole, else undefined */
export function posOf(v: KeyVals): Vec3 | undefined {
  return v.x !== undefined && v.y !== undefined && v.z !== undefined ? [v.x, v.y, v.z] : undefined;
}
/** an older file's per-row blends on pos: on each axis */
function splitIps(ips: (Key["ips"] & { pos?: Interp }) | undefined): Key["ips"] {
  if (!ips?.pos) return ips;
  const { pos, ...rest } = ips;
  return { ...rest, x: pos, y: pos, z: pos };
}
/** `rec`: a recorded state (saved back as one); `o`: its place in the file, kept for records on the same tick (not saved) */
export interface Key { t: number; v: KeyVals; ip?: Interp; rec?: true; o?: number;
  /** a key row's own blend over the key's (the dope sheet's Position, Rotation and Health rows blend apart) */
  ips?: Partial<Record<Chan, Interp>> }
/** how channel c blends out of key k: its row's own blend, else the key's; health holds unless told (the game's health steps) */
export function ipOf(k: Key, c: Chan): Interp {
  return k.ips?.[c] ?? (c === "hp" ? "constant" : k.ip ?? (k.rec ? "linear" : "bezier"));
}
/** the blends key k has on those of `chans` it sets */
export function ipsOf(k: Key, chans: readonly Chan[]): Key["ips"] {
  return Object.fromEntries(chans.flatMap((c) => (k.v[c] !== undefined && BLEND.includes(c) ? [[c, ipOf(k, c)]] : [])));
}
/** `rec` (in the file only): a recorded actor the theater edited; `kind`: an object, not a player */
export interface ActorDef { id: string; name: string; team: Team; bot?: boolean; rec?: true; kind?: ActorKind; obj?: ObjDef }
/** `made`: added in the theater, not recorded */
export interface SceneActor extends ActorDef { keys: Key[]; made?: boolean }
type Ev = { r: DemoRecord; o: number };

/** an object's numbers that blend, past its place and facing */
const OBJ_NUM: readonly Chan[] = ["scale", "color", "power", "range", "cone", "blur"];
/** numbers that blend (yaw by the short way round); the rest hold, health included: it drops in hits, not slides */
const NUM: readonly Chan[] = ["x", "y", "z", "vel", "yaw", "pitch", "roll", ...OBJ_NUM];
/** the channels a blend applies to: the numbers, health too */
export const BLEND: readonly Chan[] = [...NUM, "hp"];
export const CHANNELS: readonly Chan[] = ["x", "y", "z", "yaw", "pitch", "alive", "hp", "crouch", "firing", "torsoAction", "weaponId", "weaponSlot", "weapon",
  "moving", "running", "moveDir", "airborne", "ladder", "ext", "zoomType", "heavy", "helmetOff", "chara", "vel", "hidden", "scoped",
  "roll", "scale", "color", "power", "range", "cone", "blur", "clip", "emit"];
/** worked out from the motion where no key of the actor's own sets them */
const AUTO: readonly Chan[] = ["vel", "moving", "running", "moveDir"];
/** a made actor stands from its first key, sampled at this rate (the 20 Hz a match sends, a little finer for curves) */
export const SAMPLE = 1 / 30;
// PB_CHARA walk.front 4.2 m/s, run 6.5: above a walk the body runs
const WALK = 4.4, STILL = 0.4;
/** a recorded actor's two ticks this far apart (or across a death) are a gap, not a move (as DemoNet.poses) */
const GAP = 0.5;
export const EPS = 1e-4;
/** the aim's limit, as an edit sets it (offsetKeys, the graph) */
const PITCH = (89 * Math.PI) / 180;

const DEFAULTS: Required<Pick<KeyVals, "x" | "y" | "z" | "vel" | "yaw" | "pitch" | "crouch" | "alive" | "hp" | "weapon" | "firing" | "hidden" | "heavy" | "scoped">> = {
  x: 0, y: 0, z: 0, vel: [0, 0, 0], yaw: 0, pitch: 0, crouch: false, alive: true, hp: 100, weapon: "", firing: false, hidden: false, heavy: false, scoped: false,
};
/** [RECRIADO] an object's values no key sets: a white 5 m light of 4, a 35 degree spot (cone is the half angle) */
export const OBJ_DEFAULTS: ObjVals = { roll: 0, scale: 1, color: [1, 0.85, 0.65], power: 4, range: 8, cone: (35 * Math.PI) / 180, blur: 0.3, clip: "", emit: false };
/** what a channel no key sets is, a player's or an object's: a block put back (fill, setRange) */
const HELD_AT_REST: Record<string, unknown> = { ...OBJ_DEFAULTS, ...DEFAULTS };
/** an object at t: what objects.ts draws */
export type ObjState = ObjVals & { pos: Vec3; yaw: number; pitch: number; hidden: boolean; clipT: number };

export class Scene {
  readonly actors = new Map<string, SceneActor>();
  events: Ev[] = [];
  /** the scene's set length (s); the demo runs to the later of it and its last record */
  len = 0;
  private orig: DemoRecord[] | null = null;
  private nextO = 0;
  /** the end the made actors last compiled to */
  private end = 0;
  /** per actor: what it compiled to (dropped by an edit) and, per channel, the indices of the keys that set it */
  private readonly compiled = new Map<string, DemoRecord[]>();
  /** each actor's throws its Fire blocks make (throwsOf) */
  private readonly thrown = new Map<string, DemoRecord[]>();
  /** [RECRIADO] what a weapon throws when fired (its speed m/s and fuse s), undefined for a gun: the theater sets it from the weapon list */
  private throwable?: (weaponId: number) => { speed: number; fuse: number } | undefined;
  /** sets `throwable`; true when playback changes with it (an edited scene) */
  setThrowable(f: (weaponId: number) => { speed: number; fuse: number } | undefined): boolean {
    this.throwable = f;
    this.thrown.clear();
    return !this.orig;
  }
  private readonly chanIdx = new Map<string, Map<Chan, number[]>>();
  /** per channel index: the keys that start a death, and the user's position keys (gone with the index they were built from) */
  private readonly bodyIdx = new WeakMap<Map<Chan, number[]>, { starts: number[]; placed: number[] }>();
  /** actors whose keys are all recorded states and unedited: they play the recorded records as they are */
  private readonly pristine = new Set<string>();

  // a plain field, not a parameter property: node's type stripping (src/mvm/test) cannot run those
  constructor(recs: DemoRecord[], made: readonly ActorDef[] = [], len = 0) {
    this.load(recs, made, len);
  }

  /** the scene a file holds (also Discard: back to the last save) */
  load(recs: DemoRecord[], made: readonly ActorDef[] = [], len = 0): void {
    this.actors.clear(); this.events = []; this.compiled.clear(); this.thrown.clear(); this.chanIdx.clear(); this.pristine.clear();
    this.len = len;
    this.orig = recs;
    this.nextO = Math.max(this.nextO, recs.length); // never back: undoing a Discard brings back keys numbered before it
    recs.forEach((r, o) => {
      if (r.k === "state") this.actor(r.s).keys.push({ t: r.t, v: splitPos(r.s as KeyIn), rec: true, ...(r.ips ? { ips: r.ips } : {}), o });
      else if (r.k !== "key") this.events.push({ r, o });
    });
    // after the recorded ones: the player list keeps the recording's order first
    for (const { rec, ...d } of made) if (!rec) this.actors.set(d.id, { ...d, keys: [], made: true }); else if (!this.actors.has(d.id)) this.actors.set(d.id, { ...d, keys: [] });
    const edited = new Set(made.map((d) => d.id));
    // after the states: a key may come before its recorded actor's first tick
    recs.forEach((r, o) => { if (r.k === "key") this.actors.get(r.id)?.keys.push({ t: r.t, v: splitPos(r.v as KeyIn), ...(r.ip ? { ip: r.ip } : {}), ...(r.ips ? { ips: splitIps(r.ips) } : {}), o }); });
    for (const a of this.actors.values()) {
      a.keys.sort((p, q) => p.t - q.t || p.o! - q.o!);
      if (!edited.has(a.id) && a.keys.every((k) => k.rec)) this.pristine.add(a.id);
      // [RECRIADO] the zoom as its own channel (the Zoom row), worked out once as playback does: shots and reloads never move it after
      if (a.keys.some((k) => k.v.scoped !== undefined)) continue;
      let i = 0;
      const runs = this.scopeRuns(a, 0);
      for (const k of a.keys) if (i < runs.length && Math.abs(k.t - runs[i].a) < EPS) k.v = { ...k.v, scoped: runs[i++].v === true };
    }
    this.chanIdx.clear();
    // each hit's point on its victim as recorded, before any edit moves the victim
    for (const { r } of this.events) if (r.k === "hit") this.anchorHit(r.e, r.t);
    // no edit at all: the file's own records play, in their order
    if (made.length || [...this.actors.values()].some((a) => !this.pristine.has(a.id))) this.orig = null;
  }

  private actor(s: PlayerState): SceneActor {
    let a = this.actors.get(s.id);
    if (!a) this.actors.set(s.id, a = { id: s.id, name: s.name, team: s.team, ...(s.bot ? { bot: true } : {}), keys: [] });
    return a;
  }

  /** an actor's keys changed: it compiles again and the file order no longer holds */
  touch(id: string): void {
    this.compiled.delete(id);
    this.thrown.delete(id);
    this.chanIdx.delete(id);
    this.pristine.delete(id);
    this.orig = null;
  }
  /** the events changed */
  touchEvents(): void { this.orig = null; this.thrown.clear(); }

  /** the last record time, or the set length */
  dur(recs: readonly DemoRecord[]): number { return Math.max(this.len, recs.length ? recs[recs.length - 1].t : 0); }

  // ---- playback ----
  /** the state stream to play: each actor's channels sampled, merged with the events in time order */
  compile(): DemoRecord[] {
    if (this.orig) return this.orig;
    const all: { r: DemoRecord; o: number }[] = this.events.map((e) => e);
    // the end the made actors stand to: the set length, or the last thing anyone does
    let end = this.len;
    for (const e of this.events) end = Math.max(end, e.r.t);
    for (const a of this.actors.values()) if (a.keys.length) end = Math.max(end, a.keys[a.keys.length - 1].t);
    if (end !== this.end) { this.end = end; for (const a of this.actors.values()) if (a.made) this.compiled.delete(a.id); }
    for (const a of this.actors.values()) {
      if (a.kind) continue; // an object is no player: the theater draws it from its keys (objects.ts)
      if (this.pristine.has(a.id)) { for (const k of a.keys) all.push({ r: { t: k.t, k: "state", s: stateOfKey(k.v) }, o: k.o! }); continue; }
      let out = this.compiled.get(a.id);
      if (!out) this.compiled.set(a.id, out = this.sampleActor(a, end));
      for (const r of out) all.push({ r, o: Infinity });
      let th = this.thrown.get(a.id);
      if (!th) this.thrown.set(a.id, th = this.throwsOf(a, end));
      for (const r of th) all.push({ r, o: Infinity });
    }
    all.sort((p, q) => p.r.t - q.r.t || p.o - q.o);
    return all.map((x) => x.r);
  }

  /** [RECRIADO] a Fire block that starts with a throwable in hand throws it, unless the recording threw one there */
  private throwsOf(a: SceneActor, end: number): DemoRecord[] {
    const can = this.throwable;
    if (!can) return [];
    const own = this.events.flatMap((e) => (e.r.k === "throw" && e.r.e.actorId === a.id && e.r.e.state === "throw" ? [e.r.t] : []));
    const out: DemoRecord[] = [];
    // above every recorded index (slot * 16 + seq % 16, 16 slots): game.ts keys a grenade in flight by actor and index
    let idx = 0;
    for (const r of this.runsOf(a, ["firing", "torsoAction"], (get) => get("firing") === true || get("torsoAction") === "fire", end)) {
      if (r.v !== true || own.some((t) => Math.abs(t - r.a) < 0.3)) continue;
      const s = this.stateAt(a, r.a), wid = s.weaponId, g = wid ? can(wid) : undefined;
      if (!wid || !g || !s.alive) continue;
      const cp = Math.cos(s.pitch), dir: Vec3 = [-Math.sin(s.yaw) * cp, Math.sin(s.pitch), -Math.cos(s.yaw) * cp];
      const pos: Vec3 = [s.pos[0] + dir[0] * 0.5, s.pos[1] + 1.5 + dir[1] * 0.5, s.pos[2] + dir[2] * 0.5], i = 256 + (idx++ % 16);
      out.push({ t: r.a, k: "throw", e: { actorId: a.id, idx: i, state: "throw", weaponId: wid, pos, vel: dir.map((v) => v * g.speed) as Vec3 } },
        { t: r3(r.a + g.fuse), k: "throw", e: { actorId: a.id, idx: i, state: "explode", weaponId: wid, pos, vel: [0, 0, 0], inPlace: true } });
    }
    return out;
  }

  /** the times an actor is sampled at: its keys, and a fine grid where a made key shapes the motion */
  private sampleActor(a: SceneActor, end: number): DemoRecord[] {
    const K = a.keys, times: number[] = [];
    if (!K.length) return [];
    // a recorded leave: gone until its next key (a state after a leave plays as a rejoin)
    const left = this.events.flatMap((e) => (e.r.k === "leave" && e.r.id === a.id ? [e.r.t] : []));
    for (let i = 0; i < K.length; i++) {
      times.push(K[i].t);
      const next = Math.min(K[i + 1]?.t ?? (a.made ? end : K[i].t), left.find((t) => t >= K[i].t - EPS) ?? Infinity);
      if (K[i].rec && K[i + 1]?.rec && !K[i].ip && !K[i].ips && !K[i + 1].ip && !K[i + 1].ips) continue;
      for (let n = Math.floor(K[i].t / SAMPLE) + 1; n * SAMPLE < next - EPS; n++) times.push(n * SAMPLE);
    }
    if (a.made && end > K[K.length - 1].t + EPS && !left.some((t) => t >= K[K.length - 1].t - EPS)) times.push(end);
    const out: DemoRecord[] = [];
    let last = -1;
    let shown = false;
    for (const t of times) {
      if (t - last < EPS || left.some((l) => Math.abs(l - t) < EPS)) continue;
      last = t;
      const s = this.stateAt(a, t);
      // hidden: out of the match as a player who left, back with its next state (DemoNet plays a state after a leave as a rejoin)
      if (s.hidden) { if (shown) out.push({ t, k: "leave", id: a.id }); shown = false; continue; }
      delete s.hidden;
      shown = true;
      out.push({ t, k: "state", s });
    }
    return out;
  }

  /** the full state of `a` at `t`: every channel from its keys, the motion channels no key sets from the motion */
  stateAt(a: SceneActor, t: number): PlayerState {
    const s = { id: a.id, name: a.name, team: a.team, ...(a.bot ? { bot: true } : {}), t: Math.round(t * 1000) } as PlayerState;
    const w = s as unknown as Record<Chan, unknown>;
    for (const c of CHANNELS) {
      const v = this.channelAt(a, c, t);
      if (v !== undefined) w[c] = v;
      else if (c in DEFAULTS) w[c] = (DEFAULTS as Record<string, unknown>)[c];
      else if (a.kind && c in OBJ_DEFAULTS) w[c] = (OBJ_DEFAULTS as unknown as Record<string, unknown>)[c];
    }
    const xyz = w as unknown as Record<"x" | "y" | "z", number>;
    // [INFERIDO] a body lies where it fell, as every recording has it (a dead player's position stays put): a moved death too
    s.pos = (!s.alive && this.posAt(a, this.bodyFrom(a, t))) || [xyz.x, xyz.y, xyz.z];
    delete (w as Partial<typeof w>).x; delete (w as Partial<typeof w>).y; delete (w as Partial<typeof w>).z;
    // the moving body's legs: from its path, unless a key of the user's says otherwise
    const auto = a.kind ? [] : AUTO.filter((c) => !this.userSet(a, c, t));
    if (auto.length && this.shapedBy(a, t)) {
      const d = SAMPLE / 2, p0 = this.posAt(a, t - d), p1 = this.posAt(a, t + d);
      const vel: Vec3 = p0 && p1 ? [(p1[0] - p0[0]) / (2 * d), (p1[1] - p0[1]) / (2 * d), (p1[2] - p0[2]) / (2 * d)] : [0, 0, 0];
      const sp = Math.hypot(vel[0], vel[2]), moving = s.alive && sp > STILL;
      if (auto.includes("vel")) s.vel = vel;
      if (auto.includes("moving")) s.moving = moving;
      if (auto.includes("running")) s.running = moving && sp > WALK;
      if (auto.includes("moveDir")) s.moveDir = moveDir8(vel, s.yaw);
    }
    if (!s.alive) s.vel = [0, 0, 0]; // the held body: its path's speed is no motion of its own
    return s;
  }

  /** [RECRIADO] an object at t: its channels, and how long its clip has played (since the key that set it) */
  objAt(a: SceneActor, t: number): ObjState {
    const s = this.stateAt(a, t) as unknown as ObjState & PlayerState;
    return { ...(Object.fromEntries((Object.keys(OBJ_DEFAULTS) as (keyof ObjVals)[]).map((c) => [c, s[c]])) as unknown as ObjVals),
      pos: s.pos, yaw: s.yaw, pitch: s.pitch, hidden: !!s.hidden, clipT: s.clip ? t - this.heldSince(a, "clip", t) : 0 };
  }

  /** when the value channel c holds at t began: the first of the run of keys before t that set it the same */
  heldSince(a: SceneActor, c: Chan, t: number): number {
    const L = this.index(a).get(c) ?? [], K = a.keys;
    let i = lastAtOrBefore(K, L, t);
    if (i < 0) return L.length ? K[L[0]].t : 0;
    const v = JSON.stringify(K[L[i]].v[c]);
    while (i > 0 && JSON.stringify(K[L[i - 1]].v[c]) === v) i--;
    return K[L[i]].t;
  }

  /** [RECRIADO] the times an FX spawner fires in (from, to]: each Emit block's start, then every `every` s while it lasts */
  emitTimes(a: SceneActor, from: number, to: number): number[] {
    const every = Math.max(0, a.obj?.every ?? 0), out: number[] = [];
    for (const r of this.runs(a, "emit", Infinity)) {
      if (r.v !== true || r.a > to + EPS) continue;
      for (let n = 0; ; n++) {
        const t = r.a + n * every;
        if (t > to + EPS || (n > 0 && t >= r.b - EPS)) break;
        if (t > from + EPS) out.push(t);
        if (every <= 0) break;
      }
    }
    return out;
  }

  /** [INFERIDO] where the body `a` is dead in at t lies from: its death's first key, or a later position key of the user's in it (the body moved) */
  private bodyFrom(a: SceneActor, t: number): number {
    const m = this.index(a), K = a.keys;
    let b = this.bodyIdx.get(m);
    if (!b) {
      const L = m.get("alive") ?? [];
      this.bodyIdx.set(m, b = {
        starts: L.filter((i, j) => K[i].v.alive === false && (j === 0 || K[L[j - 1]].v.alive !== false)),
        placed: K.flatMap((k, i) => (!k.rec && AXES.some((c) => k.v[c] !== undefined) ? [i] : [])),
      });
    }
    const j = lastAtOrBefore(K, b.starts, t), p = lastAtOrBefore(K, b.placed, t);
    if (j < 0) return t; // dead before any key says so: no fall to hold
    return Math.max(K[b.starts[j]].t, p < 0 ? -Infinity : K[b.placed[p]].t);
  }

  /** the key of the user's in effect for channel c at t (its last one at or before t) */
  private userSet(a: SceneActor, c: Chan, t: number): boolean {
    const L = this.index(a).get(c);
    if (!L?.length) return false;
    const i = lastAtOrBefore(a.keys, L, t);
    return i >= 0 && !a.keys[L[i]].rec;
  }

  /** a key of the user's on either side of t on an axis of the actor's position: its motion is drawn, not recorded */
  private shapedBy(a: SceneActor, t: number): boolean {
    return AXES.some((c) => {
      const L = this.index(a).get(c);
      if (!L?.length) return false;
      const i = lastAtOrBefore(a.keys, L, t), p = a.keys[L[Math.max(0, i)]], n = a.keys[L[i + 1]];
      return !p.rec || (!!n && !n.rec);
    });
  }

  /** the place at t from its three channels (an axis no key sets at 0); undefined when none is keyed */
  posAt(a: SceneActor, t: number): Vec3 | undefined {
    const p = AXES.map((c) => this.channelAt(a, c, t) as number | undefined);
    return p.every((v) => v === undefined) ? undefined : (p.map((v) => v ?? 0) as Vec3);
  }

  /** one channel at t: held before the first key and after the last, blended between two by the first one's interpolation */
  channelAt(a: SceneActor, c: Chan, t: number): unknown {
    const L = this.index(a).get(c);
    if (!L?.length) return undefined;
    const K = a.keys, i = lastAtOrBefore(K, L, t);
    if (i < 0) return K[L[0]].v[c];
    const ka = K[L[i]], kb = K[L[i + 1]];
    if (!kb || t - ka.t < EPS || !BLEND.includes(c)) return ka.v[c];
    const ip = ipOf(ka, c);
    if (ip === "constant") return ka.v[c];
    if (jumps(ka, kb)) return ka.v[c];
    // an eased key stops the curve on both sides (After Effects' Easy Ease): out of it and into it
    const h = kb.t - ka.t, s = (t - ka.t) / h, inEase = ipOf(kb, c) === "ease";
    const flat = (k: Key | undefined, ref?: number[]): number[] | undefined => {
      if (!k) return undefined;
      const v = k.v[c] as number | Vec3;
      const f = typeof v === "number" ? [v] : [...v];
      if (c === "yaw" && ref) f[0] = unwrapNear(f[0], ref[0]);
      return f;
    };
    const fa = flat(ka)!, fb = flat(kb, fa)!;
    let out: number[];
    if (ip === "linear" && !inEase) out = fa.map((v, j) => v + (fb[j] - v) * s);
    else {
      // Hermite: an eased end flat, a linear one along the chord, a bezier one over the real gaps (as Campath: even speed)
      const kp = K[L[i - 1]], kn = K[L[i + 2]], fp = flat(kp, fa) ?? fa, fn = flat(kn, fb) ?? fb, chord = fa.map((v, j) => (fb[j] - v) / h);
      const m0 = ip === "ease" ? fa.map(() => 0) : ip === "linear" ? chord : fa.map((_, j) => (fb[j] - fp[j]) / ((kb.t - (kp?.t ?? ka.t)) || 1));
      const m1 = inEase ? fa.map(() => 0) : ip === "bezier" ? fa.map((_, j) => (fn[j] - fa[j]) / (((kn?.t ?? kb.t) - ka.t) || 1)) : chord;
      const s2 = s * s, s3 = s2 * s, h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
      out = fa.map((v, j) => h00 * v + h10 * h * m0[j] + h01 * fb[j] + h11 * h * m1[j]);
    }
    // a curve may overshoot its keys: health and aim stay in their range
    if (c === "hp") return Math.max(0, Math.min(100, Math.round(out[0])));
    if (c === "pitch" && !a.kind) return Math.max(-PITCH, Math.min(PITCH, out[0]));
    if (c === "color") return out.map((v) => Math.max(0, v)) as Vec3;
    if (c === "scale" || c === "power" || c === "range" || c === "blur") return Math.max(c === "scale" ? 0.01 : 0, c === "blur" ? Math.min(1, out[0]) : out[0]);
    if (c === "cone") return Math.max(0.01, Math.min(Math.PI / 2 - 0.01, out[0]));
    return out.length === 1 ? out[0] : (out as Vec3);
  }

  /** some key of a's sets channel c */
  animated(a: SceneActor, c: Chan): boolean { return !!this.index(a).get(c)?.length; }

  private index(a: SceneActor): Map<Chan, number[]> {
    let m = this.chanIdx.get(a.id);
    if (m) return m;
    this.chanIdx.set(a.id, m = new Map());
    a.keys.forEach((k, i) => { for (const c in k.v) if (k.v[c as Chan] !== undefined) { const l = m!.get(c as Chan); if (l) l.push(i); else m!.set(c as Chan, [i]); } });
    return m;
  }

  // ---- editing ----
  /** the index of a's key at t, or -1 */
  keyAt(a: SceneActor, t: number): number {
    return a.keys.findIndex((k) => Math.abs(k.t - t) < EPS);
  }

  /** sets channels at t: into the key there (a recorded one stays a recorded state), else a new key of the user's */
  setKey(id: string, t: number, given: KeyIn, ip?: Interp, ips?: Key["ips"]): void {
    const a = this.actors.get(id), vals = splitPos(given);
    if (!a) return;
    const i = this.keyAt(a, t);
    if (i >= 0) {
      // the blend on the channels set alone: the key's others keep theirs
      const k = a.keys[i], own: Key["ips"] = { ...(ip ? Object.fromEntries(NUM.flatMap((c) => (vals[c] !== undefined ? [[c, ip]] : []))) : {}), ...ips };
      a.keys[i] = { ...k, v: { ...k.v, ...vals }, ...(Object.keys(own).length ? { ips: { ...k.ips, ...own } } : {}) };
    }
    else a.keys.splice(firstAfterT(a.keys, t), 0, { t, v: { ...vals }, ...(ip ? { ip } : {}), ...(ips ? { ips } : {}), o: this.nextO++ });
    this.touch(id);
  }

  /** takes channels out of the key at t; a key left with none goes, a recorded one becomes the user's (it is no full state any more) */
  unsetKey(id: string, t: number, chans: readonly Chan[]): void {
    const a = this.actors.get(id), i = a ? this.keyAt(a, t) : -1;
    if (!a || i < 0) return;
    a.keys.splice(i, 1, ...without(a.keys[i].rec ? strip(a.keys[i]) : a.keys[i], chans));
    this.touch(id);
  }

  /** a recorded tick within half a second of t: the actor is dense there, and one key alone would last a tick */
  recNear(a: SceneActor, t: number): boolean {
    const i = firstAfterT(a.keys, t);
    return [a.keys[i - 1], a.keys[i]].some((k) => k?.rec && Math.abs(k.t - t) <= GAP);
  }

  /** from t until the recording itself changes each: one key alone would last a tick */
  setHold(id: string, t: number, given: KeyIn): void {
    const a = this.actors.get(id), vals = splitPos(given);
    if (!a) return;
    const chans = (Object.keys(vals) as Chan[]).filter((c) => !NUM.includes(c)), old = new Map(chans.map((c) => [c, JSON.stringify(this.channelAt(a, c, t))]));
    const open = new Set(chans);
    a.keys = a.keys.map((k) => {
      if (k.t <= t + EPS || !open.size) return k;
      let v: KeyVals | null = null;
      for (const c of [...open]) {
        if (k.v[c] === undefined) continue;
        if (!k.rec || JSON.stringify(k.v[c]) !== old.get(c)) { open.delete(c); continue; }
        (v ??= { ...k.v } as Record<string, unknown> as KeyVals);
        (v as Record<string, unknown>)[c] = vals[c];
      }
      return v ? { ...k, v } : k;
    });
    this.touch(id);
    this.setKey(id, t, vals);
  }

  /** the keys `os` (order numbers) changed together, as After Effects does: by d, or `abs` to it; `floor` sets moved places down */
  offsetKeys(id: string, os: readonly number[], d: KeyDelta, opt: { abs?: boolean; floor?: (p: Vec3) => number } = {}): number {
    const a = this.actors.get(id);
    if (!a) return 0;
    const pick = new Set(os);
    let n = 0;
    a.keys = a.keys.map((k) => {
      if (k.o === undefined || !pick.has(k.o)) return k;
      const v = { ...k.v };
      const to = (x: number, dx: number) => (opt.abs ? dx : x + dx);
      for (const c of AXES) if (d[c] !== undefined && v[c] !== undefined) v[c] = to(v[c]!, d[c]!);
      if (opt.floor && AXES.some((c) => d[c] !== undefined && v[c] !== undefined)) { const here = this.posAt(a, k.t) ?? [0, 0, 0]; v.y = opt.floor([v.x ?? here[0], v.y ?? here[1], v.z ?? here[2]]); }
      if (d.yaw !== undefined && v.yaw !== undefined) v.yaw = to(v.yaw, d.yaw);
      if (d.pitch !== undefined && v.pitch !== undefined) v.pitch = a.kind ? to(v.pitch, d.pitch) : Math.max(-89, Math.min(89, to(v.pitch, d.pitch) * (180 / Math.PI))) * (Math.PI / 180);
      if (d.hp !== undefined && v.hp !== undefined) v.hp = Math.max(0, Math.min(100, Math.round(to(v.hp, d.hp))));
      if (d.roll !== undefined && v.roll !== undefined) v.roll = to(v.roll, d.roll);
      if (d.scale !== undefined && v.scale !== undefined) v.scale = Math.max(0.01, to(v.scale, d.scale));
      if (JSON.stringify(v) === JSON.stringify(k.v)) return k;
      n++;
      const base = k.rec ? strip(k) : k;
      const out = { ...base.v };
      for (const c of DELTA) if (v[c] !== undefined) Object.assign(out, { [c]: v[c] });
      return { ...base, v: out };
    });
    this.touch(id);
    return n;
  }

  /** [RECRIADO] Blender's proportional editing on time: a recorded run bends around t instead of jumping for a tick */
  proportional(id: string, t: number, radius: number, d: Vec3, turn: number, pitch = 0): number {
    const a = this.actors.get(id);
    if (!a) return 0;
    let n = 0;
    a.keys = a.keys.map((k) => {
      const dt = Math.abs(k.t - t);
      if (dt >= radius || (AXES.every((c) => k.v[c] === undefined) && k.v.yaw === undefined && k.v.pitch === undefined)) return k;
      const w = 0.5 * (1 + Math.cos((Math.PI * dt) / radius)), v = { ...k.v };
      n++;
      AXES.forEach((c, j) => { if (v[c] !== undefined) v[c] = v[c]! + d[j] * w; });
      if (v.yaw !== undefined) v.yaw += turn * w;
      if (v.pitch !== undefined) v.pitch = Math.max(-1.55, Math.min(1.55, v.pitch + pitch * w));
      return { ...k, v };
    });
    this.touch(id);
    return n;
  }

  removeKeys(id: string, idx: readonly number[]): void {
    const a = this.actors.get(id);
    if (!a) return;
    const drop = new Set(idx);
    a.keys = a.keys.filter((_, i) => !drop.has(i));
    this.touch(id);
  }

  /** [RECRIADO] the keys `os` (order numbers) moved by dt (or to `dt(t)`) on `chans` alone; returns the keys they landed in */
  moveChans(id: string, os: readonly number[], chans: readonly Chan[], dt: number | ((t: number) => number)): number[] {
    return this.moveGroups(id, [{ os, chans }], dt)[0];
  }

  /** moveChans for several groups (a key in one group only) at once: every group's channels come off before any lands, so none lands on another's before it moves */
  moveGroups(id: string, groups: readonly { os: readonly number[]; chans: readonly Chan[] }[], dt: number | ((t: number) => number)): number[][] {
    const a = this.actors.get(id);
    if (!a) return groups.map(() => []);
    const own = new Map<number, number>(); // order number -> its group
    groups.forEach((g, i) => { for (const o of g.os) own.set(o, i); });
    const to = typeof dt === "number" ? (t: number) => t + dt : dt;
    const moved = groups.map(({ chans }, i) => a.keys.filter((k) => k.o !== undefined && own.get(k.o) === i)
      .map((k) => ({ t: Math.max(0, r3(to(k.t))), ips: ipsOf(k, chans), v: Object.fromEntries(chans.flatMap((c) => (k.v[c] !== undefined ? [[c, k.v[c]]] : []))) as KeyVals })));
    a.keys = a.keys.flatMap((k) => {
      const i = k.o === undefined ? undefined : own.get(k.o);
      return i === undefined ? [k] : without(k.rec ? strip(k) : k, groups[i].chans);
    });
    this.touch(id);
    for (const ms of moved) for (const m of ms) this.setKey(id, m.t, m.v, undefined, m.ips);
    return moved.map((ms) => ms.flatMap((m) => a.keys[this.keyAt(a, m.t)]?.o ?? []));
  }

  /** the keys' blend, on `chans` (a key row's) of each that it sets; all its blended channels by default */
  setInterp(id: string, idx: readonly number[], ip: Interp, chans: readonly Chan[] = BLEND): void {
    const a = this.actors.get(id);
    if (!a) return;
    for (const i of idx) {
      const k = a.keys[i];
      if (!k) continue;
      const ips = { ...k.ips };
      for (const c of chans) if (k.v[c] !== undefined) ips[c] = ip;
      a.keys[i] = { ...k, ips };
    }
    this.touch(id);
  }

  /** [RECRIADO] Blender's Decimate, each key row on its own (within posTol m, angTol rad); `only(o, c)`: whether channel c of the key
   * with order o may change (a key with none it may is held as it is); returns how many keys went */
  simplify(id: string, from: number, to: number, posTol = 0.1, angTol = Math.PI / 180, only?: (o: number, c: Chan) => boolean): number {
    const a = this.actors.get(id);
    if (!a) return 0;
    const K = a.keys, lo = K.findIndex((k) => k.t >= from - EPS), hiEnd = K.findIndex((k) => k.t > to + EPS), hi = (hiEnd < 0 ? K.length : hiEnd) - 1;
    if (lo < 0 || hi - lo < 2) return 0;
    const jump = new Set<number>(), cuts: number[] = [];
    for (let i = lo + 1; i <= hi; i++) {
      const p = K[i - 1].v, k = K[i].v;
      if ((p.alive !== undefined && k.alive !== undefined && p.alive !== k.alive) || K[i].t - K[i - 1].t > GAP) { jump.add(i - 1); cuts.push(i - 1, i); }
    }
    // Ramer-Douglas-Peucker on the keys that set a row's channels, between its ends and the jumps; off(i, j, m): 1 is as far off as allowed
    const thin = (c0: Chan, has: (v: KeyVals) => boolean, off: (A: KeyVals, B: KeyVals, M: KeyVals, s: number) => number) => {
      const idx: number[] = [];
      for (let i = lo; i <= hi; i++) if (has(K[i].v)) idx.push(i);
      const keep = new Set<number>();
      if (!idx.length) return keep;
      const at = new Set(cuts);
      const marks = idx.flatMap((i, n) => (n === 0 || n === idx.length - 1 || at.has(i) || (only && !only(K[i].o!, c0)) ? [n] : []));
      const rdp = (x: number, y: number) => {
        let worst = -1, w = 1;
        const A = K[idx[x]], B = K[idx[y]];
        for (let m = x + 1; m < y; m++) { const e = off(A.v, B.v, K[idx[m]].v, (K[idx[m]].t - A.t) / (B.t - A.t || 1)); if (e > w) { w = e; worst = m; } }
        if (worst < 0) return;
        keep.add(idx[worst]); rdp(x, worst); rdp(worst, y);
      };
      for (const n of marks) keep.add(idx[n]);
      for (let n = 0; n + 1 < marks.length; n++) rdp(marks[n], marks[n + 1]);
      return keep;
    };
    const keepPos = thin("x", (v) => !!posOf(v), (A, B, M, s) => { const a = posOf(A)!, b = posOf(B)!, m = posOf(M)!; return Math.hypot(...[0, 1, 2].map((c) => a[c] + (b[c] - a[c]) * s - m[c])) / posTol; });
    const keepRot = thin("yaw", (v) => v.yaw !== undefined || v.pitch !== undefined || v.roll !== undefined, (A, B, M, s) => {
      const ya = A.yaw ?? 0, yb = unwrapNear(B.yaw ?? ya, ya), ym = unwrapNear(M.yaw ?? ya, ya), pa = A.pitch ?? 0, ra = A.roll ?? 0;
      return Math.max(Math.abs(ya + (yb - ya) * s - ym), Math.abs(pa + ((B.pitch ?? pa) - pa) * s - (M.pitch ?? pa)), Math.abs(ra + ((B.roll ?? ra) - ra) * s - (M.roll ?? ra))) / angTol;
    });
    // a held channel holds until it is set again: its key only where its value changes from what held before
    const held = CHANNELS.filter((c) => !NUM.includes(c)), last = new Map<Chan, string>();
    for (let i = lo - 1; i >= 0 && last.size < held.length; i--) for (const c of held) if (!last.has(c) && K[i].v[c] !== undefined) last.set(c, JSON.stringify(K[i].v[c]));
    const before = hi - lo + 1;
    a.keys = K.flatMap((k, i) => {
      if (i < lo || i > hi) return [k];
      const may = (c: Chan) => !only || only(k.o!, c);
      if (only && !CHANNELS.some((c) => k.v[c] !== undefined && may(c))) { for (const c of held) if (k.v[c] !== undefined) last.set(c, JSON.stringify(k.v[c])); return [k]; }
      const v: Record<string, unknown> = {}, pos = keepPos.has(i) || !may("x"), rot = keepRot.has(i) || !may("yaw");
      // an axis keyed on its own is the user's shape, not a tick's: it stays
      if (pos || !posOf(k.v)) for (const c of AXES) if (k.v[c] !== undefined) v[c] = k.v[c];
      if (pos && k.v.vel) v.vel = k.v.vel;
      if (rot) { if (k.v.yaw !== undefined) v.yaw = k.v.yaw; if (k.v.pitch !== undefined) v.pitch = k.v.pitch; if (k.v.roll !== undefined) v.roll = k.v.roll; }
      for (const c of OBJ_NUM) if (k.v[c] !== undefined) (v as Record<string, unknown>)[c] = k.v[c]; // an object's look is never thinned
      for (const c of held) {
        if (k.v[c] === undefined) continue;
        const j = JSON.stringify(k.v[c]);
        if (last.get(c) !== j || !may(c)) { v[c] = k.v[c]; last.set(c, j); }
      }
      if (!Object.keys(v).length) return [];
      // each row blends as its tolerance measured it: the path and aim straight, health held (kept only where it changes)
      const { rec: _r, ip: _i, ...rest } = k, ips: Key["ips"] = {};
      for (const c of BLEND) if (v[c] !== undefined) ips[c] = !may(c) || OBJ_NUM.includes(c) ? ipOf(k, c) : jump.has(i) || c === "hp" ? "constant" : "linear";
      if (!k.rec && !k.ip && JSON.stringify([v, ips]) === JSON.stringify([k.v, k.ips])) return [k]; // thinned already
      return [{ ...rest, v: v as KeyVals, ips }];
    });
    this.touch(id);
    return before - (a.keys.length - (K.length - before));
  }

  /** [RECRIADO] a y key where the path from t0 to t1 leaves the floor (`floor`: the ground under a place) by over tol m, at the worst
   * place first and again each side, so a straight leg over a bump, slope or stairs walks on them; returns how many keys it made */
  floorSpan(id: string, t0: number, t1: number, floor: (p: Vec3) => number, tol = 0.04): number {
    const a = this.actors.get(id);
    if (!a) return 0;
    let worst = 0, at = -1, y = 0;
    for (let n = 1; t0 + n * SAMPLE < t1 - SAMPLE / 2; n++) {
      const t = r3(t0 + n * SAMPLE), p = this.posAt(a, t);
      if (!p) return 0;
      const fy = floor(p), e = Math.abs(fy - p[1]);
      if (e > worst) { worst = e; at = t; y = fy; }
    }
    if (worst <= tol || at <= t0 || at >= t1) return 0;
    this.setKey(id, at, { y }, "linear");
    return 1 + this.floorSpan(id, t0, at, floor, tol) + this.floorSpan(id, at, t1, floor, tol);
  }

  /** held channels set over [from, to], what followed put back after it; returns how many keys took it */
  setRange(id: string, from: number, to: number, given: KeyIn): number {
    const a = this.actors.get(id), vals = splitPos(given);
    if (!a) return 0;
    const chans = Object.keys(vals) as Chan[], after = to + 0.001, back: KeyVals = {};
    for (const c of chans) { const v = this.channelAt(a, c, after) ?? HELD_AT_REST[c]; if (v !== undefined) (back as Record<string, unknown>)[c] = v; }
    // a channel no key set before the range would hold its value backwards from the range too: its default goes on the first key
    const first = a.keys[0], lead: KeyVals = {};
    for (const c of chans) { const L = this.index(a).get(c), d = HELD_AT_REST[c]; if (first && first.t < from - EPS && d !== undefined && (!L?.length || a.keys[L[0]].t > from - EPS)) (lead as Record<string, unknown>)[c] = d; }
    let n = 0;
    a.keys = a.keys.map((k) => (k.t >= from - EPS && k.t <= to + EPS ? (n++, { ...k, v: { ...k.v, ...vals } }) : k));
    this.touch(id);
    if (Object.keys(lead).length) this.setKey(id, first.t, lead);
    this.setKey(id, from, vals);
    const next = a.keys.find((k) => k.t > to + EPS);
    if (Object.keys(back).length && (next ? !chans.every((c) => next.v[c] !== undefined) : a.made)) this.setKey(id, r3(after), back);
    return Math.max(n, 1);
  }

  /** a recorded tick that loses a channel becomes a key of the user's: it is no full state any more */
  unsetRange(id: string, from: number, to: number, chans: readonly Chan[], ok: (v: unknown) => boolean = () => true): void {
    const a = this.actors.get(id);
    if (!a) return;
    a.keys = a.keys.flatMap((k) => {
      const cs = chans.filter((c) => k.v[c] !== undefined && ok(k.v[c]));
      if (k.t < from - EPS || k.t > to + EPS || !cs.length) return [k];
      const { rec, ...rest } = k;
      return without(rec ? { ...rest, ip: "linear" } : k, cs);
    });
    this.touch(id);
  }

  // ---- retiming (Blender's dope sheet and NLA strips) ----
  /** [RECRIADO] the stretches over which channel c keeps one value: the blocks an action row shows */
  runs(a: SceneActor, c: Chan, end: number): { a: number; b: number; v: unknown }[] {
    const K = a.keys, out: { a: number; b: number; v: unknown; s: string }[] = [];
    for (const i of this.index(a).get(c) ?? []) {
      const s = JSON.stringify(K[i].v[c]), cur = out[out.length - 1];
      if (cur?.s === s) continue;
      if (cur) cur.b = K[i].t;
      out.push({ a: K[i].t, b: Math.max(end, K[i].t), v: K[i].v[c], s });
    }
    return out.map(({ a, b, v }) => ({ a, b, v }));
  }

  /** [RECRIADO] runs of a value worked out from several channels, at every key that sets any of them */
  runsOf(a: SceneActor, chans: readonly Chan[], val: (get: (c: Chan) => unknown) => unknown, end: number): { a: number; b: number; v: unknown }[] {
    const K = a.keys, out: { a: number; b: number; v: unknown; s: string }[] = [];
    const idx = [...new Set(chans.flatMap((c) => this.index(a).get(c) ?? []))].sort((x, y) => x - y);
    for (const i of idx) {
      const t = K[i].t, v = val((c) => this.channelAt(a, c, t)), s = JSON.stringify(v), cur = out[out.length - 1];
      if (cur?.s === s) continue;
      if (cur) cur.b = t;
      out.push({ a: t, b: Math.max(end, t), v, s });
    }
    return out.map(({ a, b, v }) => ({ a, b, v }));
  }

  /** [RECRIADO] when the recording has the player scoped, read as replicatedZoom does, once on load */
  scopeRuns(a: SceneActor, end: number): { a: number; b: number; v: unknown }[] {
    let aim = false, gun: unknown;
    return this.runsOf(a, ["torsoAction", "firing", "zoomType", "weaponId", "weapon"], (get) => {
      const k = get("weaponId") || get("weapon");
      if (k !== gun) { aim = false; gun = k; }
      const z = zoomOf({ torsoAction: get("torsoAction") as PlayerState["torsoAction"], firing: get("firing") as boolean, zoomType: get("zoomType") as number });
      if (z !== undefined) aim = z;
      return aim;
    }, end);
  }

  /** [RECRIADO] vals held over [from, to), what they were before put back at `to` (Infinity: to the end) */
  fill(id: string, from: number, to: number, vals: KeyVals): void {
    const a = this.actors.get(id);
    if (!a || to <= from) return;
    const chans = Object.keys(vals) as Chan[], D = HELD_AT_REST;
    const pick = (t: number) => Object.fromEntries(chans.map((c) => [c, this.channelAt(a, c, t) ?? D[c]])) as KeyVals;
    const same = (x: KeyVals, y: KeyVals) => chans.every((c) => JSON.stringify(x[c]) === JSON.stringify(y[c]));
    const tail = Number.isFinite(to) ? pick(to) : null;
    // a channel no key sets before from would hold the block's value backwards: its default goes on the first key
    const first = a.keys[0], lead: KeyVals = {};
    for (const c of chans) { const L = this.index(a).get(c); if (first && first.t < from - EPS && D[c] !== undefined && (!L?.length || a.keys[L[0]].t > from - EPS)) (lead as Record<string, unknown>)[c] = D[c]; }
    a.keys = a.keys.flatMap((k) => {
      if (k.t < from - EPS || k.t >= to - EPS || !chans.some((c) => k.v[c] !== undefined)) return [k];
      return k.rec ? [{ ...k, v: { ...k.v, ...structuredClone(vals) } }] : without(k, chans);
    });
    this.touch(id);
    if (Object.keys(lead).length) this.setKey(id, first.t, lead);
    if (!same(pick(from), vals)) this.setKey(id, from, structuredClone(vals));
    if (tail && !same(pick(to), tail)) this.setKey(id, to, tail);
  }

  /** [RECRIADO] a block moved or resized: its old stretch goes back to `rest`, and a move leaves no keys behind */
  moveRun(id: string, vals: KeyVals, rest: KeyVals, from: number, to: number, nFrom: number, nTo: number): void {
    const a = this.actors.get(id);
    if (!a) return;
    this.fill(id, from, to, rest);
    this.fill(id, Math.max(0, nFrom), nTo, vals);
    const chans = Object.keys(vals) as Chan[];
    a.keys = a.keys.flatMap((k, i) => {
      if (k.rec || ![from, to].some((t) => Math.abs(k.t - t) < EPS)) return [k];
      return without(k, chans.filter((c) => {
        const prev = a.keys.slice(0, i).reverse().find((q) => q.v[c] !== undefined); // the first key of a channel holds it backwards: kept
        return prev && JSON.stringify(prev.v[c]) === JSON.stringify(k.v[c]);
      }));
    });
    this.touch(id);
  }

  addActor(def: ActorDef, keys: (Omit<Key, "v"> & { v: KeyIn })[]): void {
    this.actors.set(def.id, { ...def, made: true, keys: keys.map((k) => ({ ...k, v: splitPos(k.v), o: this.nextO++ })) });
    this.touch(def.id);
  }

  /** the actor, its keys and the events it is in */
  removeActor(id: string): void {
    this.actors.delete(id);
    this.events = this.events.filter((e) => !involves(e.r, id));
    this.touch(id);
    this.compiled.delete(id);
  }

  setDef(id: string, d: Partial<ActorDef>): void {
    const a = this.actors.get(id);
    if (!a) return;
    Object.assign(a, d);
    this.touch(id);
  }

  addEvent(r: DemoRecord): void {
    if (r.k === "hit") this.anchorHit(r.e, r.t);
    this.events.push({ r, o: this.nextO++ });
    this.events.sort((p, q) => p.r.t - q.r.t || p.o - q.o);
    this.touchEvents();
  }

  /** a hit's point kept relative to where its victim stands and faces at t (once: a saved one keeps the recording's) */
  private anchorHit(e: HitEvent, t: number): void {
    const a = this.actors.get(e.victimId);
    if (!a || e.local) return;
    const s = this.stateAt(a, t), dx = e.point[0] - s.pos[0], dz = e.point[2] - s.pos[2], c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
    e.local = [dx * c - dz * sn, e.point[1] - s.pos[1], dx * sn + dz * c];
  }

  /** where a hit lands at t: on its victim as it stands and faces now (blood stays on a moved player) */
  hitPoint(e: HitEvent, t: number): Vec3 {
    const a = this.actors.get(e.victimId);
    if (!a || !e.local) return e.point;
    const s = this.stateAt(a, t), [x, y, z] = e.local, c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
    return [s.pos[0] + x * c + z * sn, s.pos[1] + y, s.pos[2] - x * sn + z * c];
  }

  removeEvent(r: DemoRecord): void {
    this.events = this.events.filter((e) => e.r !== r);
    this.touchEvents();
  }

  // ---- undo ----
  /** what an edit of these actors (and the events, the length) can change; restore() puts it back and returns what it replaced */
  snapshot(ids: readonly string[]): SceneSnap {
    return { len: this.len, events: [...this.events], raw: ids.filter((id) => this.pristine.has(id)), order: [...this.actors.keys()], actors: ids.map((id) => [id, ((a) => (a ? { ...a, keys: [...a.keys] } : null))(this.actors.get(id))] as const) };
  }
  restore(s: SceneSnap): SceneSnap {
    const now = this.snapshot(s.actors.map(([id]) => id));
    this.len = s.len;
    this.events = [...s.events];
    for (const [id, a] of s.actors) {
      if (a) this.actors.set(id, { ...a, keys: [...a.keys] }); else this.actors.delete(id);
      this.touch(id);
    }
    for (const id of s.order) { const a = this.actors.get(id); if (a) { this.actors.delete(id); this.actors.set(id, a); } } // a player back from a delete keeps its place
    this.touchEvents();
    this.untouch(s);
    return now;
  }
  /** the actors that played their recording at s do again */
  untouch(s: SceneSnap): void { for (const id of s.raw) this.pristine.add(id); }
  /** nothing differs from s (edits replace the keys and events they change) */
  unchanged(s: SceneSnap): boolean {
    const same = <T>(p: readonly T[], q: readonly T[]) => p.length === q.length && p.every((x, i) => x === q[i]);
    return s.len === this.len && same(s.events, this.events) && s.actors.every(([id, a]) => {
      const b = this.actors.get(id);
      return a && b ? a.name === b.name && a.team === b.team && a.obj === b.obj && same(a.keys, b.keys) : !a && !b;
    });
  }

  // ---- saving ----
  /** the scene as a file holds it: recorded states, the user's keys and the events, in time order */
  toRecs(): DemoRecord[] {
    const all: Ev[] = [...this.events];
    for (const a of this.actors.values()) {
      for (const k of a.keys) {
        all.push({ r: k.rec ? { t: k.t, k: "state", s: stateOfKey(k.v), ...(k.ips ? { ips: k.ips } : {}) } : { t: k.t, k: "key", id: a.id, v: k.v, ...(k.ip ? { ip: k.ip } : {}), ...(k.ips ? { ips: k.ips } : {}) }, o: k.o ?? Infinity });
      }
    }
    all.sort((p, q) => p.r.t - q.r.t || p.o - q.o);
    return all.map((e) => e.r);
  }

  /** for the header: an edited actor may have no recorded tick left to load it from */
  defs(): ActorDef[] {
    return [...this.actors.values()].filter((a) => !this.pristine.has(a.id)).map(({ id, name, team, bot, made, kind, obj }) => ({ id, name, team, ...(bot ? { bot } : {}), ...(made ? {} : { rec: true as const }), ...(kind ? { kind, ...(obj ? { obj } : {}) } : {}) }));
  }

  /** anything a recording alone would not have: the file needs the scene format */
  authored(): boolean {
    return this.len > 0 || this.defs().length > 0;
  }
}

export type SceneSnap = { len: number; events: Ev[]; raw: string[]; order: string[]; actors: (readonly [string, SceneActor | null])[] };

/** a recorded tick made a key of the user's: the legs' channels go, so they follow the path it is edited into */
function strip(k: Key): Key {
  const { rec: _r, ...rest } = k, v = { ...k.v };
  for (const c of AUTO) delete v[c];
  return { ...rest, v, ip: "linear" };
}

/** k without `chans` and their blends: none once it is empty */
function without(k: Key, chans: readonly Chan[]): Key[] {
  const { ips = {}, ...rest } = k, v = { ...k.v }, left = { ...ips };
  for (const c of chans) { delete v[c]; delete left[c]; }
  return Object.keys(v).length ? [{ ...rest, v, ...(Object.keys(left).length ? { ips: left } : {}) }] : [];
}

/** a recorded death or gap jumps, as the recording did */
export function jumps(a: Key, b: Key | undefined): boolean {
  return !!a.rec && !!b?.rec && (a.v.alive !== b.v.alive || b.t - a.t > GAP);
}

function involves(r: DemoRecord, id: string): boolean {
  switch (r.k) {
    case "kill": return r.e.killerId === id || r.e.victimId === id;
    case "hit": return r.e.attackerId === id || r.e.victimId === id;
    case "throw": return r.e.actorId === id;
    case "leave": case "equip": case "key": return r.id === id;
    default: return false;
  }
}

/** the last of the channel's keys (indices L into K) at or before t, as an index into L; -1 = none */
function lastAtOrBefore(K: readonly Key[], L: readonly number[], t: number): number {
  let lo = 0, hi = L.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (K[L[m]].t <= t + EPS) lo = m + 1; else hi = m; }
  return lo - 1;
}

function firstAfterT(K: readonly Key[], t: number): number {
  let lo = 0, hi = K.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (K[m].t <= t) lo = m + 1; else hi = m; }
  return lo;
}

function unwrapNear(a: number, ref: number): number {
  while (a - ref > Math.PI) a -= Math.PI * 2;
  while (a - ref < -Math.PI) a += Math.PI * 2;
  return a;
}

/** 8-way move direction relative to facing, as game.ts moveDir8 (what a live player sends) */
export function moveDir8(vel: Vec3, yaw: number): number {
  if (Math.hypot(vel[0], vel[2]) < 1e-3) return 0;
  const rel = Math.atan2(-vel[0], -vel[2]) - yaw, norm = (((-rel) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return Math.round(norm / (Math.PI / 4)) % 8;
}

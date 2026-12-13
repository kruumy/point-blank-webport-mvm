import type { DeathKind } from "../game/charAnim";
import type { HitEvent, KillEvent, NetAdapter, PlayerState, ThrowEvent } from "../game/netAdapter";
import type { Demo, DemoRecord } from "./demo";
import { Scene } from "./scene.ts";
import { hash01 } from "../hash01.ts";
import { noteActorEquip, type HeadEquip } from "../game/actorEquip.ts";

type Cb<T> = (e: T) => void;
interface Death { id: string; t: number; end: number; key: string; pick: number; kind?: DeathKind; carriers: { deathPick?: number | string; deathKind?: DeathKind }[] }

/** [RECRIADO] Plays a demo into Game as if its actors were the other players of a net match: the guest code path
 * (RemoteActor, remote fire tracers / sounds, kill feed, grenades) draws them, the local player only watches. */
export class DemoNet implements NetAdapter {
  readonly mode = "net" as const;
  readonly localId = "mvm-viewer";
  private readonly state: Cb<PlayerState>[] = [];
  private readonly hit: Cb<HitEvent>[] = [];
  private readonly kill: Cb<KillEvent>[] = [];
  private readonly leave: Cb<string>[] = [];
  private readonly thrown: Cb<ThrowEvent>[] = [];
  private readonly prop: Cb<number>[] = [];
  /** next record to play */
  private cursor = 0;
  /** every actor's states in time order: the pose between two ticks (poses) */
  private readonly tracks = new Map<string, { t: number[]; s: PlayerState[] }>();
  /** every death in the demo: its first and last dead state and the records that carry its pick */
  private readonly deaths: Death[] = [];
  /** kills ahead of their victim's death, or apart from any with the victim alive after: killing there, the alive states after would stand
   * the body up to die again at its dead block (a moved kill or death); the states own the body, these are kill-feed lines */
  private feedOnly = new WeakSet<KillEvent>();

  readonly demo: Demo;
  /** [RECRIADO] what the demo is made of (keys, actors, events); the theater edits it, rebuild() plays the change */
  readonly scene: Scene;
  /** the records played: the scene compiled (a recording no one edited: its own records) */
  recs: DemoRecord[] = [];

  // a plain field, not a parameter property: node's type stripping (src/net/test) cannot run those
  constructor(demo: Demo) {
    this.demo = demo;
    this.scene = new Scene(demo.recs, demo.actors, demo.len);
    this.rebuild();
  }

  /** [RECRIADO] the scene compiled again and every index rebuilt from it; the callbacks stay (the caller seeks after) */
  rebuild(): void {
    const demo = this.demo;
    this.recs = this.scene.compile();
    demo.len = this.scene.len || undefined;
    demo.dur = this.scene.dur(this.recs);
    this.cursor = 0;
    this.tracks.clear(); this.deaths.length = 0; this.feedOnly = new WeakSet(); this.leaves.clear(); this.leaveAt.clear(); this.equipAt.clear(); this.stateAt.clear();
    this.recT.length = 0; this.throws.length = 0; this.props.length = 0; this.segments.clear(); this.heldCache.clear(); this.rosterList = null;
    const dead = new Map<string, Death>(); // actor -> the death in progress
    const push = <T>(m: Map<string, T[]>, id: string, v: T) => { const l = m.get(id); if (l) l.push(v); else m.set(id, [v]); };
    this.recs.forEach((r, i) => {
      this.recT.push(r.t);
      if (r.k === "leave") { push(this.leaves, r.id, r.t); push(this.leaveAt, r.id, i); }
      else if (r.k === "equip") { push(this.equipAt, r.id, i); }
      else if (r.k === "throw") this.throws.push(r);
      else if (r.k === "prop") this.props.push(r);
      if (r.k !== "state") return;
      let tr = this.tracks.get(r.s.id);
      if (!tr) this.tracks.set(r.s.id, tr = { t: [], s: [] });
      tr.t.push(r.t);
      tr.s.push(r.s);
      push(this.stateAt, r.s.id, i);
      // one pick per death, from where it starts: a replay or a seek into it shows the same clip
      if (r.s.alive) dead.delete(r.s.id);
      else {
        let d = dead.get(r.s.id);
        if (!d) {
          d = { id: r.s.id, t: r.t, end: r.t, key: `${r.s.id}@${r.t}`, pick: hash01(`${r.s.id}@${r.t}`), carriers: [] };
          dead.set(r.s.id, d);
          this.deaths.push(d);
        }
        d.end = r.t;
        d.carriers.push(r.s);
      }
    });
    // the kill is recorded a tick before the victim's first dead state and kills it first on playback: it carries the same pick
    const lastHit = new Map<string, { t: number; explosion: boolean }>();
    for (const r of this.recs) {
      if (r.k === "hit") lastHit.set(r.e.victimId, { t: r.t, explosion: !!r.e.explosion });
      if (r.k !== "kill") continue;
      const d = this.deaths.find((x) => x.id === r.e.victimId && x.t >= r.t - 0.25 && x.t <= r.t + 1); // a victim with no dead state after it: no pick
      // its clip variant, as charModel.die takes it live: a headshot or a fall ("Queda", game.ts) H, a blast that hit it in the
      // last 1.5 s B, else A; a seek past the hits still knows it
      const h = lastHit.get(r.e.victimId);
      if (d) d.kind = r.e.headshot || r.e.weapon === "Queda" ? "H" : h && r.t - h.t < 1.5 && h.explosion ? "B" : "A";
      if (d) d.carriers.push(r.e);
      // no death of its own: it kills only where no state comes after it (a demo cut on the kill, a victim who left)
      const tr = this.tracks.get(r.e.victimId), next = tr?.s[firstAfter(tr.t, r.t)];
      if (d ? d.t - r.t > 0.1 : next?.alive) this.feedOnly.add(r.e);
    }
    this.applyDeaths();
  }

  /** the recorded pick, or the clip a theater edit chose */
  private applyDeaths(): void {
    for (const d of this.deaths) {
      const pick = this.demo.deaths?.[d.key] ?? d.pick;
      for (const c of d.carriers) (c.deathPick = pick), (c.deathKind = d.kind);
    }
  }

  /** [RECRIADO] demo editor: the death `id` is in at `t` (its key and the clip an edit chose), or null while it lives */
  deathAt(id: string, t: number): { key: string; clip: string | number | null } | null {
    const d = this.deaths.find((x) => x.id === id && x.t - 0.25 <= t && t <= x.end + 0.5);
    return d ? { key: d.key, clip: this.demo.deaths?.[d.key] ?? null } : null;
  }

  /** [RECRIADO] demo editor: `id`'s deaths and the clip each plays (an edit's, or the recorded pick) */
  deathsOf(id: string): { t: number; key: string; pick: string | number }[] {
    return this.deaths.filter((d) => d.id === id).map((d) => ({ t: d.t, key: d.key, pick: this.demo.deaths?.[d.key] ?? d.pick }));
  }

  /** [RECRIADO] demo editor: plays `clip` for that death from now on; null = back to the recorded pick */
  setDeathClip(key: string, clip: string | number | null): void {
    const edits = (this.demo.deaths ??= {});
    if (clip !== null && clip !== "") edits[key] = clip;
    else delete edits[key];
    if (!Object.keys(edits).length) delete this.demo.deaths;
    this.applyDeaths();
  }

  /** a state with the character and name edits chose; a copy, so the record keeps what was recorded (saveDemo writes the records) */
  private withChara(s: PlayerState): PlayerState {
    // no recorded character = the team default; an actor that had an edit needs it said (0) or its model would never change back
    const c = this.demo.charas?.[s.id] ?? (s.chara === undefined && this.charaTouched.has(s.id) ? 0 : undefined);
    const name = this.demo.names?.[s.id];
    return c === undefined && name === undefined ? s : { ...s, ...(c === undefined ? {} : { chara: c }), ...(name === undefined ? {} : { name }) };
  }

  /** [RECRIADO] demo editor: keys by item id, or by name where only that was recorded (bots) */
  weaponsOf(id: string): { key: string; name: string }[] {
    let out = this.heldCache.get(id);
    if (!out) {
      const seen = new Map<string, { name: string; n: number }>();
      for (const s of this.tracks.get(id)?.s ?? []) {
        const key = String(s.weaponId || s.weapon), h = seen.get(key);
        if (h) h.n++;
        else if (key) seen.set(key, { name: s.weapon, n: 1 });
      }
      // a gun in a tick or two (a respawn's first state) was never really held
      this.heldCache.set(id, out = [...seen].filter(([, h]) => h.n >= 3).map(([key, h]) => ({ key, name: h.name })));
    }
    return out;
  }
  private readonly heldCache = new Map<string, { key: string; name: string }[]>();

  /** [RECRIADO] demo editor: the name the actor shows (an edit's, else the recorded one) and the recorded one */
  nameOf(id: string): { name: string; recorded: string } {
    const recorded = this.rosterOf(id)?.name ?? id;
    return { name: this.demo.names?.[id] ?? recorded, recorded };
  }

  /** [RECRIADO] demo editor: that actor shows `name` for the whole demo; null / "" = back to the recorded one */
  setName(id: string, name: string | null): void {
    const edits = (this.demo.names ??= {});
    if (name) edits[id] = name;
    else delete edits[id];
    if (!Object.keys(edits).length) delete this.demo.names;
  }
  private readonly charaTouched = new Set<string>();

  /** [RECRIADO] demo editor: the character the actor shows (an edit's, else the recorded one) and whether it is an edit */
  charaOf(id: string): { chara: number | undefined; edited: boolean } {
    const c = this.demo.charas?.[id];
    if (c !== undefined) return { chara: c, edited: true };
    const tr = this.tracks.get(id);
    return { chara: tr?.s[tr.s.length - 1].chara, edited: false };
  }

  /** [RECRIADO] demo editor: that actor shows `chara` for the whole demo; null = back to the recorded one */
  setChara(id: string, chara: number | null): void {
    const edits = (this.demo.charas ??= {});
    this.charaTouched.add(id);
    if (chara) edits[id] = chara;
    else delete edits[id];
    if (!Object.keys(edits).length) delete this.demo.charas;
  }

  /** the head items each actor's last played equip record gave it (before the hat edits) */
  private readonly recEquip = new Map<string, HeadEquip>();
  private noteEquip(id: string, eq: HeadEquip): void {
    this.recEquip.set(id, eq);
    const hat = this.demo.hats?.[id];
    noteActorEquip(id, hat ? { ...eq, ...hat } : eq);
  }

  /** [RECRIADO] demo editor: the hat edit of that actor (undefined = the recorded head items) */
  hatOf(id: string): { head: number; beret: number } | undefined {
    return this.demo.hats?.[id];
  }

  /** [RECRIADO] demo editor: that actor wears `hat` for the whole demo; null = back to the recorded head items */
  setHat(id: string, hat: { head: number; beret: number } | null): void {
    const edits = (this.demo.hats ??= {});
    if (hat) edits[id] = hat;
    else delete edits[id];
    if (!Object.keys(edits).length) delete this.demo.hats;
    this.noteEquip(id, this.recEquip.get(id) ?? {});
  }

  /** each actor's pose at `t`, interpolated between the recorded ticks around it (not across a respawn or a gap) */
  poses(t: number): { id: string; pos: [number, number, number]; yaw: number; pitch: number }[] {
    const out = [];
    for (const [id, tr] of this.tracks) {
      let lo = 0, hi = tr.t.length - 1;
      if (tr.t[0] > t) continue;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (tr.t[m] <= t) lo = m; else hi = m - 1; }
      const a = tr.s[lo], b = tr.s[lo + 1];
      if (!b || b.alive !== a.alive || tr.t[lo + 1] - tr.t[lo] > 0.5) { out.push({ id, pos: a.pos, yaw: a.yaw, pitch: a.pitch }); continue; }
      const k = (t - tr.t[lo]) / (tr.t[lo + 1] - tr.t[lo] || 1);
      let dy = b.yaw - a.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      out.push({
        id,
        pos: [a.pos[0] + (b.pos[0] - a.pos[0]) * k, a.pos[1] + (b.pos[1] - a.pos[1]) * k, a.pos[2] + (b.pos[2] - a.pos[2]) * k] as [number, number, number],
        yaw: a.yaw + dy * k,
        pitch: a.pitch + (b.pitch - a.pitch) * k,
      });
    }
    return out;
  }

  /** plays every record up to demo time `t` */
  advance(t: number): void {
    const recs = this.recs;
    while (this.cursor < recs.length && recs[this.cursor].t <= t) {
      const r = recs[this.cursor++];
      switch (r.k) {
        case "state": { const s = this.withChara(r.s); for (const f of this.state) f(s); break; }
        case "hit": { const e = { ...r.e, point: this.scene.hitPoint(r.e, r.t) }; for (const f of this.hit) f(e); break; }
        case "kill": { const e = this.feedOnly.has(r.e) ? { ...r.e, feedOnly: true } : r.e; for (const f of this.kill) f(e); break; }
        case "throw": for (const f of this.thrown) f(r.e); break;
        case "prop": for (const f of this.prop) f(r.i); break;
        case "leave": for (const f of this.leave) f(r.id); break;
        case "equip": this.noteEquip(r.id, r.eq); break;
      }
    }
  }

  /** [RECRIADO] theater seek: that actor's states since it last joined before `t` (a rejoin is a new body, its stride from 0) */
  trackOf(id: string, t: number): { t: number[]; s: PlayerState[] } | undefined {
    const tr = this.tracks.get(id);
    if (!tr) return undefined;
    const lv = this.leaves.get(id) ?? [], k = firstAfter(lv, t);
    // one view per join: every remote asks on each seek and replay step
    let views = this.segments.get(id);
    if (!views) this.segments.set(id, views = []);
    if (!(k in views)) {
      const from = k ? firstAfter(tr.t, lv[k - 1]) : 0;
      views[k] = from >= tr.t.length ? undefined : from === 0 ? tr : { t: tr.t.slice(from), s: tr.s.slice(from) };
    }
    return views[k];
  }
  /** leave times / record indices of leaves, equips and states, by actor id (all in record order) */
  private readonly leaves = new Map<string, number[]>();
  private readonly leaveAt = new Map<string, number[]>();
  private readonly equipAt = new Map<string, number[]>();
  private readonly stateAt = new Map<string, number[]>();
  private readonly recT: number[] = [];
  private readonly throws: { t: number; e: ThrowEvent }[] = [];
  private readonly props: { t: number; i: number }[] = [];

  /** [RECRIADO] theater seek: the props broken by `t`, in record order */
  brokenBy(t: number): number[] {
    const out: number[] = [];
    for (const p of this.props) { if (p.t > t) break; out.push(p.i); }
    return out;
  }

  /** [RECRIADO] theater seek: from the first throw that still shows at `t` (unexploded, or a cloud from the last `linger` s) */
  throwsLive(t: number, linger: number): { t: number; e: ThrowEvent }[] {
    let end = 0, from = t;
    // idx recycles every 16 throws: an older throw on the same key that never went off stays open
    const open = new Map<string, number[]>();
    for (; end < this.throws.length && this.throws[end].t <= t; end++) {
      const { e, t: at } = this.throws[end], key = `${e.actorId}:${e.idx}`;
      if (e.state === "throw") { const l = open.get(key); if (l) l.push(at); else open.set(key, [at]); }
      else if (e.state === "explode") {
        const thrown = open.get(key)?.pop();
        if (at >= t - linger) from = Math.min(from, thrown ?? at);
      }
    }
    for (const l of open.values()) for (const at of l) from = Math.min(from, at);
    let start = end;
    while (start > 0 && this.throws[start - 1].t >= from) start--;
    return this.throws.slice(start, end);
  }
  private readonly segments = new Map<string, ({ t: number[]; s: PlayerState[] } | undefined)[]>();

  /** seek() is handing out its states: a weapon that differs is no swap to draw */
  seeking = false;
  /** jumps to `t` without the events in between: plays each actor's last state (the caller snaps the bodies to it) */
  seek(t: number): PlayerState[] {
    const recs = this.recs, i = firstAfter(this.recT, t), noted = new Set<string>();
    this.cursor = i;
    // by record index, not time: a leave and a state on the same tick keep their recorded order
    const lastBefore = (list: number[] | undefined) => (list ? list[firstAfter(list, i - 1) - 1] ?? -1 : -1);
    for (const [id, at] of this.equipAt) {
      const j = lastBefore(at);
      if (j >= 0) { this.noteEquip(id, (recs[j] as { eq: HeadEquip }).eq); noted.add(id); }
    }
    // an actor with a hat edit and no equip record before `t` (older demos have none)
    for (const id of Object.keys(this.demo.hats ?? {})) if (!noted.has(id)) this.noteEquip(id, {});
    const states: PlayerState[] = [];
    for (const [id, at] of this.stateAt) {
      const j = lastBefore(at);
      if (j >= 0 && lastBefore(this.leaveAt.get(id)) < j) states.push(this.withChara((recs[j] as { s: PlayerState }).s));
    }
    this.seeking = true;
    try { for (const s of states) for (const f of this.state) f(s); } finally { this.seeking = false; }
    return states;
  }

  /** actors the demo knows (first state of each id), with their name edits; the theater asks every UI tick */
  roster(): { id: string; name: string; team: number }[] {
    const names = this.demo.names;
    return names ? this.recordedRoster().map((a) => (names[a.id] ? { ...a, name: names[a.id] } : a)) : this.recordedRoster();
  }
  private rosterOf(id: string) { return this.recordedRoster().find((a) => a.id === id); }
  /** every actor of the scene in the file's order (recorded ones as they first showed, then the made ones): an edit never reorders it */
  private recordedRoster(): { id: string; name: string; team: number }[] {
    return (this.rosterList ??= [...this.scene.actors.values()].map((a) => ({ id: a.id, name: a.name, team: a.team })));
  }

  /** [RECRIADO] the scene as the file will hold it: its records, made and edited actors and format (the caller puts them into the demo once the save went through) */
  snapshot(): Pick<Demo, "recs" | "actors" | "v"> {
    const made = this.scene.defs();
    return { recs: this.scene.toRecs(), actors: made.length ? made : undefined, v: this.scene.authored() ? 2 : this.demo.v };
  }
  private rosterList: { id: string; name: string; team: number }[] | null = null;

  sendState(): void {}
  sendHit(): void {}
  sendKill(): void {}
  onRemoteState(cb: Cb<PlayerState>) { return sub(this.state, cb); }
  onRemoteHit(cb: Cb<HitEvent>) { return sub(this.hit, cb); }
  onRemoteKill(cb: Cb<KillEvent>) { return sub(this.kill, cb); }
  onRemoteLeave(cb: Cb<string>) { return sub(this.leave, cb); }
  onRemoteThrow(cb: Cb<ThrowEvent>) { return sub(this.thrown, cb); }
  onRemotePropBreak(cb: Cb<number>) { return sub(this.prop, cb); }
  dispose(): void {}
}

function sub<T>(list: Cb<T>[], cb: Cb<T>): () => void {
  list.push(cb);
  return () => { const i = list.indexOf(cb); if (i >= 0) list.splice(i, 1); };
}

/** the first index whose value is > v (list ascending) */
function firstAfter(list: readonly number[], v: number): number {
  let lo = 0, hi = list.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (list[m] <= v) lo = m + 1; else hi = m; }
  return lo;
}


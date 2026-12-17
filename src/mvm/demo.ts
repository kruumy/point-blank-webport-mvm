import type { HeadEquip } from "../game/actorEquip";
import type { HitEvent, KillEvent, PlayerState, ThrowEvent } from "../game/netAdapter";
import type { ActorDef, Chan, Interp, KeyVals } from "./scene";

/** [RECRIADO] Point Blank has no demo format: a demo here is what a guest of the match receives (net/battle.ts), the
 * PlayerState of every actor and the reliable events, stamped with the match clock. One gzip'd JSON line per record
 * (first line = header), written while the match runs so the browser only holds the compressed bytes. */
export type DemoEvent =
  /** ips: the blends a theater edit gave the tick, by channel */
  | { k: "state"; s: PlayerState; ips?: Partial<Record<Chan, Interp>> }
  | { k: "kill"; e: KillEvent }
  | { k: "hit"; e: HitEvent }
  | { k: "throw"; e: ThrowEvent }
  | { k: "prop"; i: number }
  | { k: "leave"; id: string }
  /** the actor's head items from its 5138 (actorEquip.ts); absent in older demos = bare heads */
  | { k: "equip"; id: string; eq: HeadEquip }
  /** [RECRIADO] scene key (scene.ts): channels of an actor set in the theater, not recorded */
  | { k: "key"; id: string; v: KeyVals; ip?: Interp; ips?: Partial<Record<Chan, Interp>> };
/** t = seconds since the first record */
export type DemoRecord = DemoEvent & { t: number };

export interface DemoHeader {
  /** 2: a scene (keys, made actors or a set length; scene.ts); 1: a recording as it was made */
  v: 1 | 2; map: string; mode: string; date: string; pov: string;
  /** [RECRIADO] theater edits: death clip by "<actor id>@<time the death starts>" (demoNet.ts deathKey) */
  deaths?: Record<string, string | number>; // a number: the pick a moved death kept (the recorded one is by its time)
  /** [RECRIADO] theater edits: character itemId by actor id, over the recorded one */
  charas?: Record<string, number>;
  /** [RECRIADO] theater edits: head / beret item by actor id over the recorded ones (0 = no item: the character's default helmet) */
  hats?: Record<string, { head: number; beret: number }>;
  /** [RECRIADO] theater edits: display name by actor id, over the recorded one (kill feed, HUD, name tags) */
  names?: Record<string, string>;
  /** [RECRIADO] scene: actors added or edited in the theater (their keys are "key" records) */
  actors?: ActorDef[];
  /** [RECRIADO] scene: its set length (s); the demo runs to the later of it and its last record */
  len?: number;
  /** [RECRIADO] theater camera work saved with the demo (the campath never is: an older demo's `campath` is ignored) */
  stage?: { track?: string; markers?: Marker[] };
}
/** [RECRIADO] a named time on the timeline (Blender's markers) */
export interface Marker { t: number; name: string }
/** lost: lines a damaged file had that could not be read; cut: the file ended early (neither saved back) */
export interface Demo extends DemoHeader { name: string; dur: number; recs: DemoRecord[]; lost?: number; cut?: boolean }

export const DEMO_API = "/__mvm";

// mm / mrad precision: a demo of a full room stays a few MB
export const r3 = (v: number) => Math.round(v * 1000) / 1000;
const v3 = (v: [number, number, number]): [number, number, number] => [r3(v[0]), r3(v[1]), r3(v[2])];

export class DemoRecorder {
  private readonly cs = new CompressionStream("gzip");
  private readonly writer = this.cs.writable.getWriter();
  private readonly out = new Response(this.cs.readable).blob();
  /** the stream's first error: save() reports it instead of an unhandled rejection mid-match */
  private failed: unknown = null;
  private readonly enc = new TextEncoder();
  private buf = "";
  private t0 = -1;
  private last = 0;
  private count = 0;
  private closed = false;

  private readonly head: Omit<DemoHeader, "v" | "date">;

  // a plain field, not a parameter property: node's type stripping (src/mvm/test) cannot run those
  constructor(head: Omit<DemoHeader, "v" | "date">) {
    this.head = head;
    this.line({ v: 1, date: new Date().toISOString(), ...head });
  }

  add(time: number, ev: DemoEvent): void {
    if (this.closed) return;
    if (this.t0 < 0) this.t0 = time;
    this.last = r3(time - this.t0);
    const rec = ev.k === "state"
      ? { k: "state", s: { ...ev.s, pos: v3(ev.s.pos), vel: v3(ev.s.vel), yaw: r3(ev.s.yaw), pitch: r3(ev.s.pitch) } }
      : ev;
    this.line({ t: this.last, ...rec });
    this.count++;
  }

  private line(o: object): void {
    this.buf += JSON.stringify(o) + "\n";
    if (this.buf.length > 1 << 16) this.flush();
  }

  private flush(): void {
    if (!this.buf) return;
    this.writer.write(this.enc.encode(this.buf)).catch((e: unknown) => { this.failed ??= e; });
    this.buf = "";
  }

  /** closes the stream and stores it through the dev server (scripts/mvm-server.ts); a match too short to watch is dropped */
  async save(): Promise<string | null> {
    if (this.closed) return null;
    this.closed = true;
    this.flush();
    await this.writer.close();
    const blob = await this.out;
    if (this.failed) throw this.failed;
    if (this.last < 5 || this.count < 20) return null;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const name = `${stamp}_${this.head.map}.pbdemo`;
    const r = await fetch(`${DEMO_API}/demos/${encodeURIComponent(name)}`, { method: "PUT", body: blob }).catch(() => null);
    // the dev server refused or is gone: the match goes to the browser's downloads instead of being lost
    if (!r?.ok) { offerDownload(blob, name); throw new Error(`demo save ${r?.status ?? "failed"}: offered as a download`); }
    console.info(`[mvm] demo saved: ${name} (${this.count} records, ${this.last.toFixed(0)} s, ${(blob.size / 1e6).toFixed(1)} MB)`);
    return name;
  }
}

export interface DemoListing { name: string; size: number; mtime: number }

// read from the .pbdemo itself (scripts/mvm-server.ts demoInfo): demos carry no side files
export interface DemoInfo { map: string; mode: string; date: string; pov: string; dur: number; players: { id: string; name: string; team: number }[] }

export async function demoInfo(name: string): Promise<DemoInfo> {
  const r = await fetch(`${DEMO_API}/demos/${encodeURIComponent(name)}?info`);
  if (!r.ok) throw new Error(`demo info ${r.status}`);
  return r.json() as Promise<DemoInfo>;
}

export async function listDemos(): Promise<DemoListing[]> {
  const r = await fetch(`${DEMO_API}/demos`);
  if (!r.ok) throw new Error(`demo list ${r.status}`);
  return r.json() as Promise<DemoListing[]>;
}

/** null = done, else the server's reason */
export async function renameDemo(name: string, to: string): Promise<string | null> {
  const r = await fetch(`${DEMO_API}/demos/${encodeURIComponent(name)}?to=${encodeURIComponent(to)}`, { method: "POST" });
  return r.ok ? null : ((await r.json().catch(() => null))?.error ?? `HTTP ${r.status}`);
}

export async function deleteDemo(name: string): Promise<boolean> {
  return (await fetch(`${DEMO_API}/demos/${encodeURIComponent(name)}`, { method: "DELETE" })).ok;
}

/** writes the demo back over its file: the header with its edits, then the records */
export async function saveDemo(d: Demo): Promise<void> {
  const { name: _n, dur: _d, recs, lost: _l, cut: _c, ...head } = d;
  // deathPick and deathKind are derived on load (demoNet.ts), not recorded
  const line = (o: object) => JSON.stringify(o, (k, v) => (k === "deathPick" || k === "deathKind" ? undefined : v)) + "\n";
  const parts = [line(head)];
  for (const r of recs) parts.push(line(r));
  const gz = new Blob(parts).stream().pipeThrough(new CompressionStream("gzip"));
  const r = await fetch(`${DEMO_API}/demos/${encodeURIComponent(d.name)}`, { method: "PUT", body: await new Response(gz).blob() });
  if (!r.ok) throw new Error(`demo save ${r.status}`);
}

/**
 * The item id of every hit's and kill's weapon: a recorded one that is not a positive integer is dropped, and a demo recorded
 * before hits and kills carried it takes it from the attacker's last state or key when that names the same weapon. The name
 * alone is not enough: a mod renames weapons (pb324: "M1887 SL" -> "M1887_SL") and skins share names.
 */
export function fillWeaponIds(recs: DemoRecord[]): void {
  // an edited demo's actors are keys, each holding the channels it sets until the next one
  const held = new Map<string, KeyVals>();
  for (const r of recs) {
    if (r.k === "state") held.set(r.s.id, r.s);
    if (r.k === "key") held.set(r.id, { ...held.get(r.id), ...r.v });
    if (r.k !== "hit" && r.k !== "kill") continue;
    const e = r.e;
    if (e.weaponId !== undefined && !(Number.isInteger(e.weaponId) && e.weaponId > 0)) delete e.weaponId;
    const by = r.k === "hit" ? r.e.attackerId : r.e.killerId, s = by === null ? undefined : held.get(by);
    if (e.weaponId === undefined && s?.weaponId && s.weapon === e.weapon) e.weaponId = s.weaponId;
  }
}

export async function loadDemo(name: string): Promise<Demo> {
  const r = await fetch(`${DEMO_API}/demos/${encodeURIComponent(name)}`);
  if (!r.ok || !r.body) throw new Error(`demo load ${r.status}`);
  // a file cut short keeps what decoded before the cut; a torn or bad line is skipped and counted
  const reader = r.body.pipeThrough(new DecompressionStream("gzip")).pipeThrough(new TextDecoderStream()).getReader();
  let text = "", cut = false;
  try { for (let c = await reader.read(); !c.done; c = await reader.read()) text += c.value; } catch { cut = true; }
  const lines = text.split("\n").filter(Boolean);
  if (!lines.length) throw new Error("empty demo");
  const head = JSON.parse(lines[0]) as DemoHeader;
  if (head.v !== 1 && head.v !== 2) throw new Error(`demo version ${head.v}`);
  delete (head as { weapons?: unknown }).weapons; // an older theater's loadout swaps: weapons are the dope sheet's now, the next save drops them
  const recs: DemoRecord[] = [];
  let lost = 0;
  for (const l of lines.slice(1)) { try { recs.push(JSON.parse(l) as DemoRecord); } catch { lost++; } }
  // demos recorded before PlayerState.silencer became ext
  for (const r of recs) if (r.k === "state" && "silencer" in r.s) r.s.ext = (r.s as { silencer?: boolean }).silencer;
  // demos recorded before 2026-12-06 named a bot's weapon alone, and bots then only ever held the K-2 (103004)
  for (const r of recs) if (r.k === "state" && r.s.bot && r.s.weaponId === undefined && r.s.weapon === "K-2") r.s.weaponId = 103004;
  fillWeaponIds(recs);
  return { ...head, name, dur: Math.max(head.len ?? 0, recs.length ? recs[recs.length - 1].t : 0), recs, ...(lost ? { lost } : {}), ...(cut ? { cut } : {}) };
}

function offerDownload(blob: Blob, name: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

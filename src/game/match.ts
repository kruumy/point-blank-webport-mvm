import type { Actor, KillInfo, Team } from "./types";

export interface MatchConfig {
  /** 0 = no limit (the theater) */
  killLimit: number;
  timeLimit: number; // seconds
  countdown: number;
  respawnDelay: number;
  spawnProtect: number;
}

const DEFAULTS: MatchConfig = {
  killLimit: 60, // a room as the PB client creates it: 10 min / 60 kills
  timeLimit: 600,
  countdown: 3,
  respawnDelay: 5, // Character.pef 3.123 Character.RespawnTime
  spawnProtect: 4, // Character.pef 3.123 Character.InvincibleTime
};

export type MatchPhase = "countdown" | "live" | "ended";

export interface ScoreRow {
  id: string;
  name: string;
  team: Team;
  kills: number;
  deaths: number;
  headshots: number;
  /** damage dealt */
  damage: number;
  alive: boolean;
  local: boolean;
}

/** Team Deathmatch state: phases, score, per-actor stats. Pure logic, no three/rapier. */
export class Match {
  readonly cfg: MatchConfig;
  phase: MatchPhase = "countdown";
  phaseTime = 0; // seconds spent in current phase
  readonly score: [number, number] = [0, 0];
  /** null = draw */
  winner: Team | null = null;
  private stats = new Map<string, ScoreRow>();
  private actors = new Map<string, Actor>();
  private killCbs = new Set<(k: KillInfo) => void>();
  private phaseCbs = new Set<(p: MatchPhase) => void>();
  /** enemy kills of each actor this life: the victim's count feeds Chain Stopper */
  private life = new Map<string, number>();

  constructor(cfg: Partial<MatchConfig> = {}) {
    this.cfg = { ...DEFAULTS, ...cfg };
  }

  addActor(a: Actor): void {
    this.actors.set(a.id, a);
    if (!this.stats.has(a.id)) {
      this.stats.set(a.id, { id: a.id, name: a.name, team: a.team, kills: 0, deaths: 0, headshots: 0, damage: 0, alive: a.alive, local: a.kind === "player" });
    }
  }

  removeActor(id: string): void {
    this.actors.delete(id);
    this.stats.delete(id);
  }

  onKill(cb: (k: KillInfo) => void): () => void {
    this.killCbs.add(cb);
    return () => this.killCbs.delete(cb);
  }

  onPhase(cb: (p: MatchPhase) => void): () => void {
    this.phaseCbs.add(cb);
    return () => this.phaseCbs.delete(cb);
  }

  /** Movement + shooting allowed. */
  get live(): boolean {
    return this.phase === "live";
  }

  timeLeft(): number {
    if (this.phase === "countdown") return this.cfg.timeLimit;
    if (this.phase === "ended") return 0;
    return Math.max(0, this.cfg.timeLimit - this.phaseTime);
  }

  update(dt: number): void {
    this.phaseTime += dt;
    if (this.phase === "countdown" && this.phaseTime >= this.cfg.countdown) this.setPhase("live");
    else if (this.phase === "live" && this.phaseTime >= this.cfg.timeLimit) this.end();
  }

  /**
   * Every death counts for the victim; the killer's kill and the team score only when the killer is on the other team
   * (suicides, falls and team kills score nothing). The match ends when a team reaches the kill limit or on time out.
   */
  registerKill(info: KillInfo): void {
    this.count(info);
    this.killCbs.forEach((cb) => cb(info));
    if (this.phase === "live" && this.cfg.killLimit > 0 && Math.max(...this.score) >= this.cfg.killLimit) this.end();
  }

  private count(info: KillInfo): void {
    const v = this.stats.get(info.victim.id);
    if (v) v.deaths++;
    info.victimStreak = this.life.get(info.victim.id) ?? 0;
    this.life.set(info.victim.id, 0);
    if (!info.killer || info.killer.team === info.victim.team) return;
    const k = this.stats.get(info.killer.id);
    if (k) {
      k.kills++;
      if (info.headshot) k.headshots++;
    }
    this.life.set(info.killer.id, (this.life.get(info.killer.id) ?? 0) + 1);
    if (this.phase === "live") this.score[info.killer.team]++;
  }

  /** [RECRIADO] theater seek: the counts the kills before it leave (a seek skips their events); no callbacks */
  recount(kills: readonly KillInfo[]): void {
    this.score[0] = this.score[1] = 0;
    for (const s of this.stats.values()) s.kills = s.deaths = s.headshots = 0;
    this.life.clear();
    for (const k of kills) this.count(k);
  }

  addDamage(id: string, n: number): void {
    const s = this.stats.get(id);
    if (s && n > 0) s.damage += n;
  }

  rows(): ScoreRow[] {
    for (const [id, row] of this.stats) {
      const a = this.actors.get(id);
      if (a) {
        row.alive = a.alive;
        row.name = a.name;
        row.team = a.team;
      }
    }
    return [...this.stats.values()].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  }

  private end(): void {
    this.winner = this.score[0] === this.score[1] ? null : this.score[0] > this.score[1] ? 0 : 1;
    this.setPhase("ended");
  }

  private setPhase(p: MatchPhase): void {
    this.phase = p;
    this.phaseTime = 0;
    this.phaseCbs.forEach((cb) => cb(p));
  }
}

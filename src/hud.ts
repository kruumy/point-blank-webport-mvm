// Match HUD facade used by game.ts. Drawing is the Point Blank Cross battle HUD (src/game/pbHud: PbHud.ts with the Cross exe
// panels charaPanel.ts / crossScore.ts, crosshair, kill feed and radar).
import type * as THREE from "three";
import { CurrentMap } from "./config";
import type { ScoreRow } from "./game/match";
import { CROSSHAIR, CROSSHAIR_COLORS } from "./game/pbHud/layout";
import { KILL_MARKS, initStreak, onDeath, onKill as onKillMark, type KillMarkDef } from "./game/pbHud/killmarks";
import { PbHud, type Blip } from "./game/pbHud/PbHud";
import type { HudData } from "./game/pbHud/model";
import type { KillInfo, Team } from "./game/types";
import type { WeaponHudState } from "./game/weaponAdapter";
import { onCrosshair, onCrosshairType } from "./gameplay/settings";

export class Hud {
  private pb: PbHud;
  private frames = 0;
  private lastFpsTime = performance.now();
  fps = 0;
  /** Set by anything that covers the view (scope overlay, sights): the crosshair is not drawn. */
  hideCrosshair = false;

  private d: HudData = {
    hp: 100, helmet: false, weapon: { name: "", slot: 0, ammo: 0, reserve: 0, melee: false },
    grenades: null, myTeam: 0, score: [0, 0], killLimit: 0, timeLeft: 0, phase: "live", showBoard: false, dead: false, rows: [],
  };
  private xh = { spread: 0, visible: false, scoped: false };
  private mm: { feet: [number, number, number] | null; yaw: number; blips: Blip[] } = { feet: null, yaw: 0, blips: [] };
  private bannerText = "";
  /** own kill/streak state (double/triple/mass kill, chain killer, revenge): src/game/pbHud/killmarks.ts */
  private streak = initStreak();
  /** id of the actor who last killed us, cleared once avenged (CRevengeManager) */
  private lastKillerId: string | null = null;
  /** banner of the newest own kill, held briefly: a 2nd victim of the same shot replaces it (ONE event in the exe) */
  private pendingMark: { marks: KillMarkDef[]; left: number } | null = null;
  private unsub: (() => void)[];

  constructor() {
    const pb = this.pb = new PbHud(document.getElementById("app") ?? document.body);
    this.unsub = [
      onCrosshair((i) => (pb.crosshairColor = (i === null ? undefined : CROSSHAIR_COLORS[i]) ?? CROSSHAIR.color)),
      onCrosshairType((t) => (pb.crosshairType = t)),
    ];
  }

  dispose(): void {
    for (const off of this.unsub) off();
    this.pb.dispose();
  }

  setVisible(on: boolean): void {
    this.pb.setVisible(on);
  }

  tickFps(): void {
    this.frames++;
    const now = performance.now();
    if (now - this.lastFpsTime >= 500) {
      this.fps = Math.round((this.frames * 1000) / (now - this.lastFpsTime));
      this.frames = 0;
      this.lastFpsTime = now;
    }
  }

  debug(text: string): void {
    this.pb.debug(text);
  }

  /** Match phase + Tab key: the board is forced up at the end even without Tab held. */
  matchState(s: { phase: HudData["phase"]; tab: boolean; crouch: boolean }): void {
    this.d.phase = s.phase;
    this.d.showBoard = s.tab || s.phase === "ended";
    this.d.crouch = s.crouch;
  }

  /** Minimap enlarge (+1) / reduce (-1) keys: zoom 0.5..1.1 in 0.1 steps (exe 0x749994 / 0x709960). */
  zoomMinimap(dir: 1 | -1): void {
    this.pb.zoomMinimap(dir);
  }

  vitals(hp: number, helmet: boolean): void {
    Object.assign(this.d, { hp, helmet });
  }

  /** "<nick> Entrou no combate." / " Deixou o combate." in the kill list */
  notice(nick: string, suffix: string): void {
    this.pb.addNotice(nick, suffix);
  }

  weapon(s: WeaponHudState & { noAmmo?: boolean }): void {
    this.d.weapon = { name: s.name, slot: s.slot, ammo: s.ammo, reserve: s.reserve, melee: s.melee, id: s.id, dual: s.dual ? { left: !!s.dualLeft } : undefined, noAmmo: s.noAmmo };
    const g = s.slots?.find((x) => x.slot === 3);
    this.d.grenades = g ? g.ammo ?? 0 : null;
    this.xh.scoped = !!s.scoped;
  }

  /** Crosshair_Cross (exe 0xa3f860): gap = tan(spread) * H/2, independent of the FOV (see pbHud/layout.ts). */
  crosshair(spreadDeg: number, visible: boolean): void {
    this.xh.spread = spreadDeg;
    this.xh.visible = visible;
  }

  hitmarker(): void {
    this.pb.hit();
  }

  /** `rel` = attacker bearing relative to view (0 = in front, +π/2 = right). */
  damageFrom(rel: number): void {
    this.pb.damage(rel);
  }

  /** bearings (same convention as damageFrom) of the frag grenades about to hurt the local player */
  grenadeAlerts(list: { rel: number; dist: number; indicatorType?: string }[]): void {
    this.pb.grenadeAlerts(list);
  }

  /** `age` s: a row the theater puts back after a seek, as old as its kill */
  killfeed(k: KillInfo, localId: string, age = 0): void {
    const killer = k.killer && k.killer !== k.victim ? { name: k.killer.name, team: k.killer.team } : null;
    this.pb.addKill(killer, { name: k.victim.name, team: k.victim.team }, k.weapon, k.headshot, k.killer?.id === localId || k.victim.id === localId, age, k.weaponId);
    // CHud 0x741210: a kill with another player where the local player is killer (+1) or victim (-1); suicide is no record
    if (k.killer && k.killer.id !== k.victim.id) {
      if (k.killer.id === localId) this.pb.recordRevenge(k.victim, k.killer.name, 1);
      else if (k.victim.id === localId) this.pb.recordRevenge(k.killer, k.victim.name, -1);
    }
  }

  /**
   * Our own enemy kill: the kill-mark banner + announce voice (src/game/pbHud/killmarks.ts) and the kill star
   * (killStars.ts). `multi` = another victim of the same shot (the exe gets all victims in ONE event: one star with the
   * count, Piercing Shot; Mass Kill when `boom` = a blast or a shotgun), `victimStreak` = the victim's kills this life before it died (Chain Stopper when > 3).
   */
  registerOwnKill(k: { headshot: boolean; victimId: string; weapon: string; weaponId?: number | undefined; multi: boolean; boom?: boolean; victimStreak: number }, quiet = false): void {
    const isRevenge = k.victimId !== "" && k.victimId === this.lastKillerId;
    const cls = this.pb.weaponClassOf(k.weapon, k.weaponId);
    const r = onKillMark(this.streak, {
      headshot: k.headshot, melee: cls.itemClass === 3, multi: k.multi,
      mass: !!k.boom || cls.itemClass === 4 || cls.classType === 6, victimStreak: k.victimStreak, isRevenge,
    });
    // the exe gets every victim of a shot in ONE event and shows ONE banner (Piercing/Mass): hold this kill's banner a moment
    // so the 2nd victim (its kill arrives later, one by one) replaces it instead of both being announced
    // quiet: a kill the theater puts back after a seek, whose banner is long gone
    if (!quiet) {
      if (!(k.multi && this.pendingMark)) this.flushMark();
      this.pendingMark = { marks: r.marks, left: 0.35 };
    }
    if (!(k.multi && this.pb.bumpKillStar())) this.pb.addKillStar(r.star);
    if (isRevenge) this.lastKillerId = null;
  }

  private flushMark(): void {
    const p = this.pendingMark;
    if (!p) return;
    this.pendingMark = null;
    this.pb.killMark(p.marks);
  }

  /** Fire kill-mark banners + announce voice (e.g., mission start/success/game over). */
  killMark(marks: KillMarkDef[]): void {
    this.pb.killMark(marks);
  }

  /** Our helmet stopped a headshot (we are the victim): the kill_message.i3i "Helmet Protection" sprite. The voice
   *  (MV_Ann_HelmetProtection.wav) is played by the caller (pbSound.ts pbHelmetProtection). */
  helmetProtection(): void {
    this.pb.spriteMark(KILL_MARKS.helmetProtection);
  }

  clearFeed(): void {
    this.pb.clearFeed();
  }

  topBar(score: [number, number], timeLeft: number, killLimit: number): void {
    Object.assign(this.d, { score: [score[0], score[1]], timeLeft, killLimit });
  }

  /** one line under the crosshair; "" = none */
  banner(text: string): void {
    this.bannerText = text;
  }

  /** Our own death, at the moment it happens: resets the no-death streaks and remembers the killer (revenge). */
  ownDeath(killerId?: string | null): void {
    onDeath(this.streak);
    this.pb.resetKillStars();
    this.lastKillerId = killerId ?? null;
  }

  /** [RECRIADO] theater: the HUD now follows another player, or a seek left the old one's kills behind: no stars, banners, feed rows or streak */
  refocus(): void {
    this.pendingMark = null;
    this.streak = initStreak();
    this.lastKillerId = null;
    this.pb.resetOwn();
  }

  dead(on: boolean): void {
    this.d.dead = on;
  }

  scoreboard(rows: ScoreRow[]): void {
    this.d.rows = rows;
    const me = rows.find((r) => r.local);
    if (me) this.d.myTeam = me.team;
  }

  /** Radar centred on the player (2017 mini_<Map> image, rotated with the view). */
  minimap(center: THREE.Vector3, yaw: number, blips: Blip[], myTeam: Team): void {
    this.d.myTeam = myTeam;
    this.mm = { feet: [center.x, center.y, center.z], yaw, blips };
  }

  update(dt: number): void {
    if (this.pendingMark && (this.pendingMark.left -= dt) <= 0) this.flushMark();
    const d = this.d;
    this.pb.setBanner(d.phase === "ended" ? "" : this.bannerText);
    this.pb.render(d, dt, {
      crosshair: this.xh.visible && !this.xh.scoped && !this.hideCrosshair && !d.dead && !d.showBoard,
      spreadDeg: this.xh.spread, ...this.mm, map: CurrentMap,
    });
  }
}

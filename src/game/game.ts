import { hash01 } from "../hash01.ts";
import type { DemoRecorder } from "../mvm/demo";
import * as THREE from "three";
import type RAPIER from "@dimforge/rapier3d-compat";
import { Player } from "../player";
import { Hud } from "../hud";
import type { Blip } from "./pbHud/PbHud";
import { NameTags } from "./nameTags";
import { Bot, type BotHost } from "./bots";
import { bindWeaponAnim } from "./charAnimLib";
import { createCharVisual, preloadChara, type CharVisual } from "./charModel";
import { actorEquip, actorHasBeret, actorHasHelmet, actorHeadgearOn, equipKey } from "./charEquip";
import { HelmetDrops } from "./helmetDrop";
import { RagdollSystem, ragdolls, setRagdollSystem } from "./ragdoll";
import { computeDamage, hitBlocked, rangeFalloff } from "./damage";
import { PB_CAMERA_SHAKE, PB_CHARA, PB_FPS_CAMERA } from "../gameplay/pbConfig";
import { KILLFEED } from "./pbHud/layout";
import { KILL_MARKS, ShotKills } from "./pbHud/killmarks";
import { charaIsFemale } from "./charGender";
import { RecoilShare } from "./recoilShare";
import { HitColliders, type HitBox } from "./hitColliders";
import { blastPoints, rayVsActor } from "./hitbox";
import type { Input } from "./input";
import { Match, type MatchConfig, type MatchPhase } from "./match";
import { NavGraph } from "./navGraph";
import type { HitEvent, KillEvent, NetAdapter, PlayerState, ThrowEvent } from "./netAdapter";
import type { LiveGrenade } from "../weapons/grenade";
import { DropVisuals } from "./drops";
import { pressed, slotPressed } from "./keymap";
import { findPickup, type DroppedWeapon } from "../gameplay/pbDrop";
import { RemoteActor } from "./remoteActor";
import { CharSfx } from "./charSfx";
import { AmbientAudio } from "./audio3d";
import { soundTerrainOf } from "../weapons/terrainSound";
import { currentMapProps, propBreakInfo, propBreakSound, propSoundInfo, type MapProp } from "./mapProps";
import { loadMapMeta, type SpawnPoint } from "./spawns";
import { MAX_BOT_ALLIES, MAX_BOT_ENEMIES, WEAPON_QUERY, WORLD_ONLY_QUERY, type Actor, type HitZone, type KillInfo, type Team } from "./types";
import { BOT_WEAPON, PbWeaponsBridge, type ShotResult, type BotWeapon, type WeaponInput } from "./weaponAdapter";
import { pbHelmetProtection } from "./pbSound";
import type { WeaponSystem as PbWeaponSystem } from "../weapons/WeaponSystem";
import { charaMaxHp, loadCharaHp } from "../gameplay/charaHp";
import { setViewmodelChara } from "../weapons/viewmodel";
import { getSettings, lookScale, onSettings } from "../gameplay/settings";
import { tOr } from "../ui/i18n";
import type { LoadoutIds, WeaponDef } from "../weapons/types";
import { handThrown, smokeField, throwAttackSecs } from "../weapons/throwables";
import { isMissionWeapon } from "../weapons/mission";
import { CurrentMap } from "../config";

/** the rand bits of a flinch (charModel.hurt), from the hit: the shooter, every other peer and each demo replay draw the same
 *  one (the point as the wire's float32 carries it) */
const hurtRoll = (victimId: string, p: THREE.Vector3) => hash01(`${victimId}@${Math.fround(p.x)},${Math.fround(p.y)},${Math.fround(p.z)}`);
/** seconds the result board stays up before the match is left */
const END_SCREEN = 8;
/** [RECRIADO] theater: through the watched player's eyes, the chase camera behind him, or the theater's own camera */
export type ObsView = "fps" | "third" | "fly";
/** seconds the camera stays on a watched player who died before it moves on (0x76b04b: timer > 3.0) */
const DEAD_TARGET_HOLD = 3;
/** third-person camera of the OBSERVER type: 0x68b290 */
const OBS_CAM = {
  /** literal FOV of every non-FPS camera (CGameCameraManager::Create 0x68d11f) */
  fov: 70,
  /** pef Camera.Observer Distance (basic.json); the exe distance is CGameCharaCameraContext::getVirtualCamPosition 0x815c40 [INFERIDO = pef Distance] */
  distance: 1.5,
  /** the OBSERVER camera follows the target's yaw and only a tenth of his pitch (0x68b387: pitch / 10) */
  pitchShare: 0.1,
  /** the collision line from the target to the camera stops at 0.9 of the hit (0x68b691, constant 0.9) */
  wallShare: 0.9,
  /** OBSERVER while the watched player aims (flag 0x54dd50): the camera backs off 4.5 m and tilts -15 degrees [INFERIDO: direction / sign, the values come from the exe notes] */
  aimPush: 4.5,
  aimPitch: (-15 * Math.PI) / 180,
} as const;
/** weapon.pef Bomb/C4 plant time (s): the arms' Install clip runs over it */
const PLANT_TIME = 5;
/** a spawn point is blocked with another actor this close (m, horizontal: two capsules + margin) */
const SPAWN_CLEAR = 2;
/** a spawn point just handed out stays blocked this long (s) */
const SPAWN_HOLD = 4;
import { FX_LAYER } from "../render/layers";

export interface GameDeps {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  world: RAPIER.World;
  R: typeof RAPIER;
  input: Input;
  levelName: string;
  /** Capsule-centre spawn from the level loader (fallback when collision.json has no respawns). */
  levelSpawn: THREE.Vector3;
  collisionJsonUrl: string;
  /** [RECRIADO] the demo the theater plays (mvm/demoNet.ts); omitted = a bot match */
  net?: NetAdapter;
  match?: Partial<MatchConfig>;
  /** the bot match is over */
  onLeave?: () => void;
  /** the first life's weapons: set before the first frame, whose state the demo already records */
  firstLoadout?: Partial<LoadoutIds>;
  /** character itemId of the local player: body shadow + 1PV arms (loadout.ts resolveChara). Omitted: the team default. */
  localChara?: number;
  /** bots on the local player's team (default 3) and on the other (default 4) */
  botAllies?: number;
  botEnemies?: number;
  botSkill?: number;
  /** [RECRIADO] movie demo of this match (mvm/demo.ts): every actor's state and the reliable events */
  recorder?: DemoRecorder;
}

/** [RECRIADO] what a mod's onLook gets, each frame the local player can shoot in a bot match */
export interface LookFrame {
  dt: number;
  /** the trigger (left button) is held */
  firing: boolean;
  /** the weapon is zoomed */
  aiming: boolean;
  /** how far the mouse turned the view this frame (rad) */
  turn: { yaw: number; pitch: number };
  /** how far over the camera's centre the next bullet goes (rad) */
  hiddenRecoil: number;
  /** the weapon in hand; `gun` = it shoots bullets (no knife, grenade, C4 or raised grenade launcher), `range` = where they stop (m),
   *  `ready` = a new pull of the trigger acts now, `empty` = no round left, nor one to load */
  weapon: { id: number; gun: boolean; family: string; fireMode: string; range: number; reloading: boolean; ready: boolean; empty: boolean };
  /** set it to true to pull the trigger this frame */
  fire: boolean;
}

/** 8-way move direction relative to facing (0=fwd,2=right,4=back,6=left), matching net/battle.ts moveDirFromVel
 *  (the fallback the receiving client uses when this field is absent) so the wire and the fallback never disagree. */
function moveDir8(vel: THREE.Vector3, yaw: number): number {
  if (Math.hypot(vel.x, vel.z) < 1e-3) return 0;
  const worldAngle = Math.atan2(-vel.x, -vel.z); // three.js forward = (-sin(yaw), 0, -cos(yaw))
  const rel = worldAngle - yaw;
  // yaw grows counter-clockwise, so a move to the RIGHT is a negative rel: index = -rel in 45 degree steps
  const norm = (((-rel) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return Math.round(norm / (Math.PI / 4)) % 8;
}

/** The local player as an Actor. */
class PlayerActor implements Actor {
  readonly kind = "player" as const;
  hp = PB_CHARA.hp;
  maxHp = PB_CHARA.hp;
  armor = 100;
  /** popped off by HELMET PROTECTION this life (reset on respawn) */
  helmetLost = false;
  /** wears a helmet: a head item is equipped (charEquip.ts actorHasHelmet) and it has not popped off this life */
  get helmet(): boolean { return !this.helmetLost && actorHasHelmet(this.id); }
  set helmet(on: boolean) { this.helmetLost = !on; }
  alive = false;
  invulnUntil = 0;
  weaponName = "K-2";
  deathEye = new THREE.Vector3();
  onHurt: ((attacker: Actor | null, dealt: number) => void) | null = null;

  constructor(readonly id: string, public name: string, public team: Team, readonly player: Player) {}

  feet(out: THREE.Vector3) { return this.player.getFeet(out); }
  eye(out: THREE.Vector3) { return this.player.eyePosition(out); }
  yaw() { return this.player.yaw; }
  isCrouching() { return this.player.isCrouching(); }
  isNoisy() { return this.alive && !this.player.isSilent() && this.player.speedRatio() > 0.55; }
  onDamaged(attacker: Actor | null, dealt: number, zone: HitZone) {
    // CalcHitPoint 0x542cee: per-part SpeedReduction (limb = Arm, as in damage.ts)
    if (dealt > 0) this.player.onHitPart(zone === "head" ? "head" : zone === "torso" ? "body" : "arm");
    // a hit that stopped at the helmet still sprays blood on the local screen, so the blood goes before the
    // shake's `dealt <= 0` bail-out: the client paints the red frame on being shot, not on losing HP
    this.onHurt?.(attacker, dealt);
  }
}

/** unit direction `from` -> `to`, null when they meet */
function shotDir(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3 | null {
  const d = to.clone().sub(from);
  return d.lengthSq() < 1e-8 ? null : d.normalize();
}

export class Game implements BotHost {
  readonly scene: THREE.Scene;
  readonly world: RAPIER.World;
  readonly R: typeof RAPIER;
  nav: NavGraph | null = null;

  readonly camera: THREE.PerspectiveCamera;
  readonly input: Input;
  readonly hud: Hud;
  private nameTags = new NameTags();
  readonly match: Match;
  /** the demo being watched; null = a bot match */
  readonly net: NetAdapter | null;
  readonly player: Player;
  readonly me: PlayerActor;
  readonly bots: Bot[] = [];
  readonly remotes = new Map<string, RemoteActor>();
  /** local throws (index per grenade, for the demo) and the ones a demo replays */
  private throwSeq = 0;
  private localThrowIdx = new WeakMap<LiveGrenade, number>();
  private remoteThrows = new Map<string, LiveGrenade>();
  /** remote shots of this frame: flash / tracer wait for the shooter's pose of this frame (frame update, after the remotes) */
  private remoteShots: (() => void)[] = [];
  private weapons!: PbWeaponsBridge;

  private spawns: SpawnPoint[] = [];
  private bounds: { min: THREE.Vector3; max: THREE.Vector3 } | null = null;
  private hitColliders: HitColliders;
  /** Shadow-only 3rd-person body of the local player (no first-person model casts a shadow otherwise). */
  private shadowVisual!: CharVisual;
  private levelName: string;
  private time = 0;
  private respawnAt = new Map<string, number>();
  private lastFire = new Map<string, number>();
  /** our last shot and how many sends that went out carried it as torsoAction "fire" */
  private shotSent = -999;
  private shotSends = 0;
  /** our hits by bullet / blast id (WeaponHitEvent.shot): Piercing Shot / Mass Kill (killmarks.ts ShotKills) */
  private shotKills = new ShotKills();
  private propBlastSeq = 0;
  private recIn = 0;
  private onLeave: (() => void) | null;
  private unsubSettings: (() => void) | null = null;
  private _v = new THREE.Vector3();
  private _w = new THREE.Vector3();
  /** death camera: the look angles, driven by the mouse; the camera itself sits on the corpse's neck (deathCam) */
  private deathYaw = 0;
  private deathPitch = -0.35;
  /** the local body after death (3PV, same visual as the remotes): falls with the death clip, removed on respawn; null while alive */
  private corpse: CharVisual | null = null;
  private corpseAt = new THREE.Vector3();
  private corpseYaw = 0;
  private _shadowFeet = new THREE.Vector3();
  /** per-frame temporaries (callees only read them: WeaponSystem ignores origin/forward, CharSfx.playAt clones pos) */
  private _eye = new THREE.Vector3();
  private _fwd = new THREE.Vector3();
  private _stepFeet = new THREE.Vector3();
  private _botFeet = new THREE.Vector3();
  /** weapon the shadow's upper-body AI is bound to (setWeapon/bindWeaponAnim, mirrors RemoteActor.apply) */
  private shadowWeaponName = "";
  private wasReloading = false;
  private charSfx: CharSfx | null = null;
  private ambient: AmbientAudio | null = null;
  private stepDist = 0;
  private stepLeft = false;
  private wasGrounded = true;
  /** per-actor footstep tracker (bots/remotes): last feet position + accumulated distance */
  private actorSteps = new Map<string, { prev: THREE.Vector3; dist: number; left: boolean }>();
  private wasThrowReady = false;
  private shadowExt = false;
  /** ADS (right click held): the weapon input */
  private localAiming = false;
  /** the weapon's own zoom state (sniper scope = toggle, the rest = hold): drives the shadow's Zoom stance and the wire
   *  zoomType / torsoAction "zoom". The raw button flickered the observed scope on every click of a scoped sniper. */
  private netAiming = false;
  /** torsoAction "change" window after a weapon switch (net/battle.ts torsoAction bits, ~ the Up_Change clip) */
  private changeUntil = 0;
  /** equipped character itemId (RESPAWN 5138), replicated as PlayerState.chara */
  private localChara?: number;
  /** Gender of our own character, for the voice takes that are gender-split (charSfx: MV_ / WV_ death, CH_Critical).
   *  Same resolveChara fallback the arms / model / radio voice use, so the take always matches what is drawn. */
  private myCharaIsFemale(): boolean {
    return charaIsFemale(this.localChara, this.me.team);
  }
  /** weapons on the floor (G / death drop, automatic pick-up; gameplay/pbDrop.ts) */
  drops!: DropVisuals;
  /** helmets knocked off by HELMET PROTECTION, falling / lying on the floor (helmetDrop.ts) */
  private helmetDrops!: HelmetDrops;
  private specTarget: RemoteActor | null = null;
  private obsView: ObsView = "fps";
  /** the view the theater asked for: back to it once there is someone to watch */
  private obsWant: ObsView = "fps";
  /** the observed player's weapon shown on the first-person arms (id or name) */
  private specWeapon: string | number = "";
  /** id of the player `specWeapon` belongs to */
  private specWeaponOwner = "";
  /** index of the watched player in the observe list of the last frame (-1 = none / not listed) */
  private obsIdx = -1;
  private specFireSeq = -1;
  private specPlanting = false;
  private specPlantT = 0;
  private specReloadSeq = -1; // -1 = the watched player's counter is not known yet: the first value is taken as is, not as a reload
  private specReloadEnd = 0;
  private specReloading = false;
  private specReady = false;
  /** the last local shot was a heavy knife attack (sent with the torso "fire" window) */
  private lastHeavy = false;
  private specReloadLen = 1;
  private rec: DemoRecorder | null = null;
  /** head equipment last written to the demo, per actor (recState) */
  private readonly recEquip = new Map<string, string>();
  private readonly theater: boolean;
  /** [RECRIADO] theater: the player to watch next frame (observe) */
  private pick: string | null = null;
  private obsDeadT = 0;
  /** [RECRIADO] for mods: how much of the recoil turns the local player's view (1 = all of it, 0 = none) */
  recoilView = 1;
  private readonly recoilPitch = new RecoilShare();
  private readonly recoilYaw = new RecoilShare();
  /** [RECRIADO] for mods: the radar shows every living enemy, not only those who just fired */
  radarReveal = false;
  private readonly lookHooks = new Set<(f: LookFrame) => void>();
  private readonly frameHooks = new Set<(dt: number) => void>();
  private constructor(d: GameDeps) {
    this.scene = d.scene;
    this.world = d.world;
    this.R = d.R;
    this.camera = d.camera;
    // PB FPS camera projection (PB_FPS_CAMERA): vertical FOV, pef Camera.FPS Near 0.1 / Far 300. Set before the weapon
    // system reads camera.fov as its base FOV.
    this.camera.fov = getSettings().fov;
    this.camera.near = PB_FPS_CAMERA.near;
    this.camera.far = PB_FPS_CAMERA.far;
    this.camera.updateProjectionMatrix();
    this.input = d.input;
    this.levelName = d.levelName;
    this.net = d.net ?? null;
    this.theater = !!d.net;
    this.hud = new Hud();
    this.match = new Match(d.match);
    this.onLeave = d.onLeave ?? null;
    this.hitColliders = new HitColliders(d.world, d.R);
    d.scene.add(d.camera); // camera children (view model) must be in the scene graph

    this.localChara = d.localChara;
    this.player = new Player(d.world, d.R, d.camera, d.levelSpawn, d.input);
    this.me = new PlayerActor(d.net?.localId ?? "local", "You", 0, this.player);
    this.me.onHurt = (attacker, dealt) => {
      this.onPlayerHurt(attacker);
      // exe 2017: hits (bullets, explosions) go through CalcHitPoint 0x542d1d (local HP dropped): SetShake(2, 2, 0, 0.1).
      // Cmd_Damage 0x78caa0 is only world / suicide damage (fall 0x7ef69a, GAMEINFO_SUICIDEDAMAGE 0xa0105a); it shakes
      // SetShake(2.5 + dmg/fullHP, 1, 0.2, 0.5) when the attacker is 0xffff and the damage is not lethal (0x78cb4d).
      if (dealt <= 0) return;
      if (attacker && attacker !== this.me) this.weapons?.hurtView(this.hurtFrom(attacker));
      const shake = attacker ? PB_CAMERA_SHAKE.hitPoint : this.me.hp > 0 ? PB_CAMERA_SHAKE.damage(dealt, this.me.maxHp) : null;
      this.weapons?.cameraShake(shake);
    };
  }

  static async create(d: GameDeps): Promise<Game> {
    const g = new Game(d);
    setViewmodelChara(d.localChara, g.me.team); // before the Viewmodel (WeaponSystem) loads its arms
    const weapons = new PbWeaponsBridge({
        scene: d.scene,
        camera: d.camera,
        world: d.world,
        R: d.R,
        filterGroups: WEAPON_QUERY,
        resolveTarget: (c) => g.hitColliders.resolve(c),
        damageProp: (c, dmg) => g.damageMapProp(c.handle, dmg, g.me),
        blastProps: (pos, radius, dmg, local, weapon) => g.blastMapProps(pos, radius, dmg, local ? g.me : null, undefined, weapon),
        ownCollider: () => g.player.collider,
        selfTarget: () => (g.me.alive ? { hitzone: "torso", id: g.me.id, hasHelmet: g.me.helmet, data: g.me } : null),
        // Claymore trigger (WeaponSystem.updateMines): living characters of the other team; bots and remotes are Actors too
        isEnemy: (t) => { const a = t.data as Actor | undefined; return !!a && a.alive && a.team !== g.me.team; },
        // recoil reaches the camera in the same frame (the player posed it before the weapons ran): no 1-frame lag
        // between the kick, the scope overlay and the laser dot
        applyLook: (dp, dy) => { g.player.addLook(g.recoilPitch.add(dp, g.recoilView), g.recoilYaw.add(dy, g.recoilView)); g.player.updateCamera(); },
        getYaw: () => g.player.yaw,
        isFemale: () => g.myCharaIsFemale(),
    });
    const [meta] = await Promise.all([loadMapMeta(d.collisionJsonUrl, d.levelSpawn), weapons.ws.ready, preloadChara(d.localChara, g.me.team)]);
    g.spawns = meta.spawns;
    g.bounds = meta.bounds;
    g.weapons = weapons;
    // the settings' FOV slider: re-anchor the non-aiming FOV live
    g.unsubSettings = onSettings(() => g.applyObsFov());
    if (d.firstLoadout) g.ws.setLoadout(d.firstLoadout);
    g.shadowVisual = createCharVisual(g.me.team, { shadowOnly: true, itemId: d.localChara, equipActor: g.me.id });
    d.scene.add(g.shadowVisual.root);
    g.charSfx = new CharSfx(d.scene, g.ws.audio.listener);
    // map ambient zones (pb-extract-tools export-ambient2017.mjs)
    g.ambient = new AmbientAudio(d.scene, g.ws.audio.listener, "/assets", false);
    void g.ambient.loadMap(CurrentMap);
    g.drops = new DropVisuals(d.scene, d.world, d.R);
    g.helmetDrops = new HelmetDrops(d.scene, d.world, d.R);
    setRagdollSystem(new RagdollSystem(d.world, d.R));
    g.helmetDrops.onBounce = (p, handle) => g.charSfx?.helmetBounce(p, soundTerrainOf(handle));
    g.rec = d.recorder ?? null;
    g.wireWeapons();
    if (g.net) g.wireNet(g.net);
    g.wireThrows();
    g.match.onKill((k) => {
      g.rec?.add(g.time, { k: "kill", e: { killerId: k.killer?.id ?? null, victimId: k.victim.id, weapon: k.weapon, weaponId: k.weaponId, headshot: k.headshot, t: 0 } });
      const f = g.hudFocus();
      g.hud.killfeed(k, f.id);
      if (k.killer === f && k.victim !== f && k.killer.team !== k.victim.team) {
        // a watched player's shot is not ours to count: a 2nd victim within the same tick is the same shot [INFERIDO]
        const multi = f === g.me ? g.shotKills.kill(k.victim.id) : { multi: g.time - (g.focusKillAt.get(f.id) ?? -1) < 0.06 };
        g.hud.registerOwnKill({ headshot: k.headshot, victimId: k.victim.id, weapon: k.weapon, weaponId: k.weaponId, ...multi, victimStreak: k.victimStreak ?? 0 });
      }
      if (k.killer) g.focusKillAt.set(k.killer.id, g.time);
      if (g.theater && k.victim === f && f !== g.me) g.hud.ownDeath(k.killer && k.killer !== f ? k.killer.id : null);
    });
    g.match.onPhase((ph) => g.onPhase(ph));
    const mapProps = currentMapProps();
    g.player.ladders = mapProps?.ladders ?? [];
    if (mapProps) mapProps.onAmbient = (p, s) => g.ws.audio.playAt(`objects/${s.clip}`, p.center, { info: propSoundInfo(s) });
    if (mapProps) mapProps.onBreak = (p, remote) => { g.rec?.add(g.time, { k: "prop", i: p.index }); g.propBroken(p); if (!remote && g.propBreaker) g.propExplosionHurt(g.propBreaker, p); };
    g.match.addActor(g.me);

    const allies = g.theater ? 0 : Math.max(0, Math.min(MAX_BOT_ALLIES, d.botAllies ?? 3));
    const total = g.theater ? 0 : allies + Math.max(0, Math.min(MAX_BOT_ENEMIES, d.botEnemies ?? 4));
    const skill = Math.max(0.1, Math.min(1, d.botSkill ?? 0.6));
    // only bots read g.nav (bots.ts) and they are only created here: no bots = no graph (outpost 23 s, s_twotowers 136 s)
    if (total > 0 && meta.bounds) {
      // Let the physics query pipeline see the freshly created trimesh before probing.
      d.world.step();
      // baked offline (scripts/bake-navgraph.mjs): the same graph NavGraph.build makes, in ms instead of 1.6-136 s; builds live when there is none
      g.nav = await NavGraph.load(d.collisionJsonUrl.replace(/collision\.json$/, "navgraph.bin"), d.world, d.R, meta.bounds, g.spawns.map((s) => s.feet));
      if (g.nav.size < 20) g.nav = null;
    }
    for (let i = 0; i < total; i++) {
      const bot = new Bot(g, (i < allies ? g.me.team : 1 - g.me.team) as Team, `bot${i}`, skill * (0.8 + Math.random() * 0.4));
      g.bots.push(bot);
      g.match.addActor(bot);
      g.hitColliders.add(bot);
    }
    // max HP of the equipped character: Reinforced ones get more
    await loadCharaHp();
    g.me.maxHp = charaMaxHp(d.localChara);
    g.spawnEveryone();
    return g;
  }

  // ---- BotHost ----
  now(): number {
    return this.time;
  }
  canAct(): boolean {
    return this.match.live;
  }
  *actors(): Iterable<Actor> {
    yield this.me;
    yield* this.bots;
    yield* this.remotes.values();
  }
  enemySpawns(team: Team): SpawnPoint[] {
    return this.spawns.filter((s) => s.team !== team);
  }
  private get ws(): PbWeaponSystem {
    return this.weapons.ws;
  }
  /** [RECRIADO] theater: the i3 effects, for its FX spawners (src/mvm/objects.ts) */
  get effects(): PbWeaponSystem["effects"] {
    return this.weapons.ws.effects;
  }

  // ---- Mods (docs/MODS.md) ----
  /** [RECRIADO] `cb` runs each frame the local player can shoot (a live bot match, the mouse held), once the mouse turned the
   *  view and before the camera and the weapon use it: change `player.yaw` / `player.pitch` there. Returns its removal */
  onLook(cb: (f: LookFrame) => void): () => void {
    this.lookHooks.add(cb);
    return () => { this.lookHooks.delete(cb); };
  }
  /** [RECRIADO] `cb` runs at the end of each update, the camera and every body posed, before the frame is drawn. Returns its removal */
  onFrame(cb: (dt: number) => void): () => void {
    this.frameHooks.add(cb);
    return () => { this.frameHooks.delete(cb); };
  }
  /** [RECRIADO] nothing of the map (nor smoke, which blinds the bots too) stands between two points */
  sees(from: THREE.Vector3, to: THREE.Vector3): boolean {
    const d = this._los.copy(to).sub(from), len = d.length();
    if (len < 1e-3) return true;
    d.divideScalar(len);
    const wall = this.world.castRay(new this.R.Ray({ x: from.x, y: from.y, z: from.z }, { x: d.x, y: d.y, z: d.z }), len, true, undefined, WORLD_ONLY_QUERY);
    return !wall && !smokeField.blocks(from, to);
  }
  private _los = new THREE.Vector3();
  /** [RECRIADO] an actor's hitboxes in its current pose, as the bullets test them; the local player has none */
  hitboxes(actor: Actor): HitBox[] {
    return this.hitColliders.boxes(actor.id);
  }
  /** a hook that throws is dropped: it must not stop the match, nor log every frame */
  private runHooks<T>(hooks: Set<(arg: T) => void>, arg: T): void {
    for (const cb of [...hooks]) {
      try { cb(arg); } catch (e) { hooks.delete(cb); console.error("[mods] a frame hook failed and was removed", e); }
    }
  }
  /** the mods' onLook; true when one pulled the trigger */
  private modLook(dt: number, yaw: number, pitch: number): boolean {
    if (!this.lookHooks.size) return false;
    const h = this.ws.getHudState(), def = this.ws.db.def(h.id), p = this.player;
    const f: LookFrame = {
      dt, firing: this.input.button(0), aiming: !!h.aiming, turn: { yaw: p.yaw - yaw, pitch: p.pitch - pitch },
      hiddenRecoil: this.ws.hiddenRecoil, fire: false,
      weapon: { id: h.id, family: h.family, fireMode: h.fireMode, reloading: h.reloading, ...this.ws.triggerState,
        // the bullet's walk ends at the pef range, and a hit past the XML range is dropped (WeaponSystem.traceBullet)
        range: def ? Math.min(def.params.range > 0 ? def.params.range : def.range, def.range) : 0,
        gun: !!def && h.family !== "KNIFE" && h.family !== "GRENADE" && !isMissionWeapon(h.id) && !(h.ext && def.params.ext?.type === "GrenadeLauncher") },
    };
    this.runHooks(this.lookHooks, f);
    p.addLook(0, 0); // the view's pitch limits
    return f.fire;
  }

  botFire(shooter: Bot, w: BotWeapon, origin: THREE.Vector3, dir: THREE.Vector3): void {
    this.lastFire.set(shooter.id, this.time);
    const hit = this.shoot(shooter, origin, dir, w.range * 1.5);
    if (hit.colliderHandle !== undefined && !hit.actorId && hit.distance <= w.range) this.damageMapProp(hit.colliderHandle, w.damage, shooter);
    // tracer(s) from the 3rd-person gun that fired (dual wield: that hand, DualSMG: both guns)
    const muzzles = shooter.muzzles();
    const muzzle = this._w.copy(muzzles[0]);
    const pbw = this.ws;
    const def = pbw.db.def(w.id);
    if (def) pbw.audio.fireAt(def, muzzle, shooter.id);
    if (def && def.family !== "KNIFE" && def.family !== "GRENADE") this.grazeMe(shooter, origin, dir, w.range);
    // the PB effects of a 3rd-person shot (flash / tracer / impact or blood)
    if (def) muzzles.forEach((m, i) => pbw.worldShot(def.id, m, hit.point, i === 0 && hit.distance < Infinity
      ? { normal: hit.normal, actor: !!hit.actorId, colliderHandle: hit.colliderHandle } : null));
    if (hit.actorId) {
      const target = this.actorById(hit.actorId);
      if (target) this.applyHit(shooter, target, w.name, w.id, w.damage, w.helmetPenetrate, hit.zone ?? "torso", rangeFalloff(hit.distance, w.range, w.dpdRate), hit.point);
    }
  }

  /**
   * Bullet whiz past the local character (Cross exe fire collision 0x603e20): a bullet weapon's ray (0x5b2150) that meets the local
   * character (g_pPlayer 0xd85d7c) within the weapon range (0x6040fe) plays WM_Hit_GrazeBullet_1..3 at that point (0x6048b1), once
   * per shot (+0xe10). The shape is the movement capsule [INFERIDO: the exe raycasts collision group 4 / 3, not decoded].
   */
  private grazeMe(shooter: Actor, origin: THREE.Vector3, dir: THREE.Vector3, range: number): void {
    if (shooter === this.me || !this.me.alive) return;
    const ray = new this.R.Ray({ x: origin.x, y: origin.y, z: origin.z }, { x: dir.x, y: dir.y, z: dir.z });
    const t = this.me.player.collider.castRay(ray, range, true);
    if (t >= 0) this.ws.audio.graze(origin.clone().addScaledVector(dir, t));
  }

  // ---- Breakable map objects (mapProps.ts) ----
  /** a bullet hit the map collider `handle`: hurt the breakable prop it belongs to; true when it just broke (bullet goes on) */
  /** who is breaking props right now: an exploding barrel / car hurts actors only from the breaker's own client (like a grenade) */
  private propBreaker: Actor | null = null;
  /** weapon that broke the prop: a grenade / C5 blast names its own item, a bullet is the breaker's weapon (null) */
  private propWeapon: string | null = null;

  /** `by` = whose bullet: me or a bot (both simulated here); null = a remote player's mirrored shot (their client does the damage) */
  private damageMapProp(handle: number, dmg: number, by: Actor | null): boolean {
    this.propBreaker = by;
    try { return currentMapProps()?.damage(handle, dmg)?.broke ?? false; } finally { this.propBreaker = null; }
  }

  private blastMapProps(pos: THREE.Vector3, radius: number, dmg: number, by: Actor | null, slope?: number, weapon?: string): void {
    this.propBreaker = by;
    this.propWeapon = weapon ?? null;
    try { currentMapProps()?.blast(pos, radius, dmg, slope); } finally { this.propBreaker = null; this.propWeapon = null; }
  }

  /**
   * i3ActionExplosion of a barrel / car that just broke: actors within its range take damage * (1 - d / range) with a line of
   * sight check, through applyHit like a grenade. Field order and range are [INFERIDO].
   * Kill feed weapon = the one that broke the prop (grenade / C5 by name, else the breaker's weapon): the reference server
   * credits the WeaponId of the hit packet on CharaDeath.OBJECT_EXPLOSION;
   * the exe's own pick is not decoded [INFERIDO].
   */
  private propExplosionHurt(by: Actor, p: MapProp): void {
    const ex = p.def.explosion;
    if (!ex || ex.damage <= 0 || ex.range <= 0) return;
    const at = p.center, chest = new THREE.Vector3(), dir = new THREE.Vector3();
    const weapon = this.propWeapon ?? by.weaponName;
    const blast = `prop${++this.propBlastSeq}`; // OBJECT_EXPLOSION: one blast, Mass Kill for 2+ victims (ShotKills)
    for (const a of [...this.actors()]) {
      if (!a.alive) continue;
      a.feet(chest).y += 1;
      const d = chest.distanceTo(at);
      if (d >= ex.range) continue;
      dir.copy(chest).sub(at).normalize();
      const wall = this.world.castRay(new this.R.Ray({ x: at.x, y: at.y, z: at.z }, { x: dir.x, y: dir.y, z: dir.z }), d, true, undefined, WORLD_ONLY_QUERY);
      if (wall && wall.timeOfImpact < d - 0.3) continue; // the prop's own broken colliders are gone; the map blocks
      const dmg = Math.round(ex.damage * (1 - d / ex.range));
      if (dmg <= 0) continue;
      if (by === this.me) this.shotKills.hit(a.id, blast, true);
      this.applyHit(by, a, weapon, undefined, dmg, 0, "torso", 1, chest.clone(), true, at, true);
    }
  }

  /**
   * i3ActionEmitEffect + i3ActionPlaySound of the object's .i3Obj. Effect names are Effect_High stems (weaponfx.json),
   * sounds Sound_Object_* wavs (pb-extract-tools export-break-sfx.mjs). Glass objects carry no i3Sound: OB_Glass_Big_Explosion [INFERIDO].
   */
  private propBroken(p: MapProp): void {
    const pbw = this.ws;
    const up = new THREE.Vector3(0, 1, 0);
    for (const n of p.def.breakEffects ?? []) if (pbw.effects.play(n, p.center, up)) break;
    const snd = propBreakSound(p.def);
    if (snd) pbw.audio.playAt(`objects/${snd}`, p.center, { info: propBreakInfo(p.def) });
  }

  // ---- Shooting / damage ----
  actorById(id: string): Actor | null {
    if (id === this.me.id) return this.me;
    return this.bots.find((b) => b.id === id) ?? this.remotes.get(id) ?? null;
  }

  /** World ray + analytic hitboxes; closest wins. Shooter is excluded. */
  shoot(shooter: Actor, origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): ShotResult {
    const ray = new this.R.Ray({ x: origin.x, y: origin.y, z: origin.z }, { x: dir.x, y: dir.y, z: dir.z });
    const wh = this.world.castRayAndGetNormal(ray, maxDist, true, undefined, WORLD_ONLY_QUERY);
    let dist = wh ? wh.timeOfImpact : Infinity;
    let normal: THREE.Vector3 | null = wh ? new THREE.Vector3(wh.normal.x, wh.normal.y, wh.normal.z) : null;
    let colliderHandle: number | undefined = wh?.collider.handle;
    let actorId: string | null = null;
    let zone: HitZone | null = null;
    for (const a of this.actors()) {
      if (a === shooter || !a.alive) continue;
      const h = rayVsActor(origin, dir, Math.min(dist, maxDist), a);
      if (h && h.distance < dist) {
        dist = h.distance;
        actorId = a.id;
        zone = h.zone;
        normal = null;
        colliderHandle = undefined;
      }
    }
    const point = origin.clone().addScaledVector(dir, Number.isFinite(dist) ? dist : maxDist);
    return { point, normal, distance: dist, actorId, zone, colliderHandle };
  }

  /**
   * The hit `target` may die of, for its ragdoll push and death clip (charModel.noteHit, ragdoll.ts): a bullet goes from
   * `from` (the shooter's eye when not given) to `point`; a blast from its centre to the victim.
   */
  private noteDeathHit(attacker: Actor | null, target: Actor, weapon: string, weaponId: number | undefined, base: number, zone: HitZone, point: THREE.Vector3, from?: THREE.Vector3 | null, explosion?: boolean): void {
    if (!target.noteHit) return;
    const st = this.weaponDef(weapon, weaponId);
    const src = from ?? (attacker && attacker !== target ? attacker.eye(new THREE.Vector3()) : null);
    const dir = src && shotDir(src, point);
    if (!dir) return;
    target.noteHit({ dir, point: point.clone(), head: zone === "head", damage: st?.damage ?? base, classType: st?.classType ?? 0,
      explosion: explosion ?? (st?.family === "GRENADE" || weapon === "C4") });
  }

  /** a hit's or kill's weapon: by its item id; the name (renamed by a mod, not unique) only when there is none (mvm/demo.ts fillWeaponIds) */
  private weaponDef(name: string, id: number | undefined): WeaponDef | undefined {
    const db = this.ws.db;
    return db.def(id ?? db.find(name)?.id ?? 0);
  }

  /** blood of a replayed hit, not for blasts */
  private hitBlood(e: HitEvent): void {
    const pbw = this.ws, attacker = this.actorById(e.attackerId), def = this.weaponDef(e.weapon, e.weaponId);
    if (!def || !attacker || e.explosion || def.family === "GRENADE" || e.weapon === "C4") return;
    const point = new THREE.Vector3(e.point[0], e.point[1], e.point[2]);
    const dir = shotDir(attacker.eye(new THREE.Vector3()), point);
    if (!dir) return;
    pbw.bodyBlood(def, point, dir);
    if (def.family === "KNIFE") pbw.audio.knifeHit(e.zone === "head" ? "Head" : "Human", point);
    else pbw.audio.hitAt("Human", point); // the theater's re-cast leaves body hits silent (remote onFire)
  }

  private applyHit(attacker: Actor, target: Actor, weapon: string, weaponId: number | undefined, base: number, pen: number, zone: HitZone, falloff: number, point: THREE.Vector3, preScaled = false, from?: THREE.Vector3, explosion?: boolean): void {
    this.noteDeathHit(attacker, target, weapon, weaponId, base, zone, point, from, explosion);
    const res = computeDamage({ target, attacker, base, zone, helmetPenetrate: pen, falloff, preScaled, now: this.time });
    this.match.addDamage(attacker.id, res.dealt);
    // recorded once the helmet roll is known (a replay pops the helmet from it) and before any kill it causes
    this.rec?.add(this.time, { k: "hit", e: { attackerId: attacker.id, victimId: target.id, weapon, weaponId, zone, baseDamage: base, preScaled, helmetPenetrate: pen, falloff, point: [point.x, point.y, point.z], t: 0, helmetBlocked: res.helmetBlocked, explosion } });
    if (res.blocked) return;
    // a head hit on a helmet knocks it off; HELMET PROTECTION (banner + voice) only for the local victim it saved
    if (res.helmetBlocked) {
      this.popHelmet(target, attacker);
      if (target === this.me && res.dealt === 0) this.helmetProtection(attacker);
    } else this.popBeret(target, attacker, zone, false);
    target.onDamaged?.(attacker, res.dealt, zone);
    if (res.dealt > 0) {
      // the local player has no 3PV body (first-person viewmodel), hence the optional call
      target.playHurt?.(this.hitDir(attacker, target), zone, point, hurtRoll(target.id, point));
      // head grunt for any victim; CH_Critical + MV_Heart_Beat only for the local victim (0x78cd2d / 0x78cd67)
      this.charSfx?.hurt(target.feet(new THREE.Vector3()), zone === "head", target === this.me);
    }
    if (target === this.me) {
      this.charSfx?.ownHurt(target.feet(new THREE.Vector3()), this.myCharaIsFemale(), target.hp, res.dealt);
      if (res.dealt > 0) this.ws.blastHurt(weapon);
    }
    if (attacker === this.me) this.hud.hitmarker();
    if (res.killed) this.onDeath(target, attacker, weapon, res.headshot, weaponId);
  }

  private respawnDelayOf(a: Actor): number {
    return a instanceof Bot ? a.ai.resp : this.match.cfg.respawnDelay; // AICharacter RespawnTime (3 s at levels 1-5, 2 s above)
  }

  private stepRay?: InstanceType<typeof RAPIER.Ray>;
  /** I3_TERRAIN_TYPE under a point (ray down 1.8 m), for the footstep / jump / land sound; CONCRETE = unknown (terrainSound.ts) */
  private surfaceUnder(feet: THREE.Vector3): number {
    const ray = (this.stepRay ??= new this.R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 }));
    ray.origin.x = feet.x; ray.origin.y = feet.y + 0.2; ray.origin.z = feet.z;
    const hit = this.world.castRay(ray, 1.8, true, undefined, WORLD_ONLY_QUERY);
    return soundTerrainOf(hit?.collider.handle);
  }

  private onDeath(victim: Actor, killer: Actor | null, weapon: string, headshot: boolean, weaponId?: number): void {
    victim.alive = false;
    victim.hp = 0;
    this.match.registerKill({ killer, victim, weapon, weaponId, headshot, time: this.time });
    this.respawnAt.set(victim.id, this.time + this.respawnDelayOf(victim));
    this.deathDrop(victim);
    // Death voice by gender: MV_Hit_Death / WV_Hit_Death (Sound_voice_{Man,Woman}.i3Pack), the fall variant
    // MV/WV_Hit_Downfall for a fall to the death (weapon). Was disabled on the grounds that MV_Hit_Death is
    // the 2017 Kaybo take and not the 3.123 BR one — but this whole folder comes from the 2017 packs, so the rule
    // only ever silenced a file that had no 3.123 counterpart to be more faithful to.
    this.charSfx?.death(victim.feet(new THREE.Vector3()), weapon === "Queda",
      victim === this.me ? this.myCharaIsFemale() : charaIsFemale(victim.chara, victim.team), victim === this.me);
    if (victim === this.me) {
      this.hud.ownDeath(killer && killer !== this.me ? killer.id : null);
      this.player.eyePosition(this.me.deathEye);
      this.player.setCollisionEnabled(false);
      this.deathYaw = this.player.yaw;
      this.deathPitch = -0.35;
      this.spawnCorpse(killer, weapon, headshot, weaponId);
    } else if (victim instanceof Bot) {
      if (weapon === "Queda") victim.setDeath(undefined, "H"); // CHARA_DEATH_TYPE FALLING: the H clips (0x9fec38)
      victim.kill();
    }
  }

  /**
   * The local body after death: a 3PV character of the local loadout, dying with the clip of the shot that killed it, the same
   * way the remotes die (RemoteActor.playDeath). Its bones carry the death camera (deathCam). Killed by nobody (fall, C4,
   * debug): the clip picks the front.
   */
  private spawnCorpse(killer: Actor | null, weapon: string, headshot: boolean, weaponId: number | undefined): void {
    this.dropCorpse();
    const feet = this.me.feet(new THREE.Vector3());
    const c = createCharVisual(this.me.team, { itemId: this.localChara, equipActor: this.me.id });
    this.corpseAt.copy(feet);
    this.corpseYaw = this.player.yaw;
    c.update(0, { pos: feet, yaw: this.corpseYaw, pitch: 0, crouch: false, grounded: true, alive: true });
    const point = this.me.eye(new THREE.Vector3());
    let dir: THREE.Vector3 | null = killer && killer !== this.me ? point.clone().sub(killer.eye(new THREE.Vector3())) : null;
    if (dir && dir.lengthSq() > 1e-8) dir.normalize();
    else dir = null;
    if (dir) {
      const st = this.weaponDef(weapon, weaponId);
      c.noteHit({ dir, point, head: headshot, damage: st?.damage ?? 0, classType: st?.classType ?? 0, explosion: st?.family === "GRENADE" || weapon === "C4" });
    }
    c.die(dir ?? undefined, false, weapon === "Queda" ? "H" : undefined); // a fall dies the headshot way (CHARA_DEATH_TYPE FALLING, 0x9fec38)
    this.scene.add(c.root);
    this.corpse = c;
  }

  private dropCorpse(): void {
    this.corpse?.dispose();
    this.corpse = null;
  }

  /**
   * Death drop (CGameCharaManager::DeathHuman 0x57364e): the weapon in hand falls when it is a primary / secondary. Bots drop
   * their rifle too (the host writes the drop for AI characters in the same function).
   */
  private deathDrop(victim: Actor): void {
    if (victim === this.me) {
      const d = this.ws.dropCurrent(true);
      if (d) this.localDrop(d.def.id, d.slot, d.ammo, d.extra, d.reserve, true);
    } else if (victim instanceof Bot) {
      this.drops.spawn({ weaponId: BOT_WEAPON.id, slot: 0, ammo: BOT_WEAPON.mag, extra: 0, reserve: BOT_WEAPON.reserve, owner: victim.id, local: true, death: true },
        victim.feet(new THREE.Vector3()), victim.yaw());
    }
  }

  /** A drop by the local player (G or death). */
  private localDrop(weaponId: number, slot: number, ammo: number, extra: number, reserve: number, death: boolean): void {
    if (slot > 1) return;
    this.drops.spawn({ weaponId, slot: slot as 0 | 1, ammo, extra, reserve, owner: this.me.id, local: true, death }, this.me.feet(new THREE.Vector3()), this.player.yaw);
  }

  /** A head hit knocks a worn beret off (no helmet item, so no roll and no damage change); once per life. */
  private popBeret(target: Actor, attacker: Actor | null, zone: HitZone, blocked: boolean): void {
    if (blocked || zone !== "head" || target.helmetLost || target.helmet) return;
    if (!actorHasBeret(target.id)) return;
    target.helmetLost = true;
    this.popHelmet(target, attacker);
  }

  /** The helmet `target` wore flies off its head (its own equip GLB) along the shot and falls (helmetDrop.ts). */
  private popHelmet(target: Actor, attacker: Actor | null): void {
    const src = target === this.me ? this.shadowVisual.helmetSource() : target.helmetSource?.();
    if (!src) return;
    const dir = attacker ? target.feet(new THREE.Vector3()).sub(attacker.feet(this._v)) : null;
    this.helmetDrops.spawn(src, dir);
    // AddEquipHitEffect 0x68ff30: the victim's own client hears the Defence take, everyone else the Attack one
    const at = new THREE.Vector3().setFromMatrixPosition(src.matrix);
    if (target === this.me) this.charSfx?.helmetDefence(at); else this.charSfx?.helmetAttack(at);
  }

  /**
   * Our helmet stopped a headshot: the kill_message.i3i "Helmet Protection" sprite (killmarks.ts helmetProtection,
   * STR_HEADER_HELMET_PROTECTION "O capacete lhe salvou de um Headshot" = the victim's message) + MV_Ann_HelmetProtection.
   */
  private helmetProtection(attacker: Actor | null): void {
    this.hud.helmetProtection();
    pbHelmetProtection(attacker ? attacker.feet(new THREE.Vector3()) : this.me.feet(new THREE.Vector3()));
  }

  /** A replayed throwable (SubHead.Grenade): the object flies here with the same physics, and goes off on its explode record. */
  private remoteThrow(e: ThrowEvent): void {
    const ws = this.ws;
    const key = `${e.actorId}:${e.idx}`;
    const g = this.remoteThrows.get(key);
    const pos = new THREE.Vector3(...e.pos);
    const def = ws.db.def(e.weaponId);
    const fuse = def?.params.fuse ?? 2.5;
    if (e.state === "throw") {
      // no fuse of its own: the owner's explode record sets it off where it really stopped (fallback if that is lost)
      const ng = ws.spawnGrenade(e.weaponId, pos, new THREE.Vector3(...e.vel), fuse + 2, false);
      if (ng) {
        ng.owner = e.actorId; // the HUD warning skips allies' throws (Cross 0x744ac0)
        if (ng.sticky) ng.fuse = Infinity; // C5: waits for the trigger record
        if (def?.className === "GrenadeShell") ng.sticky = true; // a launcher shell stops where it hits, like the owner's
        this.remoteThrows.set(key, ng);
      }
      return;
    }
    const live = g && g.mesh.parent ? g : null;
    if (e.state === "trigger") {
      if (live) {
        live.fuse = fuse + 2;
        ws.audio.fireAt(live.weapon, live.mesh.position);
      }
      return;
    }
    // explode
    if (g && !live) return; // already went off here
    if (e.inPlace && !live) return; // a theater-made blast has no place of its own
    this.remoteThrows.delete(key);
    if (live) {
      if (!e.inPlace) { live.body.setTranslation({ x: pos.x, y: pos.y, z: pos.z }, true); live.mesh.position.copy(pos); }
      live.fuse = 0;
    } else {
      const ng = ws.spawnGrenade(e.weaponId, pos, new THREE.Vector3(), 0, false); // throw record lost: the blast alone
      if (ng) ng.fuse = 0;
    }
  }

  /** 0xa11f40: every 0.25 s, alive, into an empty primary / secondary, within 1 m. */
  private searchPickup(): void {
    const ws = this.ws;
    if (!this.me.alive) return;
    const feet = this.me.feet(this._v);
    const d: DroppedWeapon | null = findPickup(this.drops.field.drops.values(), feet, (s) => ws.slotEmpty(s));
    if (!d || !ws.pickUp(d.weaponId, d.ammo, d.reserve, d.extra)) return;
    this.drops.remove(d.idx);
  }

  /** world direction a bullet travelled from `attacker` to `target` (charModel.hurt picks the Damage* clip from it); undefined without an attacker */
  private hitDir(attacker: Actor | null, target: Actor): THREE.Vector3 | undefined {
    if (!attacker || attacker === target) return undefined;
    const d = target.feet(this._v).sub(attacker.feet(this._w));
    d.y = 0;
    return d.lengthSq() > 1e-6 ? d.normalize().clone() : undefined;
  }

  /** side a hit on the local player came from, for the 1PV arms' Damage* clip. [INFERIDO] like charAnim.hurt */
  private hurtFrom(attacker: Actor): "FrontLeft" | "FrontRight" | "Back" {
    const f = this.me.feet(this._v);
    const a = attacker.feet(this._w);
    let rel = this.player.yaw - Math.atan2(-(a.x - f.x), -(a.z - f.z)); // positive = attacker to the right
    while (rel > Math.PI) rel -= Math.PI * 2;
    while (rel < -Math.PI) rel += Math.PI * 2;
    return Math.abs(rel) >= Math.PI * 0.75 ? "Back" : rel > 0 ? "FrontRight" : "FrontLeft";
  }

  private onPlayerHurt(attacker: Actor | null): void {
    if (!attacker || attacker === this.me) {
      this.hud.damageFrom(Math.PI); // fall damage: show "from below/behind"
      return;
    }
    const f = this.me.feet(this._v);
    const a = attacker.feet(this._w);
    const bearing = Math.atan2(-(a.x - f.x), -(a.z - f.z)); // yaw that would face the attacker
    let rel = this.player.yaw - bearing; // positive = attacker to the right
    while (rel > Math.PI) rel -= Math.PI * 2;
    while (rel < -Math.PI) rel += Math.PI * 2;
    this.hud.damageFrom(rel);
  }

  // ---- Spawning ----
  /**
   * Spawn for `who`. Teammates spread over the team's points: each picks by its rank among the team, shifted by how many times it already spawned, so two players respawning together do not both take "the point farthest from the enemy". A point is blocked when
   * another actor stands within SPAWN_CLEAR of it, or was given it in the last SPAWN_HOLD s. Enemy distance only breaks ties and keeps the spawn out of sight of the enemy.
   */
  private pickSpawn(who: Actor): SpawnPoint {
    const team = who.team;
    const own = this.spawns.filter((s) => s.team === team);
    const pool = [...(own.length ? own : this.spawns)].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const all = [...this.actors()];
    const mates = all.filter((a) => a.team === team).map((a) => a.id).sort();
    const preferred = (Math.max(0, mates.indexOf(who.id)) + (this.spawnCount.get(who.id) ?? 0)) % pool.length;
    const enemies = all.filter((a) => a.alive && a.team !== team).map((a) => a.feet(new THREE.Vector3()));
    const others = all.filter((a) => a.alive && a !== who).map((a) => a.feet(new THREE.Vector3()));
    for (const [id, t] of this.spawnTaken) if (id !== who.id && this.time - t.at < SPAWN_HOLD) others.push(t.feet);
    const scored = pool.map((s, i) => {
      const nearEnemy = enemies.reduce((m, e) => Math.min(m, e.distanceTo(s.feet)), 1e9);
      const occupied = others.some((o) => Math.hypot(o.x - s.feet.x, o.z - s.feet.z) < SPAWN_CLEAR && Math.abs(o.y - s.feet.y) < 2);
      const score = (occupied ? -1000 : 0) + (nearEnemy < 15 ? -50 : 0) + Math.min(nearEnemy, 40) * 0.5 + (i === preferred ? 100 : 0) + Math.random() * 8;
      return { s, score };
    });
    scored.sort((a, b) => b.score - a.score);
    return scored[0].s;
  }
  private spawnTaken = new Map<string, { feet: THREE.Vector3; at: number }>();
  private spawnCount = new Map<string, number>();

  private spawnActor(a: Actor): void {
    const sp = this.pickSpawn(a);
    if (this.theater) { // no body: the camera waits at the spawn until it has someone to watch
      this.player.setCollisionEnabled(false);
      this.camera.position.copy(sp.feet).y += 1.7;
      this.camera.rotation.set(-0.35, 0, 0, "YXZ");
      return;
    }
    this.spawnTaken.set(a.id, { feet: sp.feet.clone(), at: this.time });
    this.spawnCount.set(a.id, (this.spawnCount.get(a.id) ?? 0) + 1);
    const protect = this.time + this.match.cfg.spawnProtect;
    this.respawnAt.delete(a.id);
    if (a === this.me) {
      this.dropCorpse(); // the body is gone with the death camera: the new life has its own
      this.player.setCollisionEnabled(true);
      this.player.teleportFeet(sp.feet, sp.yaw);
      this.me.hp = this.me.maxHp;
      this.me.armor = 100;
      this.me.helmetLost = false; // the equipped helmet (if any) is back
      this.me.alive = true;
      this.me.invulnUntil = protect;
      this.weapons.reset();
    } else if (a instanceof Bot) {
      a.spawn(sp, protect);
    }
  }

  private spawnEveryone(): void {
    // Spawn one at a time so pickSpawn sees earlier arrivals as occupied.
    for (const a of [this.me, ...this.bots]) {
      a.alive = false;
      if (a instanceof Bot) a.kill();
    }
    for (const a of [this.me, ...this.bots]) this.spawnActor(a);
  }

  private onPhase(ph: MatchPhase): void {
    if (ph === "countdown") {
      currentMapProps()?.reset(); // broken glass / crates come back
      this.hud.clearFeed();
      this.drops.clear();
      this.spawnEveryone();
    } else if (this.theater) return;
    else if (ph === "live") {
      // kill_message1.i3i MISSION START + MV_Ann_Start_Mission_1 (which of _1/_2/_3 the exe picks is [INFERIDO])
      this.hud.killMark([KILL_MARKS.missionStart]);
    } else this.hud.killMark([this.match.winner === this.me.team ? KILL_MARKS.missionSuccess : KILL_MARKS.gameOver]);
  }

  /** Removes everything this Game added to the scene/page; the caller drops the renderer/world. */
  dispose(): void {
    setRagdollSystem(null);
    for (const r of this.remotes.values()) r.dispose();
    this.remotes.clear();
    for (const b of this.bots) b.dispose();
    this.shadowVisual?.dispose();
    this.dropCorpse();
    this.ambient?.dispose();
    this.drops?.clear();
    this.weapons?.dispose();
    this.input.dispose();
    this.hud.dispose();
    this.nameTags.dispose();
    this.unsubSettings?.();
  }

  // ---- Weapons / net wiring ----
  private wireWeapons(): void {
    this.weapons.onFire((e) => {
      this.lastFire.set(this.me.id, this.time);
      this.lastHeavy = !!e.heavy;
      this.me.invulnUntil = Math.min(this.me.invulnUntil, this.time); // firing drops spawn protection
      this.shadowVisual.fire(!!e.heavy);
    });
    this.weapons.onHit((e) => {
      const target = e.hit.actorId ? this.actorById(e.hit.actorId) : null;
      if (target && e.hit.zone) {
        // a hit without a bullet id (knife) must drop the old bullet, else a later kill reads as Piercing Shot
        this.shotKills.hit(target.id, e.shot, !!e.explosion);
        this.applyHit(this.me, target, e.weapon, e.weaponId, e.damage, e.helmetPenetrate, e.hit.zone, 1, e.hit.point, true, e.from, e.explosion);
      }
    });
    // medical kit (WeaponSystem.updateHeal): the local character is a target while hurt, a hit heals it up to max HP
    this.ws.healBody = () => (this.me.hp > 0 && this.me.hp < this.me.maxHp
      ? { feet: this.me.feet(new THREE.Vector3()), headY: blastPoints(this.me).head.y } : null);
    this.ws.onHeal = (amount) => {
      if (this.me.hp > 0) this.me.hp = Math.min(this.me.maxHp, this.me.hp + amount);
    };
  }

  private wireNet(net: NetAdapter): void {
    net.onRemoteState((s) => {
      // the recorded item id: its weapons.json name (HUD / kill feed / fire sound by name)
      const held = s.weaponId ? this.ws.db.def(s.weaponId) : undefined;
      if (held && held.name !== s.weapon) s = { ...s, weapon: held.name };
      let r = this.remotes.get(s.id);
      const timing = {
        // [INFERIDO] a throw runs to its end: no fire inside it is another (demos before the fire went with the release have one per grenade)
        fireGap: held && handThrown(held) ? Math.max(held.fireDelay, throwAttackSecs(held.id)) : held?.fireDelay ?? 0,
        fireHeld: !held || held.fireMode === "auto" || held.fireMode === "burst",
        throwsByHand: !!held && handThrown(held),
        // observeFire chambers no knife / grenade (Ballistic Knife, bow arrows carry NeedToLoadBullet)
        boltTime: held && held.family !== "KNIFE" && held.family !== "GRENADE" ? held.params.loadBulletTime : undefined,
        reloadTime: held?.params.reloadTime,
        reloadPerShell: !!held?.params.reloadPerShell,
      };
      if (r) Object.assign(r, timing);
      if (!r) {
        r = new RemoteActor(s.id, s, this.scene, timing);
        r.demo = this.demoSource;
        const ra = r;
        // scratch for the remote fire/extension events: every consumer (audio.start, effects, shoot) copies what it keeps
        const tMuzzle = new THREE.Vector3(), tEye = new THREE.Vector3(), tDir = new THREE.Vector3();
        // the equipped character arrived / loaded (RESPAWN 5138): the bone hitboxes belong to the new model
        ra.onVisualChanged = () => {
          this.hitColliders.remove(ra.id);
          this.hitColliders.add(ra);
        };
        // positional weapon-fire sound (net torsoAction "fire" edge, RemoteActor.playFire)
        ra.onFire = (heavy) => {
          const db = this.ws.db, named = db.find(ra.weaponName);
          const def = (ra.weaponId && db.def(ra.weaponId)) || (named && db.def(named.id));
          if (!def) return;
          if (heavy && def.params.ext?.type === "DirectMelee") return; // M1887 stock blow: no shot sound / tracer
          const muzzle = ra.muzzle(tMuzzle);
          this.ws.audio.fireAt(def, muzzle, ra.id, { silencer: ra.extOn && def.params.ext?.type === "Silencer", zoom: ra.aiming });
          // flash + tracer + impact from the replicated aim (eye ray). The ray takes
          // the last replicated angles (viewDir), not the body's smoothed aim: the packet that carries the "fire" edge holds the
          // angles of that shot, the lerped aim lags behind it and put the wall mark beside where he was looking
          if (def.family === "KNIFE" || def.family === "GRENADE") return;
          if (ra.extOn && def.params.ext?.type === "GrenadeLauncher") return; // a shell (its throw event), not a bullet
          const hit = this.shoot(ra, ra.eye(tEye), ra.viewDir(tDir), def.range * 1.5 || 200);
          if (hit.colliderHandle !== undefined && !hit.actorId && hit.distance <= def.range) this.damageMapProp(hit.colliderHandle, def.params.damage, null);
          // watched in FPS: his body is hidden, the tracer starts at the arms' muzzle and the flash is observeFire's
          // the state that fires arrives before the body takes this frame's pose: its gun still sat where the last frame drew it
          // (a raised dual pistol or a sniper's barrel ~0.5 m away), so the flash and tracer start once the remotes are updated
          // the body bleeds from its recorded hit (hitBlood)
          const to = hit.point.clone(), impact = hit.distance < Infinity && !hit.actorId ? { normal: hit.normal?.clone() ?? null, actor: false, colliderHandle: hit.colliderHandle } : null;
          this.remoteShots.push(() => {
            if (this.remotes.get(ra.id) !== ra) return; // left (or was dropped by a seek) before the frame drew it
            const fps = this.watchedInFps(ra) ? this.ws.observedMuzzles() : null;
            (fps ?? ra.muzzlesNow()).forEach((m, i) => this.ws.worldShot(def.id, m, to, i === 0 ? impact : null, { flash: !fps }));
          });
        };
        ra.onExt = (on) => {
          const def = ra.weaponId ? this.ws.db.def(ra.weaponId) : undefined;
          if (def?.params.ext?.type === "Silencer") this.ws.audio.silencerAt(def, on, ra.muzzle(tMuzzle));
        };
        this.remotes.set(s.id, r);
        // a player who starts the battle late: CStageBattle::_ProcessEvent_StartBattle 0x776680
        if (this.time > 6) this.hud.notice(s.name, tOr("STBL_IDX_GAME_INTRODUCE_PLAYER", " Entrou no combate."));
        this.match.addActor(r);
        this.hitColliders.add(r);
      } else r.apply(s);
      if (s.firing) r.lastFire = this.time;
    });
    net.onRemoteLeave((id) => {
      const left = this.remotes.get(id);
      if (left) this.hud.notice(left.name, tOr("STBL_IDX_GAME_BYE_PLAYER", " left the battle.")); // ProcessGameContext 0x768fa5
      this.dropRemote(id);
    });
    net.onRemoteHit((e) => {
      this.focusHit(e);
      // the re-cast shots (onFire) often miss the replayed body
      this.hitBlood(e);
      // the victim may die of it (its ragdoll push / death clip side) and flinches; a blocked hit or a helmet that took it leaves it standing
      const victim = this.remotes.get(e.victimId);
      if (!victim) return;
      const attacker = this.actorById(e.attackerId), at = new THREE.Vector3(e.point[0], e.point[1], e.point[2]);
      this.noteDeathHit(attacker, victim, e.weapon, e.weaponId, e.baseDamage, e.zone, at, undefined, e.explosion);
      if (!hitBlocked(victim, attacker, this.time) && !e.helmetBlocked) victim.playHurt(this.hitDir(attacker, victim), e.zone, at, hurtRoll(victim.id, at));
      if (!e.helmetBlocked) this.popBeret(victim, attacker, e.zone, false);
      else if (victim.helmet) {
        victim.helmet = false;
        this.popHelmet(victim, attacker);
      }
    });
    net.onRemoteThrow((e) => this.remoteThrow(e));
    net.onRemotePropBreak((i) => currentMapProps()?.breakIndex(i));
    net.onRemoteKill((e) => {
      const victim = this.remotes.get(e.victimId);
      if (!victim) return;
      if (!e.feedOnly) {
        victim.setDeath(e.deathPick, e.deathKind ?? (e.weapon === "Queda" ? "H" : undefined)); // a fall: CHARA_DEATH_TYPE FALLING
        victim.alive = false;
      }
      this.match.registerKill({ killer: e.killerId ? this.actorById(e.killerId) : null, victim, weapon: e.weapon, weaponId: e.weaponId, headshot: e.headshot, time: this.time });
    });
  }

  /** our own throws into the demo */
  private wireThrows(): void {
    this.ws.onThrowNet = ({ state, g, pos, vel }) => {
      let idx = this.localThrowIdx.get(g);
      if (idx === undefined) {
        idx = this.throwSeq++ & 0x0f;
        this.localThrowIdx.set(g, idx);
      }
      this.rec?.add(this.time, { k: "throw", e: { actorId: this.me.id, idx, state, weaponId: g.weapon.id, pos: [pos.x, pos.y, pos.z], vel: [vel.x, vel.y, vel.z] } });
    };
  }

  /** our own state into the demo */
  private recMe(): void {
    const f = this.me.feet(this._v);
    const v = this.player.velocity;
    const ws = this.weapons.getState();
    const speed = Math.hypot(v.x, v.z);
    const moving = this.me.alive && speed > 0.15;
    // fire/reload/change are transient one-shots, zoom is the sustained ADS stance; recentlyFired makes a shot between two
    // records (every 50 ms) land in at least one
    // [RECRIADO] a reload right after the shot cuts the bolt at once (as the shooter sees it): it wins once two records carried the shot
    const shot = this.lastFire.get(this.me.id) ?? -999, reload = ws.reloading || ws.flipping;
    const recentlyFired = this.time - shot < 0.15 && !(reload && this.shotSent === shot && this.shotSends >= 2);
    const torsoAction: PlayerState["torsoAction"] = recentlyFired
      ? "fire"
      : reload // the others see the DualMag flip as a reload [INFERIDO: its 3PV AI has no flip state]
        ? "reload"
        : this.time < this.changeUntil
          ? "change"
          : this.ws.isThrowReady()
            ? "ready"
            : this.netAiming
              ? "zoom"
              : "idle";
    const st: PlayerState = {
      id: this.me.id,
      name: this.me.name,
      team: this.me.team,
      pos: [f.x, f.y, f.z],
      vel: [v.x, v.y, v.z],
      yaw: this.player.yaw,
      pitch: this.player.pitch,
      crouch: this.player.isCrouching(),
      alive: this.me.alive,
      hp: this.me.hp,
      weapon: ws.name,
      weaponId: this.ws.getHudState().id || undefined,
      weaponSlot: ws.slot,
      ext: this.ws.getHudState().ext,
      firing: torsoAction === "fire",
      torsoAction,
      heavy: torsoAction === "fire" && this.lastHeavy,
      moving,
      running: moving && !this.player.isSilent(),
      moveDir: moveDir8(v, this.player.yaw),
      airborne: this.me.alive && !this.player.isGrounded(),
      helmetOff: this.me.helmetLost,
      ladder: this.me.alive && this.player.onLadder(),
      zoomType: this.netAiming && (this.shadowVisual.anim?.zoomCapable ?? false) ? 2 : 0,
      chara: this.localChara,
      t: performance.now(),
    };
    if (torsoAction === "fire") {
      if (this.shotSent !== shot) { this.shotSent = shot; this.shotSends = 0; }
      this.shotSends++;
    }
    this.recState(st);
  }

  /** a state into the demo, after the actor's head equipment when it changed: the theater draws the helmet it pops */
  private recState(s: PlayerState): void {
    if (!this.rec) return;
    const eq = actorEquip(s.id);
    if (eq && this.recEquip.get(s.id) !== equipKey(eq)) {
      this.recEquip.set(s.id, equipKey(eq));
      this.rec.add(this.time, { k: "equip", id: s.id, eq });
    }
    this.rec.add(this.time, { k: "state", s });
  }

  // ---- Frame ----
  /** dt = clamped step (physics/animation); wallDt = real elapsed, so the match clock (spawn protection, timers) keeps
   *  real time when the tab is occluded/throttled (rAF paused, ~1 Hz timer) instead of running ~20x slow. */
  update(dt: number, wallDt = dt): void {
    const clockDt = Math.min(Math.max(wallDt, dt), 10);
    this.time += clockDt;
    this.match.update(clockDt);
    this.ambient?.update(dt, this.me.alive ? this.me.feet(this._w) : null);
    const inp = this.input;
    const live = this.match.live;

    // Player
    let modFire = false;
    if (this.me.alive) {
      const yaw0 = this.player.yaw, pitch0 = this.player.pitch;
      const landing = this.player.update(dt, {
        move: live && inp.locked, look: inp.locked, aiming: !!this.weapons.getState().zoomFov,
      });
      const fd = this.player.fallDamage(landing);
      if (fd > 0 && live) {
        this.me.hp = Math.max(0, this.me.hp - fd);
        this.me.onDamaged(null, fd, "limb");
        if (this.me.hp <= 0) this.onDeath(this.me, null, "Queda", false);
      }
      const feetY = this.me.feet(this._v).y;
      // footsteps / jump / land (CH_<terrain>_*): terrain from a ray under the feet
      const grounded = this.player.isGrounded();
      if (this.charSfx) {
        const feet = this.me.feet(this._stepFeet);
        // the ray only when a sound plays: not every frame
        const surf = () => this.surfaceUnder(feet);
        const v = this.player.velocity, hs = Math.hypot(v.x, v.z);
        const crouch = this.player.isCrouching();
        if (this.wasGrounded && !grounded) this.charSfx.jump(feet, surf(), true);
        else if (!this.wasGrounded && grounded) { this.charSfx.land(feet, surf(), true); this.stepDist = 0; }
        else if (grounded && hs > 0.3 && !this.player.isSilent()) {
          this.stepDist += hs * dt;
          // PB step cadence: ~4.5 steps/s at run (6.5 m/s) -> ~1.4 m per step; crouch is quieter and slower
          const stride = crouch ? 1.8 : 1.4;
          if (this.stepDist >= stride) {
            this.stepDist = 0; this.stepLeft = !this.stepLeft;
            this.charSfx.step(feet, surf(), this.stepLeft, true, crouch);
          }
        }
      }
      this.wasGrounded = grounded;
      if (this.bounds && feetY < this.bounds.min.y - 10 && this.me.alive) this.onDeath(this.me, null, "Queda", false);
      if (this.me.alive && live && inp.locked && !this.theater) modFire = this.modLook(dt, yaw0, pitch0);
      this.player.updateCamera();
    } else if (this.theater) this.spectateCam(dt);
    else this.deathCam(dt);
    // Weapons (always ticked so reloads progress; input only while alive + live + locked)
    const canShoot = this.me.alive && live && inp.locked;
    const canSwap = this.me.alive && inp.locked;
    this.localAiming = canShoot && inp.button(2);
    this.netAiming = this.me.alive && (this.ws.getHudState().aiming ?? this.localAiming); // last frame's weapon state
    this.shadowVisual.setHelmet(actorHeadgearOn(this.me.id, this.me.helmetLost));
    this.shadowVisual.update(dt, {
      pos: this.me.feet(this._shadowFeet),
      yaw: this.player.yaw,
      pitch: this.player.pitch,
      vel: this.player.velocity,
      crouch: this.player.isCrouching(),
      grounded: this.player.isGrounded(),
      alive: this.me.alive,
      zoom: this.netAiming,
    });

    // G = drop (key map slot 22 -> ProcessDropWeapon 0xa21070)
    if (canShoot && pressed(inp, "drop") && this.drops.field.canDrop()) {
      const d = this.ws.dropCurrent();
      if (d) this.localDrop(d.def.id, d.slot, d.ammo, d.extra, d.reserve, false);
    }
    const wi: WeaponInput = {
      fire: canShoot && (inp.button(0) || modFire),
      firePressed: canShoot && (inp.buttonPressed(0) || modFire),
      aim: this.localAiming,
      cancelZoom: this.match.phase === "ended",
      reload: canShoot && pressed(inp, "reload"),
      switchSlot: !canSwap ? null : slotPressed(inp),
      // Q = last weapon (exe key map slot 19 -> stroke 0x20000 -> ProcessWeapon 0xa23639); QQ cancels a bolt / pump cycle
      // swapping is not tied to the live phase: the digit keys already worked in the countdown / round-end result; Q and the wheel
      // were the ones dead there [INFERIDO]: no exe gate on the round-end state was found (no disassembler/dump; ProcessWeapon 0xa21c00 reads only the stroke bits)
      lastWeapon: canSwap && pressed(inp, "lastWeapon"),
      extension2: canShoot && pressed(inp, "extension2"),
      cycle: canSwap ? inp.wheel : 0,
    };
    this.hitColliders.sync();
    const eye = this.player.eyePosition(this._eye);
    const fwd = this.camera.getWorldDirection(this._fwd);
    this.weapons.update(dt, wi, {
      now: this.time,
      origin: eye,
      forward: fwd,
      camera: this.camera,
      crouching: this.player.isCrouching(),
      grounded: this.player.isGrounded(),
      moveRatio: this.player.speedRatio(),
      shoot: (o, d, max) => this.shoot(this.me, o, d, max),
    });
    const ws = this.weapons.getState();
    this.me.weaponName = ws.name;
    const swapped = !!ws.name && ws.name !== this.shadowWeaponName;
    if (swapped) {
      // the weapon's own PB upper-body AI (reload/change/attack clips), same as RemoteActor.apply
      const first = !this.shadowWeaponName;
      this.shadowWeaponName = ws.name;
      this.shadowVisual.setWeapon(ws.name);
      void bindWeaponAnim(this.shadowVisual.anim, ws.name, undefined, this.shadowVisual.animSkel).then(() => {
        if (!first) this.shadowVisual.change();
      });
      if (!first) this.changeUntil = this.time + 0.35;
    }
    const reloading = ws.reloading || !!ws.flipping;
    if (reloading && !this.wasReloading) this.shadowVisual.reload();
    this.wasReloading = reloading;
    const ready = this.ws.isThrowReady();
    if (ready && !this.wasThrowReady) this.shadowVisual.throwReady(); // own shadow: the pin-out pose too
    this.wasThrowReady = ready;
    // own shadow: the RMB extension as the others see it (crossed arms, raised launcher, silencer); no clip on a swap
    const ext = !!this.ws.getHudState().ext;
    if (ext !== this.shadowExt) { this.shadowVisual.setExt(ext, !swapped); this.shadowExt = ext; }

    // Bots / remotes
    for (const b of this.bots) {
      b.update(dt);
      if (b.alive && this.bounds && b.feet(this._v).y < this.bounds.min.y - 10) this.onDeath(b, null, "Queda", false);
      // bot footsteps (same cadence as the local player, heard by everyone — the exe plays them too)
      if (b.alive && this.charSfx) {
        const feet = b.feet(this._botFeet);
        let s = this.actorSteps.get(b.id);
        if (!s) { s = { prev: feet.clone(), dist: 0, left: false }; this.actorSteps.set(b.id, s); }
        const moved = feet.distanceTo(s.prev);
        if (moved < 3) s.dist += moved; // skip teleports (respawn)
        s.prev.copy(feet);
        const crouch = b.isCrouching();
        const stride = crouch ? 1.8 : 1.4;
        if (s.dist >= stride) {
          s.dist = 0; s.left = !s.left;
          this.charSfx.step(feet, this.surfaceUnder(feet), s.left, false, crouch);
        }
      }
    }
    for (const r of this.remotes.values()) r.update(dt);
    for (const shot of this.remoteShots.splice(0)) shot();

    // Dropped weapons: lifetime / fall, and the automatic pick-up search (0xa11f40, every 0.25 s)
    if (this.drops.update(dt) && live) this.searchPickup();
    this.helmetDrops.update(dt);
    ragdolls?.update();
    currentMapProps()?.update(dt);

    // Respawns
    for (const [id, t] of this.respawnAt) {
      if (this.time < t || this.match.phase === "ended") continue;
      const a = this.actorById(id);
      if (a) this.spawnActor(a);
    }

    this.recIn -= dt;
    if (this.rec && this.recIn <= 0) {
      this.recIn = 0.05;
      this.recMe();
      for (const b of this.bots) this.recState(b.netState());
    }
    if (this.match.phase === "ended" && this.match.phaseTime >= END_SCREEN) {
      this.onLeave?.();
      this.onLeave = null;
    }

    this.weapons.setVisible(this.me.alive || (!!this.specTarget && this.obsView === "fps")); // the observer sees the target's arms + weapon in his first-person view only
    this.updateHud(dt, ws.spreadDeg);
    this.runHooks(this.frameHooks, dt);
    inp.endFrame();
  }

  /** [RECRIADO] theater: the camera on the watched player, who stays the same while he lives; "fly" leaves it to the theater */
  private spectateCam(dt: number): void {
    const seat = (r: RemoteActor) => Number(/\d+$/.exec(r.id)?.[0] ?? -1);
    const list = [...this.remotes.values()].filter((r) => r.alive).sort((a, b) => a.team - b.team || seat(a) - seat(b));
    // hold on his body 3 s after he dies (0x76b04b), then move on to who followed him
    let t = (this.specTarget && this.remotes.get(this.specTarget.id)) ?? null;
    if (t && !t.alive) {
      this.obsDeadT += dt;
      if (this.obsDeadT > DEAD_TARGET_HOLD) t = null;
    } else this.obsDeadT = 0;
    t ??= list[this.obsIdx] ?? list[0] ?? null;
    if (this.pick) { t = list.find((r) => r.id === this.pick) ?? t; this.pick = null; }
    if (t !== this.specTarget) this.setSpecTarget(t);
    this.obsIdx = t ? list.indexOf(t) : -1;
    this.setObsView(t ? this.obsWant : "fly"); // nobody to watch: the free camera until someone is
    // [RECRIADO] his own HUD through his eyes (updateHud hudFocus), no HUD at all from any other camera
    this.hud.setVisible(this.obsView === "fps");
    if (!t || this.obsView === "fly") return;
    if (this.obsView === "fps") this.fpsObserveCam(t);
    else this.thirdObserveCam(t);
    this.observeArms(t, dt);
  }

  /** [RECRIADO] movie theater: watch `id` (undefined = keep the target) through `view` */
  observe(view: ObsView, id?: string): void {
    if (id !== undefined) this.pick = id;
    this.obsWant = view;
    this.setObsView(view);
  }

  get observedId(): string | null { return this.specTarget?.id ?? null; }

  /** [RECRIADO] theater: whose own HUD is drawn: the watched player through his eyes, else the local player */
  private hudFocus(): Actor { return this.obsView === "fps" && this.specTarget ? this.specTarget : this.me; }
  private hudFocusId: string | null = null;
  /** [RECRIADO] theater: the HUD started following another player (the theater puts his kills back: hudRewind) */
  onHudFocus?: () => void;
  /** each killer's last kill (game time): a watched player's 2nd victim of one shot */
  private readonly focusKillAt = new Map<string, number>();

  /** [RECRIADO] theater: a recorded hit as the watched player's HUD shows it: his hit marker, or the helmet banner, arc and blood of a hit he took */
  private focusHit(e: HitEvent): void {
    const f = this.hudFocus();
    if (f === this.me) return;
    const attacker = this.actorById(e.attackerId), victim = this.actorById(e.victimId);
    if (attacker === f && victim && victim !== f && victim.team !== f.team) this.hud.hitmarker();
    if (victim !== f) return;
    if (e.helmetBlocked) { this.helmetProtection(attacker); return; } // a stopped hit deals nothing
    if (!attacker || attacker === f) { this.hud.damageFrom(Math.PI); return; }
    const p = f.feet(this._v), a = attacker.feet(this._w);
    let rel = f.yaw() - Math.atan2(-(a.x - p.x), -(a.z - p.z));
    while (rel > Math.PI) rel -= Math.PI * 2;
    while (rel < -Math.PI) rel += Math.PI * 2;
    this.hud.damageFrom(rel);
  }

  /** [RECRIADO] a seek skips the kill events: the feed rows and this life's stars at `now` are rebuilt from the demo's kills (in time order) */
  hudRewind(kills: readonly { t: number; e: KillEvent }[], now: number): void {
    this.hud.refocus();
    const f = this.hudFocus(), byId = (id: string | null) => (id ? this.actorById(id) ?? null : null);
    let born = -Infinity;
    for (const k of kills) if (k.t <= now && k.e.victimId === f.id) born = k.t;
    const infos: (KillInfo & { t: number })[] = [];
    for (const k of kills) {
      const victim = byId(k.e.victimId);
      if (k.t > now) break;
      if (victim) infos.push({ killer: byId(k.e.killerId), victim, weapon: k.e.weapon, weaponId: k.e.weaponId, headshot: k.e.headshot, time: k.t, t: k.t });
    }
    this.match.recount(infos); // sets each victimStreak
    let last = -1;
    for (const k of infos) {
      if (now - k.t < KILLFEED.life) this.hud.killfeed(k, f.id, now - k.t);
      if (f !== this.me && k.killer === f && k.t > born && k.victim.team !== f.team) {
        this.hud.registerOwnKill({ headshot: k.headshot, victimId: k.victim.id, weapon: k.weapon, weaponId: k.weaponId, multi: k.t - last < 0.06, victimStreak: k.victimStreak ?? 0 }, true);
        last = k.t;
      }
    }
  }

  /** [RECRIADO] movie theater: every frame, the demo's interpolated poses */
  poseRemotes(poses: { id: string; pos: [number, number, number]; yaw: number; pitch: number }[]): void {
    for (const p of poses) this.remotes.get(p.id)?.setPose(p.pos, p.yaw, p.pitch);
  }

  /** [RECRIADO] movie theater seek: the bodies jump to their state instead of walking there. `clock` given: every body is
   * reset first and its animator clock set to it (theater exact seek) */
  snapRemotes(states: PlayerState[], clock?: number): void {
    // a seek before a join or past a leave: that body goes until its next state brings it back
    const present = new Set(states.map((s) => s.id));
    for (const id of [...this.remotes.keys()]) if (!present.has(id)) this.dropRemote(id);
    for (const s of states) {
      const r = this.remotes.get(s.id);
      if (clock !== undefined) r?.resetAnim(clock);
      r?.apply(s, true);
    }
    // grenades, smoke, holes and blasts of the time left behind (same reset as a round start)
    this.ws.resetRound();
    this.ws.clearScreenFx();
    this.remoteThrows.clear();
    this.remoteShots.length = 0;
    this.helmetDrops.clear(); // the helmetOff of each state decides the heads; a pop in the replay window drops it again
    // a seek is no swap, shot or reload of the watched player: his arms show what he holds, as for a new target
    this.resetArms();
  }

  /** [RECRIADO] theater seek: the map's props as the demo left them by then (a seek back puts the broken glass back) */
  seekProps(broken: readonly number[]): void {
    const mp = currentMapProps();
    if (!mp) return;
    const want = new Set(broken);
    if (mp.props.some((p) => p.broken && !want.has(p.index))) mp.restore(want);
    const onBreak = mp.onBreak;
    mp.onBreak = null; // no shards or sound for a break in the time skipped
    try { for (const i of broken) mp.breakIndex(i); } finally { mp.onBreak = onBreak; }
  }

  /** [RECRIADO] theater exact seek: brings back the throws the replay window starts too late for (smoke clouds, a lying C5) */
  prerollThrows(recs: readonly { t: number; e: ThrowEvent }[], to: number, step: number, linger: number): void {
    const ws = this.ws;
    if (!recs.length) return;
    const fade = to - linger; // an effect started before this is over by `to`
    let t = recs[0].t, i = 0, n = Math.floor(t / step + 1e-9);
    for (;;) {
      while (i < recs.length && recs[i].t <= t + 1e-9) this.remoteThrow(recs[i++].e);
      if (t >= to - 1e-9) return;
      // nothing flying, no fuse running and no effect that could still show: on to the next throw record
      if (ws.prerollIdle(t >= fade)) {
        const next = Math.min(to, recs[i]?.t ?? to);
        t = t < fade ? Math.min(next, fade) : next;
        n = Math.floor(t / step + 1e-9);
        continue;
      }
      const next = Math.min(to, ++n * step);
      if (next - t > 1e-9) ws.prerollStep(next - t);
      t = next;
    }
  }

  /** [RECRIADO] theater: the demo clock and tracks every remote reads (RemoteActor.demo) */
  demoSource?: RemoteActor["demo"];
  /** [RECRIADO] theater: how long the reload the arms first see now has been going, by the recorded states (0 live) */
  private demoReloadAge(id: string): number {
    const ds = this.demoSource, now = ds?.time() ?? 0, tr = ds?.track(id, now);
    if (!tr) return 0;
    let i = tr.t.length - 1;
    while (i >= 0 && tr.t[i] > now) i--;
    let start = now;
    for (; i >= 0 && tr.s[i].torsoAction === "reload"; i--) start = tr.t[i];
    return now - start;
  }

  /** [RECRIADO] theater exact seek, after its replay: each body's legs where its recorded states put them */
  restrideRemotes(): void {
    for (const r of this.remotes.values()) r.restride();
  }

  private dropRemote(id: string): void {
    this.remotes.get(id)?.dispose();
    this.remotes.delete(id);
    this.match.removeActor(id);
    this.hitColliders.remove(id);
  }

  /** FPS view: his own eyes (CAMERA_TYPE 0, the option FOV) */
  private fpsObserveCam(t: RemoteActor): void {
    const eye = t.eye(this._w);
    // a remote's aimDir is the body's smoothed aim (lerp k = 15/s over the interpolated states): his recoil kick never reached
    // the eye. Through his eyes the view takes the last replicated angles as they are, like his own camera does.
    const dir = t.viewDir(this._v);
    this.camera.position.copy(eye).addScaledVector(dir, 0.08);
    this.camera.lookAt(eye.x + dir.x, eye.y + dir.y, eye.z + dir.z);
    this.camera.updateMatrixWorld(); // the arms hang from the camera: their muzzle (flash / tracer start) must follow this frame's eye
    this.hideBody(t, true);
  }

  /** OBSERVER (type 4, 0x68b290): behind the watched player, turned with him, only a tenth of his pitch; stops 0.9 of the way to a wall */
  private thirdObserveCam(t: RemoteActor): void {
    this.hideBody(t, false);
    const pivot = t.eye(this._w), aimed = t.obsState().aiming; // the watched player aims (0x54dd50)
    const d = t.aimDir(this._v);
    const yaw = Math.atan2(-d.x, -d.z), pitch = Math.asin(Math.max(-1, Math.min(1, d.y))) * OBS_CAM.pitchShare + (aimed ? OBS_CAM.aimPitch : 0);
    const cp = Math.cos(pitch);
    const f = this._v.set(-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp);
    let dist: number = OBS_CAM.distance + (aimed ? OBS_CAM.aimPush : 0);
    const hit = this.world.castRay(new this.R.Ray({ x: pivot.x, y: pivot.y, z: pivot.z }, { x: -f.x, y: -f.y, z: -f.z }), dist, true, undefined, WORLD_ONLY_QUERY);
    if (hit) dist = Math.max(0.1, hit.timeOfImpact * OBS_CAM.wallShare);
    this.camera.position.copy(pivot).addScaledVector(f, -dist);
    this.camera.lookAt(this.camera.position.x + f.x, this.camera.position.y + f.y, this.camera.position.z + f.z);
  }

  /** the target's weapon + motion on the first-person arms (only the FPS view shows them) */
  private observeArms(t: RemoteActor, dt: number): void {
    const ws = this.ws;
    if (this.obsView !== "fps") { if (this.specWeapon) { this.specWeapon = ""; ws.observe(null, { keep: true }); } return; }
    // no weapon known yet (the target has not sent a state / WeaponSync while standing still): the default rifle keeps the
    // arms on screen until the real one arrives [INFERIDO fallback]
    const wname = t.weaponName || "K-2";
    const wkey = t.weaponId || wname;
    if (wkey !== this.specWeapon) {
      // a real swap = the same player changed weapon while watched; a new target / view (specWeapon cleared) just shows what he holds
      const swap = this.specWeapon !== "" && this.specWeaponOwner === t.id;
      this.specWeapon = wkey;
      this.specWeaponOwner = t.id;
      if (swap) { this.specReloadEnd = 0; this.specReloading = false; } // the swap cancels his reload (0xa0c3d0): a leftover reload clip would block the Change clip
      ws.observe(t.weaponId ? { id: t.weaponId, chara: t.chara, team: t.team } : { name: wname, chara: t.chara, team: t.team }, { swap });
    }
    // his motion / shots / reloads drive the arms (walk, run, jump, zoom, Attack, LoadMagazine)
    const os = t.obsState();
    {
      // reload: the replicated torsoAction "reload" is the truth (start / end / cut by a swap or a shot).
      // Length = the watched weapon's ReloadTime (the remote's own is not networked; his Quick Change Reload scale is [INFERIDO] 1)
      const secs = ws.observedReloadSecs() ?? os.reloadSecs, first = this.specReloadSeq < 0, seqNew = os.reloadSeq !== this.specReloadSeq;
      this.specReloadSeq = os.reloadSeq;
      if (os.reloading !== undefined ? os.reloading && !this.specReloading : seqNew && !first) { this.specReloadEnd = this.time + secs - (first ? this.demoReloadAge(t.id) : 0); this.specReloadLen = secs; ws.observeReload(); }
      if (os.reloading !== undefined) { if (!os.reloading) this.specReloadEnd = 0; this.specReloading = os.reloading; }
      if (!!os.ready !== this.specReady) { this.specReady = !!os.ready; ws.observeReady(this.specReady); } // grenade pin out / released
      // a shot under his reload (a theater Shots block over it) flashes and leaves the arms reloading, as his body does
      if (os.fireSeq !== this.specFireSeq) { if (this.specFireSeq >= 0) ws.observeFire(!!os.heavy, undefined, !!os.shotUnderReload); this.specFireSeq = os.fireSeq; }
      // held fire of an automatic weapon: the arms keep cycling at the weapon's rate (single-shot guns only fire on the shot events)
      if (os.firing) { const m = ws.observedFireMode(); if (m === "auto" || m === "burst") ws.observeFire(false, undefined, !!os.reloading); }
      if (!!os.planting !== this.specPlanting) { this.specPlanting = !!os.planting; this.specPlantT = 0; }
      if (this.specPlanting) this.specPlantT += dt;
      ws.observePlant(this.specPlanting, this.specPlantT / PLANT_TIME);
      const left = this.specReloadEnd - this.time;
      ws.observeState({ speed: os.speed, grounded: os.grounded, aiming: os.aiming, ext: !!os.ext, crouch: t.isCrouching(), walking: os.walking, reloadT: left > 0 ? 1 - left / Math.max(0.001, this.specReloadLen) : os.reloading ? 0.999 : -1 }); // still reloading past the estimate: hold the end
    }
  }

  private setObsView(v: ObsView): void {
    if (v === this.obsView) return;
    this.obsView = v;
    if (v === "fly" && this.specTarget) this.hideBody(this.specTarget, false);
    this.resetArms();
    if (v === "fps") this.specReady = false;
    else this.ws.observe(null, { keep: true });
    this.applyObsFov();
  }

  /** the arms take what the watched player does now as it is: no swap, shot or reload to play */
  private resetArms(): void {
    this.specWeapon = ""; this.specFireSeq = -1; this.specReloadSeq = -1; this.specReloadEnd = 0; this.specReloading = false;
  }

  /** every camera but FPS uses the literal FOV 70 (CGameCameraManager::Create 0x68d11f); FPS the option FOV */
  private applyObsFov(): void {
    this.weapons.setBaseFov(this.obsFov ?? (this.obsView === "fps" ? getSettings().fov : OBS_CAM.fov));
  }

  /** [RECRIADO] theater: one FOV for the watched player's views (null = the game's own) */
  private obsFov: number | null = null;
  setObserveFov(fov: number | null): void {
    this.obsFov = fov;
    this.applyObsFov();
  }

  /** The observed player's own body (helmet, cap...) stays out of his first-person view: layer 1 is not rendered by the camera (actors reset root.visible every frame). */
  private hideBody(t: RemoteActor, hide: boolean): void {
    t.visualRoot?.traverse((o) => { const l = hide ? 1 : o.userData.fx ? FX_LAYER : 0; if (o.layers.mask !== 1 << l) o.layers.set(l); });
  }

  /** `a` is the player watched through his own eyes right now (body hidden, the arms on screen are his) */
  private watchedInFps(a: RemoteActor): boolean {
    return this.specTarget === a && this.obsView === "fps";
  }

  /** the watched player: his body is hidden only in the FPS view (it is his own first-person view) */
  private setSpecTarget(t: RemoteActor | null): void {
    if (this.specTarget) this.hideBody(this.specTarget, false);
    this.specTarget = t;
    this.obsDeadT = 0;
    this.specReady = false;
    this.resetArms();
    if (!t) this.ws.observe(null);
  }

  /**
   * Death camera: the camera
   * sits on the corpse's Neck bone and turns with the mouse. The mouse look after death is [INFERIDO] (not decoded).
   */
  private deathCam(dt: number): void {
    const cam = this.camera, inp = this.input;
    this.corpse?.update(dt, { pos: this.corpseAt, yaw: this.corpseYaw, pitch: 0, crouch: false, grounded: true, alive: false });
    if (inp.locked) {
      const st = getSettings(), k = lookScale(st);
      this.deathYaw -= inp.lookDX * k;
      this.deathPitch -= inp.lookDY * k * (st.invertMouse ? -1 : 1);
      this.deathPitch = Math.max(-1.3, Math.min(0.9, this.deathPitch));
    }
    // CGameCamera_FPS::Update 0x689670 bone pick for the 1PV local body, dead (state 0xb): node 6 = Neck [INFERIDO bone name]
    const eye = this.corpse?.boneWorld("Neck", this._w) ?? this._w.copy(this.me.deathEye);
    cam.position.copy(eye);
    cam.rotation.order = "YXZ";
    cam.rotation.set(this.deathPitch, this.deathYaw, 0);
  }

  private updateHud(dt: number, spread: number): void {
    const h = this.hud;
    const m = this.match;
    const ws = this.weapons.getState();
    // the theater: the watched player's own HUD through his eyes
    const f = this.hudFocus(), own = f === this.me, ow = own ? null : this.ws.observedHud();
    if (this.theater && f.id !== this.hudFocusId) { this.hudFocusId = f.id; this.onHudFocus?.(); }
    h.tickFps();
    h.matchState({ phase: m.phase, tab: this.input.key("Tab"), crouch: f.isCrouching() });
    h.vitals(f.hp, f.helmet);
    if (!ow) h.weapon(ws);
    else {
      // his ammo and grenades left are not networked: no gauge, no count; a grenade in hand is one left [INFERIDO]
      const slot = (f as RemoteActor).weaponSlot ?? 0;
      h.weapon({ ...ws, ...ow, slot, ammo: 0, reserve: 0, noAmmo: true, reloading: false, reloadProgress: 0, dualLeft: false, slots: slot === 3 ? [{ slot: 3, id: ow.id, ammo: 1 }] : [] });
    }
    // src/weapons/scope.ts full-screen overlay (sniper scope and DotSight _ZoomType 3, data.ts params.scope):
    // ws.zoomFov is non-null exactly while that overlay is up (WeaponSystem.scoped), so the 2D crosshair must hide.
    // laser weapons: OnApplyCrosshair 0xa6585f turns the crosshair off while the laser is on (only the red dot)
    // snipers (SR) never draw the 2D crosshair, scoped or not: its spread grows huge unscoped [user request, not from the exe]
    const sniper = (ow?.family ?? ws.family) === "SR";
    h.hideCrosshair = !!ws.zoomFov || !!ws.laserOn || sniper;
    h.crosshair(spread, f.alive && !ws.zoomFov && !sniper && m.phase !== "ended");
    h.update(dt); // renders: after the crosshair flags, or the first scoped frame drew the crosshair over the overlay
    // Minimap enlarge/reduce (hud.ts zoomMinimap, exe 0x749994/0x709960). [RECRIADO] key mapping: the exact
    // key-map slot wasn't found in the available RE notes, so "+"/"-" (both the top row and numpad) are bound,
    // matching the scene's own on-screen +/- minimap buttons (PBRe_HUD_Classic).
    if (this.input.keyPressed("Equal") || this.input.keyPressed("NumpadAdd")) h.zoomMinimap(1);
    else if (this.input.keyPressed("Minus") || this.input.keyPressed("NumpadSubtract")) h.zoomMinimap(-1);
    // the theater: a demo records neither the match clock nor its goal
    if (this.theater) h.topBar(m.score, NaN, NaN);
    else h.topBar(m.score, m.timeLeft(), m.cfg.killLimit);
    h.scoreboard(m.rows());

    // Before the spawn: the exe's own notice (STR_TBL_INGAME_HUD_READY_FOR_GAME), as one line under the crosshair
    // [INFERIDO placement]; after a death the seconds to the next life [RECRIADO]
    const respawn = this.respawnAt.get(this.me.id);
    if (m.phase === "countdown" && !this.theater) h.banner(tOr("STR_TBL_INGAME_HUD_READY_FOR_GAME", "Get ready, the match is about to start"));
    else h.banner(respawn !== undefined && m.phase === "live" ? `Respawning in ${Math.max(1, Math.ceil(respawn - this.time))}` : "");
    h.dead(own ? respawn !== undefined && m.phase !== "ended" : !f.alive);

    const blips: Blip[] = [];
    for (const a of this.actors()) {
      if (a === f || (this.theater && a === this.me)) continue;
      const enemy = a.team !== f.team;
      const recentlyFired = this.time - (this.lastFire.get(a.id) ?? (a instanceof RemoteActor ? a.lastFire : -999)) < 1.5;
      if (enemy && (!a.alive || !(recentlyFired || this.radarReveal))) continue; // PB radar: enemies show when they shoot
      const p = a.feet(this._w); // x/z copied into the blip right away; _w is rewritten by the eye() call below
      blips.push({ x: p.x, z: p.z, team: a.team, alive: a.alive });
    }
    this.nameTags.update(dt, this.camera, this.me, this.actors(), this.me.alive && m.phase !== "ended", () => {
      const eye = this.player.eyePosition(new THREE.Vector3());
      const db = this.ws.db, found = db.find(ws.name);
      const range = (found && db.def(found.id)?.range) || 100;
      const hit = this.shoot(this.me, eye, this.camera.getWorldDirection(new THREE.Vector3()), range);
      const t = hit.actorId ? this.actorById(hit.actorId) : null;
      return t && t.team !== this.me.team ? t : null;
    });
    const myFeet = f.feet(this._v), myYaw = own ? this.player.yaw : f.yaw();
    h.minimap(myFeet, myYaw, blips, f.team);
    // thrown grenade near: Cross CHud 0x7443c0 warning badge, arrow and distance (pbHud layout.ts GRENADE_WARN)
    // [INFERIDO] the alive gate: the exe draws the list only while 0x53f870 (local character +0x710 state == 1) holds
    const near = f.alive ? this.ws.grenadesNear(myFeet, (owner) => {
      const a = this.actorById(owner);
      return !!a && a !== f && a.team === f.team;
    }) : [];
    h.grenadeAlerts(near.map((n) => {
      const bearing = Math.atan2(-(n.pos.x - myFeet.x), -(n.pos.z - myFeet.z));
      let rel = myYaw - bearing;
      while (rel > Math.PI) rel -= Math.PI * 2;
      while (rel < -Math.PI) rel += Math.PI * 2;
      return { rel, dist: n.dist, indicatorType: n.indicatorType };
    }));

    const bots = this.bots.filter((b) => b.alive).length;
    h.debug(
      `FPS ${h.fps} · ${this.levelName}\n` +
        `pos ${myFeet.x.toFixed(1)} ${myFeet.y.toFixed(1)} ${myFeet.z.toFixed(1)} ${this.player.isGrounded() ? "G" : "air"}${this.player.isSilent() ? " silent" : ""}\n` +
        `nav ${this.nav?.size ?? 0} · bots ${bots}/${this.bots.length}`
    );
  }
}

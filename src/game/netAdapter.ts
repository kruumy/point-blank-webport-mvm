import type { DeathKind } from "./charAnim";
import type { HitZone, Team } from "./types";

// The records of a demo (mvm/demo.ts) and the seam the theater plays them through (mvm/demoNet.ts -> game.ts wireNet).

export type Vec3 = [number, number, number];

export interface PlayerState {
  id: string;
  name: string;
  team: Team;
  pos: Vec3; // feet position (metres, map space)
  vel: Vec3;
  yaw: number; // radians, three.js convention (forward = (-sin, 0, -cos))
  pitch: number;
  crouch: boolean;
  alive: boolean;
  hp: number;
  weapon: string;
  /** item id of the weapon in hand (weapons.json / ItemStatistics id; net: WeaponSync D weaponId), the source of truth
   *  for the remote's 3PV model + fire sound; `weapon` is its name (game.ts resolves it on receive) */
  weaponId?: number;
  /** equip slot in hand: 0 primary, 1 secondary, 2 melee, 3 throw, 4 special (net: ActionState weaponFlag = slot << 4,
   *  Server.Match WeaponSyncType; action bits 2-9, exe BuildCharaInfo_State +0x38) */
  weaponSlot?: number;
  firing: boolean;
  /**
   * Torso/upper-body action for 3PV animation selection (charAnim.ts). Optional: falls back to
   * "fire"/"idle" from `firing` when absent, so producers that don't set it yet (game.ts) still work.
   * Wire-packed into ActionState.action bits 10-13.
   */
  /** ready = grenade pin out, held until the release (WeaponSystem.isThrowReady) */
  torsoAction?: "idle" | "fire" | "reload" | "change" | "zoom" | "ready" | "plant" | "defuse";
  /** [RECRIADO] theater scenes only, never sent: the player is out of the shot (the scene plays it as a leave and a rejoin) */
  hidden?: boolean;
  /** [RECRIADO] theater scenes only, never sent: zoomed in (the Zoom row), in place of what torsoAction says (replicatedZoom) */
  scoped?: boolean;
  /** RMB extension on (weapon.pef _Extension: Silencer, CrossFire, GrenadeLauncher); wire: ActionState.action bit 9 */
  ext?: boolean;
  /** Legs moving (walk or run). Optional: falls back to |vel|>threshold. Packed into action bit14. */
  moving?: boolean;
  /** Sprinting (run vs walk); ignored when `moving` is false. Packed into action bit15. */
  running?: boolean;
  /** Off the ground (jump / fall); the sender's own grounded flag. Absent = the receiver guesses from vel.y, which stairs
   *  fool (stair climb / descent looks like a jump). web extension: action bit 8. */
  airborne?: boolean;
  /** 8-way movement direction relative to yaw (0=fwd,1=fwd-right,...7=fwd-left). Falls back to vel/yaw. Packed into value low nibble. */
  moveDir?: number;
  /** I3CHR zoom type (0=none,2,3 per charAnim.ts _ZoomType). Packed into value high nibble. */
  zoomType?: number;
  /** this fire is a heavy knife attack (RMB); web extension: ActionState.value bit 7 while alive (old peers ignore it) */
  heavy?: boolean;
  /** equipped character itemId (net: RESPAWN 5138 of the slot); absent = the team default model */
  chara?: number;
  /** AI slot: simulated by the match host (net/battle.ts FLAG_BOT, action bit 5) and replicated like a player */
  bot?: boolean;
  /** the helmet-slot accessory popped off this life (Actor.helmetLost); web extension: action bit 6. Live, only true counts
   *  (false or absent = keep the receiver's own: stale states, older peers); RemoteActor.apply */
  helmetOff?: boolean;
  /** climbing a ladder (player.ts onLadder): the receiver draws the normal pose, not a fall; web extension: action bit 7 */
  ladder?: boolean;
  /** [RECRIADO] demo playback only (mvm/demoNet.ts): the death clip pick of this death, the same on every replay; a clip name = edited in the theater */
  deathPick?: number | string;
  /** [RECRIADO] demo playback only (mvm/demoNet.ts): the death clip variant, from the recorded kill and hits */
  deathKind?: DeathKind;
  t: number; // sender clock, ms
}

export interface HitEvent {
  attackerId: string;
  victimId: string;
  weapon: string;
  /** item id of `weapon`; absent in demos recorded before hits carried it (Game.hitWeapon) */
  weaponId?: number;
  zone: HitZone;
  /** Base weapon damage (before zone/armor); victim applies computeDamage(). */
  baseDamage: number;
  /** true: baseDamage already has zone/falloff/helmet applied (src/weapons); victim only applies vest */
  preScaled?: boolean;
  helmetPenetrate: number;
  falloff: number;
  point: Vec3;
  t: number;
  /** Helmet blocked the hit (it pops off) — computed by attacker's client, trusted by victim's client */
  helmetBlocked?: boolean;
  /** a blast, not a bullet (local and demo only: not on the wire) */
  explosion?: boolean;
  /** [RECRIADO] demo only: point relative to the victim's feet and facing, so the blood follows a moved player (Scene.hitPoint) */
  local?: Vec3;
}

export interface KillEvent {
  killerId: string | null;
  victimId: string;
  weapon: string;
  /** item id of `weapon` (KillInfo.weaponId) */
  weaponId?: number;
  headshot: boolean;
  /** [RECRIADO] demo playback only (mvm/demoNet.ts): the victim's death clip pick, same as on its dead states */
  deathPick?: number | string;
  /** [RECRIADO] demo playback only: the victim's death clip variant, same as on its dead states */
  deathKind?: DeathKind;
  /** [RECRIADO] demo playback only: the kill-feed line alone; the victim's dead state, later, kills it (an edit moved the death off the kill) */
  feedOnly?: boolean;
  t: number;
}

/**
 * A thrown weapon (grenade / flash / smoke / C5) of one player (wire: SubHead.Grenade record, net/matchUdp.ts GrenadeSyncInfo).
 * "throw" spawns the replicated object (origin + velocity), "trigger" arms a planted C5, "explode" sets it off at `pos`.
 */
export interface ThrowEvent {
  actorId: string;
  /** throw net index (owner slot * 16 + seq % 16) */
  idx: number;
  state: "throw" | "trigger" | "explode";
  /** [RECRIADO] theater-made explode: the grenade goes off where it lies (its landing was never recorded) */
  inPlace?: boolean;
  weaponId: number;
  pos: Vec3;
  vel: Vec3;
}

/** what the actors of a demo do; each callback stays for the game's life */
export interface NetAdapter {
  readonly localId: string;
  onRemoteState(cb: (s: PlayerState) => void): void;
  onRemoteHit(cb: (e: HitEvent) => void): void;
  onRemoteKill(cb: (e: KillEvent) => void): void;
  onRemoteLeave(cb: (id: string) => void): void;
  onRemoteThrow(cb: (e: ThrowEvent) => void): void;
  onRemotePropBreak(cb: (index: number) => void): void;
}

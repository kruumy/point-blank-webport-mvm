import * as THREE from "three";
import type RAPIER from "@dimforge/rapier3d-compat";
import { WeaponSystem } from "../weapons/WeaponSystem";
import type { HitTarget, SlotIndex } from "../weapons/types";
import type { HitZone } from "./types";

/*
 * src/weapons WeaponSystem (weapons.json stats, sfx, viewmodel, scope, grenades, wall penetration) as game.ts sees it.
 * It raycasts Rapier colliders, so the game keeps sensor hitboxes (hitColliders.ts) and hands back ActorHitTargets via
 * resolveTarget. Its onHit damage already includes zone / falloff / helmet (final); the game only pops the helmet.
 */

export interface WeaponInput {
  fire: boolean; // trigger held
  firePressed: boolean; // trigger went down this frame
  aim: boolean; // right mouse
  reload: boolean; // R pressed this frame
  switchSlot: number | null; // 0 primary, 1 secondary, 2 melee, 3 grenade, 4 special
  cycle: number; // mouse wheel -1/0/+1
  /** Q pressed this frame: last weapon (PB game-key 19) */
  lastWeapon?: boolean;
  /** F pressed this frame: Dual extension (single <-> dual item) */
  extension2?: boolean;
  /** drop zoom / scope (round or match over) */
  cancelZoom?: boolean;
}

export interface ShotResult {
  point: THREE.Vector3;
  normal: THREE.Vector3 | null;
  distance: number;
  actorId: string | null;
  zone: HitZone | null;
  /** world collider hit (surface lookup for the impact effect) */
  colliderHandle?: number;
}

export interface WeaponContext {
  now: number;
  origin: THREE.Vector3; // eye position
  forward: THREE.Vector3; // normalized look direction
  camera: THREE.PerspectiveCamera;
  crouching: boolean;
  grounded: boolean;
  /** Horizontal speed / run speed (0 = still). */
  moveRatio: number;
  /** World + actor-hitbox raycast from the shooter (self excluded). */
  shoot(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): ShotResult;
}

export interface WeaponFireEvent {
  weapon: string;
  origin: THREE.Vector3;
  dirs: THREE.Vector3[];
  melee: boolean;
  /** knife heavy attack (RMB); replicated so an observer sees the same swing */
  heavy?: boolean;
}

export interface WeaponHitEvent {
  weapon: string;
  weaponId: number;
  damage: number;
  /** damage already includes zone multiplier, falloff and helmet (src/weapons) */
  final?: boolean;
  helmetPenetrate: number;
  range: number;
  /** DPD_Rate for rangeFalloff; ignored when `final` (src/weapons already applied it). */
  dpdRate: number;
  hit: ShotResult;
  /** bullet / blast id: hits of one bullet or one explosion share it (Piercing Shot / Mass Kill) */
  shot?: number;
  /** start of the bullet / centre of the blast (the death push direction, ragdoll.ts) */
  from?: THREE.Vector3;
  explosion?: boolean;
}

export interface WeaponHudState {
  name: string;
  slot: number;
  ammo: number;
  reserve: number;
  melee: boolean;
  reloading: boolean;
  /** DualMag magazine flip under way */
  flipping?: boolean;
  reloadProgress: number; // 0..1
  spreadDeg: number; // current cone half-angle
  zoomFov: number | null; // requested camera FOV when aiming
  /** laser weapon with the laser on: the red dot replaces the screen crosshair (exe-2017 0xa6585f) */
  laserOn?: boolean;
  /** weapon family (SR = sniper: no 2D crosshair even unscoped) */
  family?: string;
  /** the PB weapon system's extras (hud.ts WeaponState) */
  id?: number;
  scoped?: boolean;
  dual?: "alt" | "both" | null;
  dualLeft?: boolean;
  slots?: { slot: number; id: number; ammo?: number }[];
}

/** a bot's gun (its own shots are the analytic Game.shoot, not src/weapons) */
export const BOT_WEAPON = { id: 103004, name: "K-2", damage: 27, fireDelay: 0.08, mag: 30, reserve: 90, helmetPenetrate: 55, range: 140, dpdRate: 0.25 } as const;
export type BotWeapon = typeof BOT_WEAPON;

/** Random direction inside a cone of half-angle `deg` around `dir`. */
export function spreadDir(dir: THREE.Vector3, deg: number, out: THREE.Vector3): THREE.Vector3 {
  out.copy(dir);
  if (deg <= 0) return out;
  const up = Math.abs(dir.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const u = new THREE.Vector3().crossVectors(dir, up).normalize();
  const v = new THREE.Vector3().crossVectors(u, dir).normalize();
  const r = Math.tan(THREE.MathUtils.degToRad(deg)) * Math.sqrt(Math.random());
  const a = Math.random() * Math.PI * 2;
  out.addScaledVector(u, Math.cos(a) * r).addScaledVector(v, Math.sin(a) * r).normalize();
  return out;
}

export interface BridgeDeps {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  world: RAPIER.World;
  R: typeof RAPIER;
  filterGroups: number;
  resolveTarget(c: RAPIER.Collider): HitTarget | null;
  damageProp?(c: RAPIER.Collider, damage: number, point: THREE.Vector3): boolean;
  blastProps?(pos: THREE.Vector3, radius: number, damage: number, local: boolean, weapon?: string): void;
  ownCollider(): RAPIER.Collider | undefined;
  selfTarget?(): HitTarget | null;
  isEnemy?(t: HitTarget): boolean;
  applyLook(dPitch: number, dYaw: number): void;
  getYaw?(): number;
  isFemale?(): boolean;
}

/** Adapts src/weapons WeaponSystem to the events and state above. */
export class PbWeaponsBridge {
  readonly ws: WeaponSystem;

  constructor(d: BridgeDeps) {
    this.ws = new WeaponSystem({
      scene: d.scene,
      camera: d.camera,
      world: d.world,
      RAPIER: d.R,
      resolveTarget: d.resolveTarget,
      damageProp: d.damageProp,
      blastProps: d.blastProps,
      ownCollider: d.ownCollider,
      selfTarget: d.selfTarget,
      isEnemy: d.isEnemy,
      filterGroups: d.filterGroups,
      applyLook: d.applyLook,
      getYaw: d.getYaw,
      isFemale: d.isFemale,
    });
  }

  update(dt: number, input: WeaponInput, ctx: WeaponContext): void {
    this.ws.update(dt, {
      fire: input.fire,
      aim: input.aim,
      reload: input.reload,
      slot: input.switchSlot as SlotIndex | null,
      lastWeapon: input.lastWeapon,
      extension2: input.extension2,
      cancelZoom: input.cancelZoom,
      scroll: input.cycle,
      speed: ctx.moveRatio * 4.5,
      grounded: ctx.grounded,
      crouching: ctx.crouching,
    });
  }

  onFire(cb: (e: WeaponFireEvent) => void) {
    return this.ws.onFire((e) =>
      cb({ weapon: e.weapon.name, origin: e.origin, dirs: [e.direction], melee: e.kind === "melee", heavy: e.heavy })
    );
  }

  onHit(cb: (e: WeaponHitEvent) => void) {
    return this.ws.onHit((e) => {
      const t = e.target as (HitTarget & { id?: string }) | null;
      if (!t || t.id === undefined) return;
      const zone: HitZone = e.zone === "head" ? "head" : e.zone === "torso" || e.zone === "body" ? "torso" : "limb";
      cb({
        weapon: e.weapon.name,
        weaponId: e.weapon.id,
        damage: e.damage,
        final: true,
        helmetPenetrate: e.weapon.helmetPenetrate,
        range: e.weapon.range,
        dpdRate: e.weapon.params.dpdRate,
        hit: { point: e.point, normal: e.normal, distance: e.distance, actorId: String(t.id), zone },
        shot: e.shot,
        from: e.origin,
        explosion: e.kind === "explosion",
      });
    });
  }

  getState(): WeaponHudState {
    const h = this.ws.getHudState();
    return {
      name: h.name || "...",
      slot: h.slot,
      ammo: h.ammo,
      reserve: h.reserve,
      melee: h.family === "KNIFE" && !h.limitedAmmo,
      family: h.family,
      reloading: h.reloading,
      flipping: h.flipping,
      reloadProgress: h.reloadProgress,
      spreadDeg: h.scoped ? 0 : h.spreadDeg,
      zoomFov: h.scoped ? h.fov : null, // scoped: hide crosshair; FOV itself is driven by src/weapons
      laserOn: !!h.laserOn,
      // Hud.weapon reads these: the per-weapon crosshair, the grenade-in-hand box, the dual hands
      id: h.id, slots: h.slots, dual: h.dual, dualLeft: h.dualLeft, scoped: h.scoped,
    };
  }

  reset(): void {
    this.ws.refill();
    this.ws.switchTo(0);
    this.ws.resetLast(); // Q after spawn = no-op like the exe (last == current, 0xa13038)
  }

  cameraShake(s: { amp: number; freq: number; phase: number; time: number } | null): void {
    this.ws.cameraShake(s);
  }

  hurtView(from: "FrontLeft" | "FrontRight" | "Back"): void {
    this.ws.hurtView(from);
  }

  setVisible(on: boolean): void {
    // not viewmodel.hidden: WeaponSystem owns it (scope overlay hide) and this runs after its update every frame
    this.ws.viewmodelEnabled = on;
    if (this.ws.viewmodel) this.ws.viewmodel.group.visible = on && !this.ws.viewmodel.hidden;
  }

  setBaseFov(fov: number): void {
    this.ws.setBaseFov(fov);
  }

  dispose(): void {
    this.ws.dispose();
  }
}

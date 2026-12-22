// esp-aim: who to aim at and how the view turns there. Numbers only (no three.js, no DOM), so node tests it as it is
// (scripts/test/espAim.test.ts). Angles in radians, the game's: yaw 0 looks down -Z and grows to the left, pitch grows up.

export const DEG = Math.PI / 180;

/** assist: the pull at full strength (1/s), the share of the mouse turn it takes away near the target, and how long it eases in (s) */
const PULL = 14, FRICTION = 0.45, EASE_IN = 0.12;
/** assist: a mouse turn away from the target faster than this (rad/s) is the player leaving it: the pull drops to this share */
const LEAVE_SPEED = 1.2, LEAVE_PULL = 0.15;
/** the current target keeps this much more reach, and wins over another up to this much better */
const KEEP_REACH = 1.4, KEEP_SCORE = 0.6;
/** a target out of sight is remembered this long (s): a pillar between does not hand the aim to another */
const MEMORY = 0.25;
/** a target moving faster than this in the view (rad/s) jumped (a respawn, a new part): not followed */
const MAX_FOLLOW = 12;

/** `a` in -PI..PI */
export function wrap(a) {
  a = (a + Math.PI) % (Math.PI * 2);
  return a < 0 ? a + Math.PI : a - Math.PI;
}

/** the view that looks from `eye` to `p` */
export function anglesTo(eye, p) {
  const dx = p.x - eye.x, dy = p.y - eye.y, dz = p.z - eye.z;
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
}

/** unit vector of a view */
export function dirOf(yaw, pitch) {
  const c = Math.cos(pitch);
  return { x: -Math.sin(yaw) * c, y: Math.sin(pitch), z: -Math.cos(yaw) * c };
}

/** the angle between two views */
export function angleBetween(a, b) {
  const u = dirOf(a.yaw, a.pitch), v = dirOf(b.yaw, b.pitch);
  return Math.acos(Math.min(1, Math.max(-1, u.x * v.x + u.y * v.y + u.z * v.z)));
}

/** the points of a body to aim at, best first. `boxes`: Game.hitboxes */
export function aimPoints(boxes, at) {
  const head = boxes.filter((b) => b.zone === "head").map((b, i) => ({ id: `head${i}`, p: b.center }));
  const torso = boxes.filter((b) => b.zone === "torso");
  const mid = torso.length ? [{ id: "body", p: ["x", "y", "z"].reduce((o, k) => ({ ...o, [k]: torso.reduce((s, b) => s + b.center[k], 0) / torso.length }), {}) }] : [];
  if (at === "nearest") return boxes.map((b, i) => ({ id: `part${i}`, p: b.center }));
  const rest = boxes.filter((b) => b.zone !== "head").map((b, i) => ({ id: `part${i}`, p: b.center }));
  return at === "head" ? [...head, ...mid, ...rest] : [...mid, ...head, ...rest];
}

/** where the ray from `o` along unit `d` enters the oriented box (distance), or null */
export function rayBox(o, d, box) {
  const q = box.quat, c = box.center, h = box.half;
  const local = (x, y, z) => { // by the inverse of q
    const ix = q.w * x - q.y * z + q.z * y, iy = q.w * y - q.z * x + q.x * z, iz = q.w * z - q.x * y + q.y * x, iw = q.x * x + q.y * y + q.z * z;
    return [ix * q.w + iw * q.x + iy * q.z - iz * q.y, iy * q.w + iw * q.y + iz * q.x - ix * q.z, iz * q.w + iw * q.z + ix * q.y - iy * q.x];
  };
  const p = local(o.x - c.x, o.y - c.y, o.z - c.z), v = local(d.x, d.y, d.z), half = [h.x, h.y, h.z];
  let near = 0, far = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(v[i]) < 1e-9) { if (Math.abs(p[i]) > half[i]) return null; continue; }
    const a = (-half[i] - p[i]) / v[i], b = (half[i] - p[i]) / v[i];
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
    if (near > far) return null;
  }
  return near;
}

/** the first body the ray meets: `{ body, box, dist }`, or null */
export function rayBodies(o, d, bodies, range = Infinity) {
  let best = null;
  for (const body of bodies) for (const box of body.boxes) {
    const dist = rayBox(o, d, box);
    if (dist !== null && dist <= range && (!best || dist < best.dist)) best = { body, box, dist };
  }
  return best;
}

/**
 * The aim assist of one match.
 * A body is `{ id, hp, boxes }` (an enemy that can be hurt); `sees(p)` = nothing between the eye and `p`.
 */
export class Aim {
  /** id of the enemy the view is on, null = none */
  target = null;
  part = null;
  held = 0;
  lost = 0;
  /** the last view that looked at the target's part: what it moved since is followed */
  want = null;

  reset() {
    this.target = this.part = this.want = null;
    this.held = this.lost = 0;
  }

  /** the enemy and the part of it to aim at, or null */
  pick(s, bodies, eye, view, sees) {
    const fov = s.aimFov * DEG;
    const found = [];
    for (const b of bodies) {
      const kept = b.id === this.target, reach = kept ? fov * KEEP_REACH : fov;
      let points = aimPoints(b.boxes, s.aimAt).map((pt) => ({ ...pt, want: anglesTo(eye, pt.p) })).map((pt) => ({ ...pt, off: angleBetween(view, pt.want) })).filter((pt) => pt.off <= reach);
      if (!points.length) continue;
      const bias = (pt) => (kept && pt.id === this.part ? KEEP_SCORE : 1) * pt.off;
      if (s.aimAt === "nearest") points = points.sort((x, y) => bias(x) - bias(y));
      const off = Math.min(...points.map((pt) => pt.off)), at = points[0].p;
      const score = s.aimFirst === "distance" ? Math.hypot(at.x - eye.x, at.y - eye.y, at.z - eye.z) : s.aimFirst === "health" ? b.hp + off : off;
      found.push({ body: b, points, score: kept ? score * KEEP_SCORE : score });
    }
    found.sort((x, y) => x.score - y.score);
    for (const f of found) {
      const pt = f.points.find((x) => sees(x.p));
      if (pt) return { body: f.body, point: pt, reach: f.body.id === this.target ? fov * KEEP_REACH : fov };
      if (f.body.id === this.target && this.lost < MEMORY) return null; // behind something for a moment: wait for it
    }
    return null;
  }

  /**
   * How far to turn this frame, on top of the mouse: `{ yaw, pitch }`.
   * f: Game.onLook's frame; view: the view now (the mouse's turn in it); active: the player asks for it
   */
  step(s, f, bodies, eye, view, active, sees) {
    const none = { yaw: 0, pitch: 0 };
    if (!active) { this.reset(); return none; }
    // the bullet goes over the crosshair by the hidden recoil: the crosshair goes under the target by as much
    const shot = { yaw: view.yaw, pitch: view.pitch + f.hiddenRecoil };
    const hit = this.pick(s, bodies, eye, shot, sees);
    if (!hit) {
      this.lost += f.dt;
      this.want = null;
      if (this.lost >= MEMORY) this.reset();
      return none;
    }
    const { body, point } = hit, want = point.want;
    const same = body.id === this.target;
    if (!same) this.held = 0;
    const last = same && point.id === this.part ? this.want : null;
    this.target = body.id;
    this.part = point.id;
    this.want = want;
    this.lost = 0;
    this.held += f.dt;

    // the target's own way through the view since the last frame
    let fy = 0, fp = 0;
    if (last && f.dt > 0) {
      const y = wrap(want.yaw - last.yaw), p = want.pitch - last.pitch;
      if (Math.hypot(y, p) / f.dt < MAX_FOLLOW) { fy = y; fp = p; }
    }
    const ey = wrap(want.yaw - shot.yaw), ep = want.pitch - shot.pitch;
    if (s.aimMode === "lock") {
      const k = s.aimSmooth > 0 ? 1 - Math.exp((-f.dt * 1000) / s.aimSmooth) : 1;
      // follow it whole, close the rest of the gap by `k`
      return { yaw: fy + (ey - fy) * k, pitch: fp + (ep - fp) * k };
    }
    const strength = s.aimStrength / 100, near = 1 - Math.min(1, point.off / hit.reach) ** 2;
    const err = Math.hypot(ey, ep), turn = Math.hypot(f.turn.yaw, f.turn.pitch);
    const leaving = f.dt > 0 && turn / f.dt > LEAVE_SPEED && f.turn.yaw * ey + f.turn.pitch * ep < 0;
    const w = near * Math.min(1, this.held / EASE_IN) * (leaving ? LEAVE_PULL : 1);
    const follow = strength * w, k = 1 - Math.exp(-PULL * strength * w * f.dt), drag = leaving ? 0 : FRICTION * strength * w;
    // the mouse is slowed only as far as it does not already bring the view closer
    const closing = turn > 0 && err > 0 ? Math.max(0, (f.turn.yaw * ey + f.turn.pitch * ep) / (turn * err)) : 0;
    const d = drag * (1 - closing);
    return { yaw: fy * follow + (ey - fy * follow) * k - f.turn.yaw * d, pitch: fp * follow + (ep - fp * follow) * k - f.turn.pitch * d };
  }
}

/** Auto-fire: pulls the trigger once the next bullet's line has been on an enemy for the reaction time */
export class Trigger {
  on = 0;
  pulled = false;
  /** the reaction time is over: it is shooting, between two pulls too */
  firing = false;

  /** `line`: is the crosshair on an enemy; weapon: Game.onLook's (`fireMode`, `ready`). Returns whether the trigger is down */
  step(s, dt, line, weapon) {
    if (!line) { this.on = 0; this.pulled = this.firing = false; return false; }
    this.on += dt * 1000;
    this.firing = this.on >= s.triggerDelay;
    if (!this.firing) return false;
    // an automatic keeps firing while held. Others need a new pull per shot (or burst): held until the weapon is ready again
    // (letting go restarts the recoil's shot count), up for a frame, then down
    this.pulled = weapon.fireMode === "auto" || (this.pulled ? !weapon.ready : weapon.ready);
    return this.pulled;
  }
}

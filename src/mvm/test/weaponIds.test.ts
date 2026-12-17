import { test } from "node:test";
import assert from "node:assert/strict";
import { fillWeaponIds, type DemoRecord } from "../../mvm/demo.ts";

const state = (t: number, id: string, weapon: string, weaponId?: number): DemoRecord => ({
  t, k: "state", s: { id, name: id, team: 0, pos: [0, 0, 0], vel: [0, 0, 0], yaw: 0, pitch: 0, crouch: false, alive: true, hp: 100, weapon, ...(weaponId ? { weaponId } : {}), firing: false, t: 0 },
});
const hit = (t: number, weapon: string, weaponId?: unknown): DemoRecord => ({
  t, k: "hit", e: { attackerId: "a", victimId: "v", weapon, ...(weaponId !== undefined ? { weaponId: weaponId as number } : {}), zone: "torso", baseDamage: 0, helmetPenetrate: 0, falloff: 1, point: [0, 1, 0], t: 0 },
});
const idOf = (r: DemoRecord) => (r.k === "hit" || r.k === "kill" ? r.e.weaponId : null);

test("an old demo's hit and kill take the id of the weapon the attacker's last state names", () => {
  const recs = [state(0, "a", "M1887 SL", 106021), hit(1, "M1887 SL"),
    { t: 1, k: "kill", e: { killerId: "a", victimId: "v", weapon: "M1887 SL", headshot: false, t: 0 } } as DemoRecord,
    state(1, "a", "M-7", 301001)]; // the switch recorded after the shot of the same frame does not count
  fillWeaponIds(recs);
  assert.equal(idOf(recs[1]), 106021);
  assert.equal(idOf(recs[2]), 106021);
});

test("an edited demo's keys hold the weapon until the next key sets it", () => {
  const recs: DemoRecord[] = [{ t: 0, k: "key", id: "a", v: { weapon: "M1887 SL", weaponId: 106021 } }, { t: 0.5, k: "key", id: "a", v: { x: 1 } }, hit(1, "M1887 SL")];
  fillWeaponIds(recs);
  assert.equal(idOf(recs[2]), 106021);
});

test("a recorded id wins; a name other than the weapon in hand gets none", () => {
  const recs = [state(0, "a", "AK-47", 103015), hit(1, "K-400", 0), hit(2, "M1887 SL", 106021), hit(3, "K-400")];
  fillWeaponIds(recs);
  assert.equal(idOf(recs[1]), undefined); // 0 dropped; a thrown grenade is not the gun in hand
  assert.equal(idOf(recs[2]), 106021);
  assert.equal(idOf(recs[3]), undefined);
});

test("a weapon id that is not a positive integer is dropped, then filled from the state", () => {
  const recs = [state(0, "a", "M1887 SL", 106021), hit(1, "M1887 SL", "106021"), hit(2, "M1887 SL", 1.5)];
  fillWeaponIds(recs);
  assert.equal(idOf(recs[1]), 106021);
  assert.equal(idOf(recs[2]), 106021);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { firesOn } from "../../game/remoteFire.ts";

test("a shot fires once on the trigger's edge or a recorded fire edge, whatever torsoAction holds", () => {
  const at = (wasFiring: boolean, firing: boolean, torsoWas: string, torso: string, alive = true) => firesOn({ wasFiring, firing, torsoWas, torso, alive });
  assert.equal(at(false, true, "zoom", "zoom"), true, "a Shot block over a zoom");
  assert.equal(at(false, true, "idle", "idle"), true, "a Shot block over idle");
  assert.equal(at(false, true, "idle", "fire"), true, "a live sender: fire and its trigger in one packet");
  assert.equal(at(true, true, "fire", "fire"), false, "the trigger held: the held repeat fires the rest");
  assert.equal(at(false, false, "idle", "fire"), true, "a recorded fire with the trigger up");
  assert.equal(at(false, true, "reload", "reload"), true, "over a reload (playFire keeps the reload: flash only)");
  assert.equal(at(true, true, "reload", "idle"), false, "a shot already fired under a reload that ends");
  assert.equal(at(true, true, "reload", "fire"), false, "nor when the reload gives way to fire");
  assert.equal(at(false, true, "plant", "plant"), false, "never while planting");
  assert.equal(at(false, true, "idle", "idle", false), false, "never dead");
});

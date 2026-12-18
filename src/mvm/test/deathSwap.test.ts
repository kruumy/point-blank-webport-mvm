import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

const { CharAnimator } = await import("../../game/charAnim.ts");

// a one-bone body whose death clip drops the bone 1 m over 2 s
function body() {
  const root = new THREE.Group(), bone = new THREE.Object3D();
  bone.name = "Root";
  root.add(bone);
  const still = (name: string) => new THREE.AnimationClip(name, 1, [new THREE.VectorKeyframeTrack("Root.position", [0, 1], [0, 1, 0, 0, 1, 0])]);
  const death = new THREE.AnimationClip("Stand_DeathFrontA1", 2, [new THREE.VectorKeyframeTrack("Root.position", [0, 2], [0, 1, 0, 0, 0, 0])]);
  return { bone, anim: new CharAnimator(root, [still("Low_Stand_Idle"), still("Up_AttackIdle"), death]) };
}
const input = { vel: new THREE.Vector3(), yaw: 0, pitch: 0, crouch: false, grounded: true };

test("a model swapped in on a dead body poses its death as far in as the old one had run", () => {
  for (const elapsed of [0.7, 1.3, 5]) {
    const played = body(), swapped = body();
    played.anim.die("Front", false, 0, "A");
    for (let t = 0; t < elapsed - 1e-9; t += 0.1) played.anim.update(Math.min(0.1, elapsed - t), input);
    swapped.anim.die("Front", false, 0, "A", elapsed);
    assert.equal(swapped.anim.deathClip, played.anim.deathClip);
    assert.ok(Math.abs(swapped.bone.position.y - played.bone.position.y) < 1e-6, `${elapsed}s: ${swapped.bone.position.y} vs ${played.bone.position.y}`);
    // and both go on alike
    played.anim.update(0.2, input);
    swapped.anim.update(0.2, input);
    assert.ok(Math.abs(swapped.bone.position.y - played.bone.position.y) < 1e-6);
  }
});

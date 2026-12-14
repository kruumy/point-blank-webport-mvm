// node --test scripts/test/aeCamera.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { aeCameraKey } from "../../src/mvm/aeCamera.ts";
import { isCameraKeys } from "../mvm-server.ts";

const W = 1920, H = 1080, rad = THREE.MathUtils.degToRad;

/** where After Effects draws a map point: its camera at the key's position, turned Rx·Ry·Rz, with the key's zoom */
function aeProject(key: number[], p: THREE.Vector3): [number, number] {
  const [px, py, pz, ox, oy, oz, zoom] = key;
  const r = new THREE.Matrix4().makeRotationX(rad(ox)).multiply(new THREE.Matrix4().makeRotationY(rad(oy))).multiply(new THREE.Matrix4().makeRotationZ(rad(oz)));
  const l = new THREE.Vector3(p.x * 100 + W / 2 - px, -p.y * 100 + H / 2 - py, -p.z * 100 - pz).applyMatrix4(r.transpose());
  assert.ok(l.z > 0, "the point is in front of the AE camera");
  return [zoom * l.x / l.z + W / 2, zoom * l.y / l.z + H / 2];
}

test("a map point lands on the same pixel through the game camera and the exported one", () => {
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let n = 0; n < 200; n++) {
    const cam = new THREE.PerspectiveCamera(30 + rnd() * 70, W / H, 0.1, 1000);
    cam.position.set(rnd() * 80 - 40, rnd() * 20, rnd() * 80 - 40);
    cam.rotation.set(rnd() * 6 - 3, rnd() * 6 - 3, rnd() * 6 - 3, "YXZ");
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    const p = new THREE.Vector3(rnd() * 2 - 1, rnd() * 2 - 1, -3 - rnd() * 20).applyMatrix4(cam.matrixWorld);
    const ndc = p.clone().project(cam), [x, y] = aeProject(aeCameraKey(cam, W, H), p);
    assert.ok(Math.abs(x - (ndc.x + 1) / 2 * W) < 1e-6 && Math.abs(y - (1 - ndc.y) / 2 * H) < 1e-6, `pose ${n}: ${x}, ${y}`);
  }
});

test("an unturned camera at the map's origin keys the comp's centre, facing ahead", () => {
  const cam = new THREE.PerspectiveCamera(60, W / H, 0.1, 1000);
  const [x, y, z, ox, oy, oz, zoom] = aeCameraKey(cam, W, H);
  assert.deepEqual([x, y, z, ox, oy, oz].map((v) => v + 0), [W / 2, H / 2, 0, 0, 0, 0]); // + 0: the flip's -0 is 0
  assert.ok(Math.abs(zoom - H / 2 / Math.tan(rad(30))) < 1e-9);
});

test("camera keys: seven finite numbers a frame, at least one frame", () => {
  assert.ok(isCameraKeys([[1, 2, 3, 4, 5, 6, 7]]));
  for (const bad of [[], [[1, 2, 3, 4, 5, 6]], [[1, 2, 3, 4, 5, 6, 7, 8]], [[1, 2, 3, 4, 5, 6, NaN]], [[1, 2, 3, 4, 5, 6, "7"]], [1, 2, 3, 4, 5, 6, 7], null, {}])
    assert.ok(!isCameraKeys(bad), JSON.stringify(bad));
});

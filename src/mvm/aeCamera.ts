import * as THREE from "three";

/** comp pixels per metre: 100 makes After Effects' units the game's centimetres */
export const AE_PX_PER_M = 100;
/** where the camera's positions are measured from: the map's origin, or the camera at the range's first frame; both sit at the comp's centre */
export type CameraOrigin = "map" | "start";
/** one rendered frame's camera as After Effects keys it: position (px), orientation X Y Z (degrees, 0 – 360), zoom (px) */
export type AeCameraKey = [number, number, number, number, number, number, number];

const flip = new THREE.Matrix4().makeScale(1, -1, -1), rot = new THREE.Matrix4(), euler = new THREE.Euler(), pos = new THREE.Vector3();
const deg = (r: number) => (THREE.MathUtils.radToDeg(r) % 360 + 360) % 360;

/** [RECRIADO] the render camera for After Effects: three's Y up / -Z forward turned half a turn about X into AE's Y down / +Z forward,
 * the game's origin at the comp's centre. [INFERIDO: AE's orientation is Rx·Ry·Rz (three's "XYZ" Euler), right-handed in its own axes] */
export function aeCameraKey(cam: THREE.PerspectiveCamera, w: number, h: number): AeCameraKey {
  cam.updateMatrixWorld();
  euler.setFromRotationMatrix(rot.extractRotation(cam.matrixWorld).premultiply(flip).multiply(flip), "XYZ");
  pos.setFromMatrixPosition(cam.matrixWorld);
  const zoom = h / 2 / Math.tan(THREE.MathUtils.degToRad(cam.getEffectiveFOV()) / 2);
  return [pos.x * AE_PX_PER_M + w / 2, -pos.y * AE_PX_PER_M + h / 2, -pos.z * AE_PX_PER_M, deg(euler.x), deg(euler.y), deg(euler.z), zoom];
}

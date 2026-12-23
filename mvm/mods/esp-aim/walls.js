// esp-aim: bodies through walls. Each mesh of a body gets a child that draws the same geometry (and skeleton) only where something
// is nearer to the camera. It is drawn after the map and before the bodies, so what it finds in front is the map, never the
// body itself. A child follows its mesh's pose, visibility and removal (a new weapon, a lost helmet) by itself.

/** draw order: the map is 0; then the silhouettes; then the bodies */
const ORDER = 1, BODY_ORDER = 2;
/** seconds between looks for meshes that came late (weapon and head gear models load on their own) */
const RESCAN = 0.25;

const VERTEX = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
varying vec3 vN;
varying vec3 vV;
void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 v = modelViewMatrix * vec4(transformed, 1.0);
  vN = normalMatrix * objectNormal;
  vV = -v.xyz;
  gl_Position = projectionMatrix * v;
}`;
// brighter at the outline, so limbs still read inside the flat colour
const FRAGMENT = /* glsl */ `
uniform vec3 tint;
uniform float opacity;
varying vec3 vN;
varying vec3 vV;
void main() {
  float l = length(vN);
  float rim = l > 1e-4 ? 1.0 - abs(dot(vN / l, normalize(vV))) : 0.5;
  gl_FragColor = vec4(tint * (0.6 + 0.6 * rim), opacity * (0.75 + 0.25 * rim));
}`;

export class Walls {
  constructor(THREE) {
    this.THREE = THREE;
    const make = () => new THREE.ShaderMaterial({
      name: "esp_aim_walls", vertexShader: VERTEX, fragmentShader: FRAGMENT,
      uniforms: { tint: { value: new THREE.Color() }, opacity: { value: 1 } },
      // not `transparent`: three draws those after every opaque body. An own blend mode still blends
      blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      depthFunc: THREE.GreaterDepth, depthWrite: false, side: THREE.FrontSide,
    });
    this.enemy = make();
    this.ally = make();
    /** @type {Map<object, Map<any, { ghost: any, order: number }>>} actor -> its meshes */
    this.bodies = new Map();
    this.rescan = 0;
  }

  /** `shown(actor)`: is its silhouette wanted now */
  update(s, dt, actors, isAlly, shown) {
    for (const [mat, hex] of [[this.enemy, s.colorHidden], [this.ally, s.colorAlly]]) {
      mat.uniforms.tint.value.setStyle(hex, this.THREE.LinearSRGBColorSpace); // raw values, as the game's own shaders write
      mat.uniforms.opacity.value = s.wallOpacity / 100;
    }
    this.rescan -= dt;
    const scan = this.rescan <= 0;
    if (scan) this.rescan = RESCAN;
    const live = new Set();
    for (const a of actors) {
      if (!a.visualRoot) continue;
      live.add(a);
      const on = shown(a);
      if (on && (scan || !this.bodies.has(a))) this.scan(a, isAlly(a) ? this.ally : this.enemy);
      for (const { ghost } of this.bodies.get(a)?.values() ?? []) ghost.visible = on;
    }
    for (const a of [...this.bodies.keys()]) if (!live.has(a)) this.drop(a);
  }

  scan(a, material) {
    const { THREE } = this;
    let parts = this.bodies.get(a);
    if (!parts) this.bodies.set(a, (parts = new Map()));
    const seen = new Set();
    a.visualRoot.traverse((o) => { if (o.isMesh && !o.userData.espAim && !o.userData.fx) seen.add(o); });
    for (const [mesh, p] of parts) if (!seen.has(mesh)) { this.restore(mesh, p); parts.delete(mesh); }
    for (const mesh of seen) {
      if (parts.has(mesh)) continue;
      const ghost = mesh.isSkinnedMesh ? new THREE.SkinnedMesh(mesh.geometry, material) : new THREE.Mesh(mesh.geometry, material);
      if (mesh.isSkinnedMesh) {
        ghost.bindMode = mesh.bindMode;
        ghost.bind(mesh.skeleton, mesh.bindMatrix);
      }
      ghost.name = "esp_aim_wall";
      ghost.userData.espAim = true;
      ghost.frustumCulled = false; // its mesh is culled for the shadows too; a body is cheap
      ghost.renderOrder = ORDER;
      parts.set(mesh, { ghost, order: mesh.renderOrder });
      mesh.renderOrder = BODY_ORDER;
      mesh.add(ghost);
    }
  }

  restore(mesh, { ghost, order }) {
    ghost.removeFromParent();
    mesh.renderOrder = order;
  }

  drop(a) {
    for (const [mesh, p] of this.bodies.get(a) ?? []) this.restore(mesh, p);
    this.bodies.delete(a);
  }

  dispose() {
    for (const a of [...this.bodies.keys()]) this.drop(a);
    this.enemy.dispose();
    this.ally.dispose();
  }
}

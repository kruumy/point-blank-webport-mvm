import * as THREE from "three";
import { QUAD_VS } from "./post";

/** [RECRIADO] theater ambient occlusion: the i3 renderer has none */
export interface LookFxParams {
  /** 0 = off; radius in metres */
  aoStrength: number; aoRadius: number;
  /** smoothing passes of the AO's surface normal over soft triangle edges (creases kept), 0..AO_SMOOTH_MAX; 0 = each triangle's own */
  aoSmooth: number;
}

export const LOOK_FX_DEFAULT: LookFxParams = { aoStrength: 0, aoRadius: 0.6, aoSmooth: 2 };

export const AO_SMOOTH_MAX = 4;

export const aoOn = (p: LookFxParams): boolean => p.aoStrength > 0;

/** [RECRIADO] view-space positions and face normals rebuilt from a depth; the includer declares `uniform mat4 projInv;` and
 * `float rawDepth(vec2 uv)`. The normals match the depth exactly (alpha-tested leaves too), facing the camera */
export const VIEW_GLSL = /* glsl */ `
vec3 viewPos(vec2 uv) {
  vec4 p = projInv * vec4(vec3(uv, rawDepth(uv)) * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
// of the two neighbours, the one on the same surface: across a depth edge the other would bend the normal (off the frame,
// the clamped one is the pixel itself: no step)
vec3 side(vec3 c, vec2 uv, vec2 d) {
  vec3 a = viewPos(uv + d) - c, b = c - viewPos(uv - d);
  return abs(a.z) < abs(b.z) && dot(a, a) > 0.0 || dot(b, b) == 0.0 ? a : b;
}
vec3 viewNormal(vec2 uv, vec2 texel) {
  vec3 c = viewPos(uv);
  return normalize(cross(side(c, uv, vec2(texel.x, 0.0)), side(c, uv, vec2(0.0, texel.y))));
}`;

// the frame's depth, read nearest: positions are taken on texel centres, or a uv between texels would pair with a
// neighbour's depth (off a surface seen at an angle). Normals are kept as bytes, 0.5 + N / 2, alpha 0 off the world
const DEPTH = /* glsl */ `
uniform sampler2D tDepth;
uniform mat4 projInv;
uniform vec2 texel;
varying vec2 vUv;
float rawDepth(vec2 uv) { return texture2D(tDepth, uv).x; }
${VIEW_GLSL}
vec2 texelAt(vec2 uv) { return (floor(uv / texel) + 0.5) * texel; }
bool onFrame(vec2 uv) { return uv == clamp(uv, 0.0, 1.0); }
vec4 normalAt(sampler2D t, vec2 uv) { vec4 n = texture2D(t, uv); return vec4(n.xyz * 2.0 - 1.0, n.a); }`;

// each pixel's face normal (VIEW_GLSL: the nearer neighbour each way, so an outline does not bend it)
const FACE_FS = /* glsl */ `
${DEPTH}
void main() {
  gl_FragColor = rawDepth(vUv) >= 1.0 ? vec4(0.0) : vec4(viewNormal(vUv, texel) * 0.5 + 0.5, 1.0);
}`;

// smoothed normals, as a mesh's smoothing does: the average of the normals around the pixel (half the AO radius) that turn
// less than ~25-45 degrees from its own, so soft facets blend and creases (a wall on the floor) keep their own. One pass
// still steps at a triangle's edge (the weights are against the face normal there); each further pass weighs against
// normals already nearer smooth. The same disk at every pixel (turned by `turn` each pass): a per-pixel turn would leave
// noise in the normals that the AO's blur does not take out
const SMOOTH_N = 12;
const SMOOTH_FS = /* glsl */ `
${DEPTH}
uniform sampler2D tNormal;
uniform float radius, turn;
uniform vec2 radiusUv;
void main() {
  vec4 c = normalAt(tNormal, vUv);
  if (c.a == 0.0) { gl_FragColor = vec4(0.0); return; }
  vec3 P = viewPos(vUv), S = c.xyz * 1e-3;
  vec2 r = radiusUv / -P.z * 0.5;
  for (int i = 0; i < ${SMOOTH_N}; i++) {
    float t = (float(i) + 0.5) / ${SMOOTH_N}.0, a = float(i) * 2.39996323 + turn;
    vec2 uv = texelAt(vUv + vec2(cos(a), sin(a)) * r * sqrt(t));
    if (!onFrame(uv)) continue;
    vec4 n = normalAt(tNormal, uv);
    S += n.xyz * n.a * smoothstep(0.7, 0.9, dot(n.xyz, c.xyz)) * clamp(2.0 - length(viewPos(uv) - P) / radius, 0.0, 1.0);
  }
  gl_FragColor = vec4(normalize(S) * 0.5 + 0.5, 1.0);
}`;

// Alchemy-style AO from the depth alone: a disk of samples around the pixel, each occluding by how far it rises above the
// surface (the face normal, or the smoothed one: the face normal shades a low-poly model triangle by triangle). Samples
// off the frame are left out: its clamped edge reads as a wall
const AO_N = 16;
const AO_FS = /* glsl */ `
${DEPTH}
uniform sampler2D tNormal;
uniform float radius;
uniform vec2 radiusUv;
void main() {
  if (rawDepth(vUv) >= 1.0) { gl_FragColor = vec4(1.0); return; }
  vec3 P = viewPos(vUv), N = normalize(normalAt(tNormal, vUv).xyz);
  vec2 r = radiusUv / -P.z;
  float spin = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853, occ = 0.0, n = 0.0;
  for (int i = 0; i < ${AO_N}; i++) {
    float t = (float(i) + 0.5) / ${AO_N}.0, a = float(i) * 2.39996323 + spin;
    vec2 uv = texelAt(vUv + vec2(cos(a), sin(a)) * r * sqrt(t));
    if (!onFrame(uv)) continue;
    n += 1.0;
    vec3 v = viewPos(uv) - P;
    float d2 = dot(v, v);
    occ += max(dot(v, N) - 0.02 * -P.z, 0.0) / (d2 + 0.01) * step(d2, radius * radius * 4.0);
  }
  gl_FragColor = vec4(vec3(max(1.0 - 2.0 * radius * occ / max(n, 1.0), 0.0)), 1.0);
}`;

// depth-aware 4x4 blur of the AO (its noise is a 4x4 pattern), multiplied into the colour under its fog: tLit is the frame with
// the fog black, so colour - lit is the fog's own share, which the AO leaves alone
const AO_APPLY_FS = /* glsl */ `
#include <packing>
uniform sampler2D tColor, tLit, tAo, tDepth;
uniform vec2 texel;
uniform float near, far, strength;
varying vec2 vUv;
float viewZ(vec2 uv) { return -perspectiveDepthToViewZ(texture2D(tDepth, uv).x, near, far); }
void main() {
  float z = viewZ(vUv), sum = 0.0, w = 0.0;
  for (int x = -2; x < 2; x++) for (int y = -2; y < 2; y++) {
    vec2 uv = vUv + (vec2(x, y) + 0.5) * texel;
    float k = 1.0 / (1e-3 + abs(viewZ(uv) - z) / z);
    sum += texture2D(tAo, uv).x * k;
    w += k;
  }
  vec4 c = texture2D(tColor, vUv);
  vec3 lit = texture2D(tLit, vUv).rgb;
  gl_FragColor = vec4(max(c.rgb - lit, 0.0) + lit * mix(1.0, sum / w, strength), c.a);
}`;

const quadMat = (fs: string, uniforms: Record<string, THREE.IUniform>) =>
  new THREE.ShaderMaterial({ vertexShader: QUAD_VS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false });
const plainTarget = () => new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
const normalTarget = () => new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
const depthUniforms = (): Record<string, THREE.IUniform> => ({ tDepth: { value: null }, projInv: { value: new THREE.Matrix4() }, texel: { value: new THREE.Vector2() } });

export class LookFx {
  private readonly faceMat = quadMat(FACE_FS, depthUniforms());
  private readonly smoothMat = quadMat(SMOOTH_FS, { ...depthUniforms(), tNormal: { value: null }, radius: { value: 1 }, turn: { value: 0 }, radiusUv: { value: new THREE.Vector2() } });
  private readonly aoMat = quadMat(AO_FS, { ...depthUniforms(), tNormal: { value: null }, radius: { value: 1 }, radiusUv: { value: new THREE.Vector2() } });
  private readonly aoApply = quadMat(AO_APPLY_FS, { tColor: { value: null }, tLit: { value: null }, tAo: { value: null }, tDepth: { value: null }, texel: { value: new THREE.Vector2() }, near: { value: 0.1 }, far: { value: 1000 }, strength: { value: 1 } });
  private readonly aoRt = plainTarget();
  // view-space normals (face, then smoothed back and forth): bytes (DEPTH), read nearest like the depth
  private readonly normalRts = [normalTarget(), normalTarget()];
  private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private readonly cam = new THREE.OrthographicCamera();

  constructor(private readonly r: THREE.WebGLRenderer) {
    this.quad.frustumCulled = false;
  }

  private draw(m: THREE.Material, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = m;
    this.r.setRenderTarget(target);
    this.r.render(this.quad, this.cam);
  }

  /** `color` with ambient occlusion from `depth` under its fog (`lit`: the same frame with the fog black), into `target` (same size as the frame) */
  ao(color: THREE.Texture, lit: THREE.Texture, depth: THREE.Texture, camera: THREE.PerspectiveCamera, p: LookFxParams, w: number, h: number, target: THREE.WebGLRenderTarget): void {
    const passes = THREE.MathUtils.clamp(Math.round(p.aoSmooth), 0, AO_SMOOTH_MAX); // a look file may hold any number
    let [from, to] = this.normalRts;
    for (const t of [this.aoRt, from, ...(passes ? [to] : [])]) if (t.width !== w || t.height !== h) t.setSize(w, h);
    const f = this.faceMat.uniforms, m = this.smoothMat.uniforms, a = this.aoMat.uniforms, b = this.aoApply.uniforms;
    const radius = Math.max(0.05, p.aoRadius); // a look file may hold any number: a negative radius would brighten
    const e = camera.projectionMatrix.elements;
    for (const u of [f, m, a]) { u.tDepth.value = depth; u.projInv.value.copy(camera.projectionMatrixInverse); u.texel.value.set(1 / w, 1 / h); }
    for (const u of [m, a]) { u.radius.value = radius; u.radiusUv.value.set(e[0], e[5]).multiplyScalar(radius * 0.5); } // the radius at 1 m, in uv
    this.draw(this.faceMat, from);
    for (let i = 0; i < passes; i++) {
      m.tNormal.value = from.texture; m.turn.value = i * 2.39996323; // each pass's disk turned from the last
      this.draw(this.smoothMat, to);
      [from, to] = [to, from];
    }
    a.tNormal.value = from.texture;
    this.draw(this.aoMat, this.aoRt);
    b.tColor.value = color; b.tLit.value = lit; b.tAo.value = this.aoRt.texture; b.tDepth.value = depth;
    b.texel.value.set(1 / w, 1 / h); b.near.value = camera.near; b.far.value = camera.far; b.strength.value = THREE.MathUtils.clamp(p.aoStrength, 0, 1);
    this.draw(this.aoApply, target);
  }

  dispose(): void {
    for (const m of [this.faceMat, this.smoothMat, this.aoMat, this.aoApply]) m.dispose();
    for (const t of [this.aoRt, ...this.normalRts]) t.dispose();
    this.quad.geometry.dispose();
  }
}

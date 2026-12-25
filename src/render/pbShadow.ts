import * as THREE from "three";
import { getSettings } from "../gameplay/settings";
import { LIT_TILES, pbLighting, pbSceneLights, pbUniforms as U } from "./pbLighting";
import { FX_LAYER } from "./layers";

// Shadow_Quality_Type -> map size: CGameFramework::setShadowQuality 0x51f510 / stage load 0x75b510
export const SHADOW_SIZES = [0, 512, 1024, 2048, 4096, 8192] as const; // 4 / 5: [RECRIADO] past the exe's top tier
/** [INFERIDO] the exe fits a LSPSM frustum (i3ShadowMap::CalcLSPSMShadowMatrix2) to the scene bound; an ortho box this big around the view stands in */
const HALF = 18; // 36 m box: 3.5 cm texels at 1024, 1.8 cm at 2048
const DEPTH = 160;
/** [RECRIADO] theater looks: the box's width in metres, and the world (lightmapped) meshes as casters too; the game keeps these */
export const SHADOW_BOX = 2 * HALF;
export const pbShadowLook = { box: SHADOW_BOX, world: false };
/** [INFERIDO] the shaders reach full shadow 0.01 of their depth range behind the caster: here a fixed distance in metres */
const SOFT_M = 0.12;
/** [INFERIDO] plus 1.5 texels of slope bias: a texel of the 4-tap filter on a sloped chara face otherwise shadows the face itself */
const BIAS_TEXELS = 1.5;
const LAYER = 30; // the pass's own layer bit, set on the casters for the draw only

const depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
const cam = new THREE.OrthographicCamera(-HALF, HALF, HALF, -HALF, 0, DEPTH);
cam.layers.set(LAYER);
const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
let rt: THREE.WebGLRenderTarget | null = null;
const _fwd = new THREE.Vector3(), _c = new THREE.Vector3(), _l = new THREE.Vector3(), _q = new THREE.Quaternion();
const _p = new THREE.Vector3(), _clear = new THREE.Color(), _box = new THREE.Box3(), _s = new THREE.Sphere();
const casters: THREE.Mesh[] = [], unhid: THREE.Object3D[] = [], swapped: THREE.Material[][] = [];
const alphaDepth = new WeakMap<THREE.Material, THREE.Material>();

/** the alpha a caster is cut at (<= 0: none); blended world surfaces only cast where they are mostly solid, so glass lets the light through */
function casterCut(m: THREE.Material): number {
  const u = (m as THREE.ShaderMaterial).uniforms, cut = ((u ? u.alphaTest?.value : m.alphaTest) as number | undefined) ?? -1;
  return m.userData.pbWorld && m.transparent && cut > 0 ? Math.max(cut, 0.5) : cut;
}

/** a depth material keeping the caster's alpha cut (hair cards, mesh gear); null = a fading caster, which drops no shadow */
function depthFor(m: THREE.Material): THREE.Material | null {
  if (m.transparent && m.opacity < 0.5) return null;
  if (m.userData.pbWorld && !m.depthWrite) return null; // blended world surfaces (glass) let the sun through
  const u = (m as THREE.ShaderMaterial).uniforms;
  const map = (u ? u.map?.value : (m as THREE.MeshStandardMaterial).map) as THREE.Texture | null | undefined;
  const cut = casterCut(m);
  const arr = u?.mapArr?.value as THREE.Texture | undefined;
  if (!(map || arr) || !(cut > 0)) return depthMat;
  let d = alphaDepth.get(m);
  if (!d) alphaDepth.set(m, (d = arr ? arrayDepth(arr, cut) : new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide, map, alphaTest: cut })));
  return d;
}

/** the alpha cut of a merged world material (render/mapMerge.ts): its diffuse is a texture array layer per vertex */
function arrayDepth(mapArr: THREE.Texture, alphaTest: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { mapArr: { value: mapArr }, alphaTest: { value: alphaTest } },
    vertexShader: "attribute vec2 pbLayer; varying vec2 vUv; varying float vLayer; void main() { vUv = uv; vLayer = pbLayer.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `#include <packing>
uniform sampler2DArray mapArr; uniform float alphaTest; varying vec2 vUv; varying float vLayer;
void main() { if (texture(mapArr, vec3(vUv, vLayer)).a <= alphaTest) discard; gl_FragColor = packDepthToRGBA(gl_FragCoord.z); }`,
  });
}

const isWorld = (o: THREE.Mesh) => [o.material].flat().some((m) => m.userData.pbWorld);

/** the casters under `o`; hidden shadow-only bodies (charModel makeShadowOnly) count, other hidden subtrees do not */
function collect(o: THREE.Object3D): void {
  if (!o.visible && !o.userData.shadowOnly) return;
  if ((o as THREE.Mesh).isMesh && (o.castShadow || (pbShadowLook.world && isWorld(o as THREE.Mesh)))) casters.push(o as THREE.Mesh);
  for (const c of o.children) collect(c);
}

/** Renders the shadow map for this frame from `view` (before the frame's own render); off = the shaders skip it. */
// true when it drew: its render already updated the world matrices the frame's own render needs (withMatricesDone)
export function renderPbShadows(r: THREE.WebGLRenderer, scene: THREE.Scene, view: THREE.Camera): boolean {
  const lit = renderSceneLightShadows(r, scene);
  return renderSunShadows(r, scene, view) || lit;
}

function renderSunShadows(r: THREE.WebGLRenderer, scene: THREE.Scene, view: THREE.Camera): boolean {
  const half = pbShadowLook.box / 2, depth = Math.max(DEPTH, half * 3); // a wider box: a taller reach toward the sun too
  // a wider box gets twice the texels, up to the top tier's map (past it a 16k RGBA map is 1 GB) and as far as the GPU goes
  const base = SHADOW_SIZES[getSettings().shadowQuality] ?? 0;
  const size = Math.min(base * (half > HALF ? 2 : 1), SHADOW_SIZES[SHADOW_SIZES.length - 1], r.capabilities.maxTextureSize);
  if (!size || !pbLighting()?.light || U.pbLightDir.value.y <= 0) { U.pbShadowOn.value = 0; return false; }
  if (rt?.width !== size) {
    rt?.dispose();
    rt = new THREE.WebGLRenderTarget(size, size, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  }
  // the box centre half a box ahead of the eye, snapped to whole texels in light space (no crawl while the view moves)
  view.getWorldDirection(_fwd).setY(0);
  if (_fwd.lengthSq() > 1e-6) _fwd.normalize();
  view.getWorldPosition(_c).addScaledVector(_fwd, half * 0.5);
  casters.length = unhid.length = swapped.length = 0;
  collect(scene);
  _l.copy(U.pbLightDir.value).normalize();
  // world casters (theater looks): the camera goes as far toward the sun as the farthest of them, so a tall building outside the box still shadows it
  let toward = depth * 0.5;
  if (pbShadowLook.world) {
    _box.makeEmpty();
    for (const o of casters) if (isWorld(o)) _box.expandByObject(o);
    if (!_box.isEmpty()) toward = Math.max(toward, _box.getBoundingSphere(_s).center.sub(_c).dot(_l) + _s.radius);
  }
  const far = toward + depth * 0.5;
  if (cam.right !== half || cam.far !== far) {
    cam.left = cam.bottom = -half;
    cam.right = cam.top = half;
    cam.far = far;
    cam.updateProjectionMatrix();
  }
  cam.position.copy(_c).addScaledVector(_l, toward);
  cam.up.set(0, Math.abs(_l.y) > 0.99 ? 0 : 1, Math.abs(_l.y) > 0.99 ? 1 : 0); // a sun straight overhead has no "up"
  cam.lookAt(_c);
  cam.updateMatrixWorld();
  const texel = (2 * half) / size;
  _q.copy(cam.quaternion).invert();
  const p = _p.copy(cam.position).applyQuaternion(_q);
  p.x = Math.round(p.x / texel) * texel;
  p.y = Math.round(p.y / texel) * texel;
  cam.position.copy(p.applyQuaternion(cam.quaternion));
  cam.updateMatrixWorld();

  for (let i = casters.length - 1; i >= 0; i--) {
    const o = casters[i], mats = Array.isArray(o.material) ? o.material : [o.material], depth = mats.map(depthFor);
    if (depth.includes(null)) { casters.splice(i, 1); continue; }
    swapped.push(mats);
    o.material = Array.isArray(o.material) ? (depth as THREE.Material[]) : depth[0]!;
    o.layers.enable(LAYER);
    if (!o.visible) { o.visible = true; unhid.push(o); }
  }
  swapped.reverse(); // filled from the end: same order as casters now
  const prevTarget = r.getRenderTarget(), prevBg = scene.background, prevFog = scene.fog;
  const prevClear = r.getClearColor(_clear), prevAlpha = r.getClearAlpha(), prevAuto = r.autoClear;
  try {
    scene.background = null;
    scene.fog = null;
    r.setRenderTarget(rt);
    r.setClearColor(0xffffff, 1); // packed depth 1 = nothing in front
    r.autoClear = true;
    r.render(scene, cam);
  } finally {
    casters.forEach((o, i) => { o.layers.disable(LAYER); o.material = Array.isArray(o.material) ? swapped[i] : swapped[i][0]; });
    for (const o of unhid) o.visible = false;
    scene.background = prevBg;
    scene.fog = prevFog;
    r.setClearColor(prevClear, prevAlpha);
    r.autoClear = prevAuto;
    r.setRenderTarget(prevTarget);
  }
  U.pbShadowMap.value = rt.texture;
  U.pbShadowMatrix.value.multiplyMatrices(bias, cam.projectionMatrix).multiply(cam.matrixWorldInverse);
  U.pbShadowFactor.value.set(size, 1 / size, far / SOFT_M, 1 + (BIAS_TEXELS * texel) / SOFT_M);
  U.pbShadowOn.value = 1;
  return true;
}

/** runs `draw` without three's per-render world-matrix pass when `done`: the shadow render already made one this frame */
export function withMatricesDone(scene: THREE.Scene, done: boolean, draw: () => void): void {
  if (!done) { draw(); return; }
  scene.matrixWorldAutoUpdate = false;
  try { draw(); } finally { scene.matrixWorldAutoUpdate = true; }
}

/** the match is over: the lobby's PB shaders must not read a stale map */
export function disposePbShadows(): void {
  U.pbShadowOn.value = 0;
  U.pbShadowMap.value = null;
  rt?.dispose();
  rt = null;
  U.pbLitShadowMap.value = null;
  litRt?.dispose();
  litRt = null;
}

// ---- theater scene lights (pbLighting.ts setPbSceneLights) ----------------------------------------------------------
// [RECRIADO] an atlas of LIT_TILES tiles, each the distance from its light (/ its range, packed) of what it sees: a spot one tile through
// its cone, a point six, a cube face each. Every PB-shaded mesh casts (world, players, props), as the sun's look does with World casts on.

const LIT_ROW = 4;
/** a tile's px: 512, doubled per quality tier past High, as far as the GPU goes */
const litTile = (r: THREE.WebGLRenderer) => Math.min(512 << Math.max(0, getSettings().shadowQuality - 3), r.capabilities.maxTextureSize / LIT_ROW);
let litRt: THREE.WebGLRenderTarget | null = null;
const litCam = new THREE.PerspectiveCamera(90, 1, 0.05, 10);
litCam.layers.set(LAYER);
/** the light's place and 1 / range, shared by every distance material */
const litRef = { value: new THREE.Vector4() };
const litMats = new WeakMap<THREE.Material, THREE.Material>();
const LIT_FACES: [THREE.Vector3, THREE.Vector3][] = [[new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)], [new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0)],
  [new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)], [new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, -1)],
  [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)], [new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0)]];

const DIST_VS = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
#ifdef PB_ARRAY
attribute vec2 pbLayer;
varying float vLayer;
#endif
varying vec3 vW;
varying vec2 vUv;
void main() {
  vUv = uv;
  #ifdef PB_ARRAY
  vLayer = pbLayer.x;
  #endif
  #include <skinbase_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 w = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  w = instanceMatrix * w;
  #endif
  w = modelMatrix * w;
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const DIST_FS = /* glsl */ `
#include <packing>
uniform vec4 litRef;
uniform float alphaTest;
#ifdef PB_ARRAY
uniform sampler2DArray mapArr;
varying float vLayer;
#elif defined(PB_MAP)
uniform sampler2D map;
#endif
varying vec3 vW;
varying vec2 vUv;
void main() {
  #ifdef PB_ARRAY
  if (texture(mapArr, vec3(vUv, vLayer)).a <= alphaTest) discard;
  #elif defined(PB_MAP)
  if (texture2D(map, vUv).a <= alphaTest) discard;
  #endif
  gl_FragColor = packDepthToRGBA(clamp(length(vW - litRef.xyz) * litRef.w, 0.0, 0.999));
}`;

/** a caster's distance material, keeping its alpha cut; null: it lets the light through (fading, blended glass) */
function distFor(m: THREE.Material): THREE.Material | null {
  if (m.transparent && m.opacity < 0.5) return null;
  if (m.userData.pbWorld && !m.depthWrite) return null;
  let d = litMats.get(m);
  if (d) return d;
  const u = (m as THREE.ShaderMaterial).uniforms ?? {}, cut = casterCut(m), arr = cut > 0 ? (u.mapArr?.value as THREE.Texture | undefined) : undefined;
  const map = cut > 0 && !arr ? (u.map?.value as THREE.Texture | null | undefined) : undefined;
  d = new THREE.ShaderMaterial({ vertexShader: DIST_VS, fragmentShader: DIST_FS, side: THREE.DoubleSide, defines: arr ? { PB_ARRAY: "" } : map ? { PB_MAP: "" } : {},
    uniforms: { litRef, alphaTest: { value: cut }, ...(arr ? { mapArr: { value: arr } } : map ? { map: { value: map } } : {}) } });
  litMats.set(m, d);
  return d;
}

/** the visible PB-shaded meshes, and the shadow-only bodies (charModel makeShadowOnly) */
function collectLit(o: THREE.Object3D, out: THREE.Mesh[]): void {
  if ((!o.visible && !o.userData.shadowOnly) || o.layers.isEnabled(FX_LAYER)) return;
  const m = o as THREE.Mesh;
  if (m.isMesh && [m.material].flat().every((x) => x.userData.pb)) out.push(m);
  for (const c of o.children) collectLit(c, out);
}

/** each lit shadow's tiles, drawn this frame; false when there was none to draw */
function renderSceneLightShadows(r: THREE.WebGLRenderer, scene: THREE.Scene): boolean {
  const lights = pbSceneLights();
  let tile = 0;
  const want = lights.map((l) => { const n = l.cone > 0 ? 1 : 6; if (!l.shadow || tile + n > LIT_TILES) return -1; tile += n; return tile - n; });
  if (!tile) return false;
  const LIT_TILE = litTile(r), size = LIT_TILE * LIT_ROW;
  if (litRt?.width !== size) {
    litRt?.dispose();
    litRt = new THREE.WebGLRenderTarget(size, size, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  }
  const meshes: THREE.Mesh[] = [];
  collectLit(scene, meshes);
  const mats = meshes.map((o) => o.material), dist = mats.map((m) => [m].flat().map(distFor));
  const unhid: THREE.Object3D[] = [];
  meshes.forEach((o, i) => {
    if (dist[i].includes(null)) return;
    o.material = Array.isArray(o.material) ? (dist[i] as THREE.Material[]) : dist[i][0]!;
    o.layers.enable(LAYER);
    if (!o.visible) { o.visible = true; unhid.push(o); }
  });
  const prevTarget = r.getRenderTarget(), prevBg = scene.background, prevFog = scene.fog, prevAuto = r.autoClear;
  const prevClear = r.getClearColor(_clear), prevAlpha = r.getClearAlpha();
  try {
    scene.background = null;
    scene.fog = null;
    r.autoClear = false;
    r.setClearColor(0xffffff, 1); // packed 1: nothing within the range
    lights.forEach((l, i) => {
      const t0 = want[i];
      if (t0 < 0) return;
      litRef.value.set(l.pos.x, l.pos.y, l.pos.z, 1 / Math.max(0.05, l.range));
      U.pbLitCone.value[i].w = t0;
      const faces: readonly (readonly [THREE.Vector3, THREE.Vector3])[] = l.cone > 0 ? [[l.dir, Math.abs(l.dir.y) > 0.99 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0)] as const] : LIT_FACES;
      litCam.fov = l.cone > 0 ? Math.min(170, THREE.MathUtils.radToDeg(l.cone) * 2 + 4) : 90;
      litCam.far = Math.max(0.1, l.range);
      litCam.updateProjectionMatrix();
      faces.forEach(([dir, up], f) => {
        const k = t0 + f, x = (k % LIT_ROW) * LIT_TILE, y = Math.floor(k / LIT_ROW) * LIT_TILE;
        litCam.position.copy(l.pos);
        litCam.up.copy(up);
        litCam.lookAt(_p.copy(l.pos).add(dir));
        litCam.updateMatrixWorld();
        litRt!.viewport.set(x, y, LIT_TILE, LIT_TILE);
        litRt!.scissor.set(x, y, LIT_TILE, LIT_TILE);
        litRt!.scissorTest = true;
        r.setRenderTarget(litRt);
        r.clear();
        r.render(scene, litCam);
        // world -> the tile's uv: clip space onto its square of the atlas
        const h = 0.5 / LIT_ROW;
        U.pbLitShadowMat.value[k].set(h, 0, 0, (k % LIT_ROW) / LIT_ROW + h, 0, h, 0, Math.floor(k / LIT_ROW) / LIT_ROW + h, 0, 0, 1, 0, 0, 0, 0, 1)
          .multiply(litCam.projectionMatrix).multiply(litCam.matrixWorldInverse);
      });
    });
  } finally {
    meshes.forEach((o, i) => { o.layers.disable(LAYER); o.material = mats[i]; });
    for (const o of unhid) o.visible = false;
    litRt.scissorTest = false;
    scene.background = prevBg;
    scene.fog = prevFog;
    r.setClearColor(prevClear, prevAlpha);
    r.autoClear = prevAuto;
    r.setRenderTarget(prevTarget);
  }
  U.pbLitShadowMap.value = litRt.texture;
  U.pbLitShadowInfo.value.set(1 / size, LIT_ROW);
  return true;
}

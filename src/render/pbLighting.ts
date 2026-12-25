import * as THREE from "three";
import { getSettings, onSettings } from "../gameplay/settings";
import { loadCubeDds, loadDetailTexture } from "./compressedTex";

/**
 * Point Blank / i3Engine lighting, reproduced from the original compiled DX9 shaders (Shader/DefaultSHGL and the
 * driver cache Shader/Cache.i3GL of the 2017 client, disassembled with D3DXDisassembleShader) and from the clean
 * 2017 DLLs/exe that feed their constants. Full derivation + provenance of every number: 
 *
 * DX9 renders in gamma space: textures are sampled raw (no sRGB decode), the maths runs on those values and the
 * result is written raw to the back buffer. The ShaderMaterials here do exactly that: their textures are switched
 * to NoColorSpace and the fragment shaders skip three's output colour-space conversion and tone mapping.
 *
 *  world  (Phong_DLX_Dir_, ps_2_0 in Cache.i3GL / ps_1_1 in DefaultSHGL, identical maths):
 *           rgb = 2 * D * L * (1 + 0.3 * (L + D))          D = g_texDiffuse, L = g_texLux (uv1)
 *           a   = D.a * g_vLightDiffuse0.a
 *  chara  (Phong_D_Dir_, ps_2_x):  N, L (= g_vLightDir0, towards the light), R = 2(N.L)N - L, V = eye - P
 *           ndl  = sat(N.L);  spec = pow(sat(R.V), g_vLightSpecular0.w) * g_vLightSpecular0.rgb
 *           rgb  = D * g_vAmbient + g_vLightDiffuse0.rgb * ndl * (D * (1 + 0.3 * (D + ndl)) + spec)
 *           a    = D.a * g_vLightDiffuse0.a
 *         g_vLightDiffuse0  = light.diffuse * material.diffuse (material.diffuse.rgb = light-volume colour)
 *         g_vLightSpecular0 = light.specular * material.specular, .w = material.shininess
 *  fog    fixed-function D3D table fog (i3GfxDx i3RenderContext::SetFog*: D3DRS_FOGENABLE / FOGTABLEMODE / FOGSTART / FOGEND /
 *         FOGDENSITY), applied after the shader by view depth. i3World::CreateFogAttr puts fog 0 on the world root and fog 1 on the
 *         sky root. Map objects take the world fog. [INFERIDO] none on the chara layer root (i3FogEnableAttr defaults off); the
 *         EffectRoot sets it off (CGameFramework::OnCreate 0x51dfc0).
 */

export interface PbFog {
  index: number;
  target: string;
  enable: boolean;
  mode: number; // D3DFOGMODE: 1 EXP, 2 EXP2, 3 LINEAR
  color: number[]; // I3COLOR 0..255
  density: number;
  near: number;
  far: number;
}

export interface PbLightingJson {
  map: string;
  ambient: [number, number, number];
  defaultDiffuse: [number, number, number];
  camFar: number | null;
  light: { diffuse: number[]; specular: number[]; dirToLight: [number, number, number] } | null;
  fog: PbFog[];
  worldMaterials: { diffuse: number[]; specular: number[]; shininess: number }[];
  lightVolume: { positions: number[]; tris: number[]; colors: number[] } | null;
  /** reflection cubemap next to lighting.json (pb-extract-tools export-env-ref.mjs); absent = the map has none */
  envRef?: string;
}

/** [RECRIADO] theater looks: the surfaces' look, by index (pbMatMode): the game's own, plain colour, studio-lit colour, texture only */
export const MAT_MODES = ["Game", "Clay", "Matcap", "Unlit"] as const;
export type MatMode = 0 | 1 | 2 | 3;

// ---- shared engine constants (one set per loaded map) --------------------------------------------------------------

/** [RECRIADO] theater scene lights a draw sums, and shadow tiles in their atlas (pbShadow.ts: a spot takes one, a point six) */
export const LIT_MAX = 8, LIT_TILES = 12;
const U = {
  pbAmbient: { value: new THREE.Vector3(1, 1, 1) }, // [RECRIADO] neutral until lighting.json is loaded
  pbLightDir: { value: new THREE.Vector3(0, 1, 0) },
  pbLightDiffuse: { value: new THREE.Vector4(0, 0, 0, 1) },
  pbLightSpecular: { value: new THREE.Vector4(0, 0, 0, 1) },
  // Gráficos tab [RECRIADO]: one gate per effect of the chara shader (live)
  pbNormalOn: { value: getSettings().normalMap ? 1 : 0 },
  pbSpecOn: { value: getSettings().specularMap ? 1 : 0 },
  pbReflectOn: { value: getSettings().reflection ? 1 : 0 }, // reflection x mask + emissive
  pbRimOn: { value: getSettings().rimLight ? 1 : 0 },
  pbIblOn: { value: getSettings().ibl ? 1 : 0 },
  pbEnvMap: { value: null as THREE.Texture | null }, // g_texReflect: <Map>_Ref.dds cubemap of the loaded map (only with reflection / ibl)
  pbHasEnv: { value: 0 },
  pbEnvAvg: { value: Array.from({ length: 6 }, () => new THREE.Vector3()) }, // mean rgb of the 6 cube faces (+X -X +Y -Y +Z -Z): IBL diffuse
  pbFogMode: { value: 0 }, // 0 = off
  pbFogColor: { value: new THREE.Vector3(1, 1, 1) },
  pbFogParams: { value: new THREE.Vector3(1, 1000, 1) }, // near, far, density
  pbSkyFogMode: { value: 0 }, // the sky root's own fog (lighting.json fog index 1)
  pbSkyFogColor: { value: new THREE.Vector3(1, 1, 1) },
  pbSkyFogParams: { value: new THREE.Vector3(1, 1000, 1) },
  pbFogPlayers: { value: 0 }, // [RECRIADO] theater looks: the world fog on the players too (vanilla: none)
  pbFogHeight: { value: new THREE.Vector3(0, 0, 10) }, // [RECRIADO] theater looks: on, top (world y), fade (m above the top)
  pbLuxLit: { value: new THREE.Vector3(1, 1, 1) }, // [RECRIADO] theater looks: lightmap colour in its lit (sun) parts
  pbLuxShade: { value: new THREE.Vector3(1, 1, 1) }, // [RECRIADO] theater looks: lightmap colour in its shaded parts
  // DirSHM_ (g_texShadow0 / g_mShadowMap0 / g_vShadowMapFactor0): filled by render/pbShadow.ts while a shadow map is live
  pbShadowOn: { value: 0 },
  pbShadowMap: { value: null as THREE.Texture | null },
  pbShadowMatrix: { value: new THREE.Matrix4() },
  pbShadowFactor: { value: new THREE.Vector4(1024, 1 / 1024, 100, 1) }, // size, 1 / size, depth scale and offset of the soft compare
  // _Point (g_vLightPos1 / g_vLightDiffuse1 / g_vLightFactor1): the muzzle i3Lights (tickPbPointLights)
  pbPointCount: { value: 0 },
  pbPointPos: { value: Array.from({ length: 4 }, () => new THREE.Vector3()) },
  pbPointColor: { value: Array.from({ length: 4 }, () => new THREE.Vector3()) },
  pbPointFactor: { value: [0, 0, 0, 0] },
  // [RECRIADO] theater scene lights (setPbSceneLights): point and spot lights the i3 shaders never had, with shadows (pbShadow.ts)
  pbLitCount: { value: 0 },
  pbLitPos: { value: Array.from({ length: LIT_MAX }, () => new THREE.Vector3()) },
  pbLitDir: { value: Array.from({ length: LIT_MAX }, () => new THREE.Vector3(0, -1, 0)) },
  pbLitColor: { value: Array.from({ length: LIT_MAX }, () => new THREE.Vector3()) },
  pbLitCone: { value: Array.from({ length: LIT_MAX }, () => new THREE.Vector4(0, -2, 1, -1)) }, // 1 / range, cos outer (-2: a point), 1 / (cos inner - cos outer), first shadow tile (-1 none)
  pbLitShadowMap: { value: null as THREE.Texture | null },
  pbLitShadowMat: { value: Array.from({ length: LIT_TILES }, () => new THREE.Matrix4()) },
  pbLitShadowInfo: { value: new THREE.Vector2(1, 1) }, // 1 / atlas size, tiles a row
  pbMatMode: { value: 0 as MatMode }, // [RECRIADO] theater looks: the surfaces' look (MAT_PARS)
  pbMatColor: { value: new THREE.Vector3(0.7, 0.7, 0.7) }, // [RECRIADO] theater looks: the clay / matcap colour
  pbBaked: { value: 1 }, // [RECRIADO] theater looks: 1 = the world lit by its lightmaps, 0 = by the sun and pbAmbient alone (WORLD_DYN)
  pbShadowSoft: { value: 0 }, // [RECRIADO] theater looks: extra shadow blur, in shadow map texels
};
/** [RECRIADO] the live engine constants, for the theater looks (src/mvm/looks.ts) */
export const pbUniforms = U;

// Materials with N/S/R/E maps still to fetch (url in userData.pbNormalUrl / pbSpecUrl / pbRefUrl / pbEmissiveUrl, set by compressedTex
// DetailMapsExt). Cleared on material dispose.
const detailPending = new Set<THREE.ShaderMaterial>();
const detailAsked = new WeakMap<THREE.ShaderMaterial, Set<string>>(); // uniform names already requested per material

/** Fetches only the maps an enabled effect needs (once per map; N: normalMap, S: specularMap or ibl, R/E: reflection). */
function loadDetail(m: THREE.ShaderMaterial): void {
  const s = getSettings();
  let asked = detailAsked.get(m);
  if (!asked) detailAsked.set(m, (asked = new Set()));
  const get = (want: boolean, url: unknown, tex: string, has: string): void => {
    if (!want || typeof url !== "string" || asked.has(tex)) return;
    asked.add(tex);
    void loadDetailTexture(url).then((t) => {
      if (!t) return;
      m.uniforms[tex].value = t;
      m.uniforms[has].value = 1;
    });
  };
  get(s.normalMap, m.userData.pbNormalUrl, "normalMap", "hasNormal");
  get(s.specularMap || s.ibl, m.userData.pbSpecUrl, "specMap", "hasSpec");
  get(s.reflection, m.userData.pbRefUrl, "refMap", "hasRef");
  get(s.reflection, m.userData.pbEmissiveUrl, "emissiveMap", "hasEmissive");
}

// Reflection cubemap of the current map (lighting.json): fetched only while Reflexo or IBL is on, once per map.
let envUrl: string | null = null;
let envLoaded: string | null = null;

function loadEnv(): void {
  const url = envUrl;
  const s = getSettings();
  if (!url || url === envLoaded || !(s.reflection || s.ibl)) return;
  envLoaded = url;
  void loadCubeDds(url).then((e) => {
    if (url !== envUrl) return e?.tex.dispose(); // another map loaded meanwhile
    U.pbEnvMap.value = e?.tex ?? null;
    U.pbHasEnv.value = e ? 1 : 0;
    if (e) for (let i = 0; i < 6; i++) U.pbEnvAvg.value[i].fromArray(e.avg, i * 3);
  });
}

function clearEnv(url: string | null): void {
  envUrl = url;
  envLoaded = null;
  U.pbEnvMap.value?.dispose();
  U.pbEnvMap.value = null;
  U.pbHasEnv.value = 0;
  loadEnv();
}

onSettings((s) => {
  U.pbNormalOn.value = s.normalMap ? 1 : 0;
  U.pbSpecOn.value = s.specularMap ? 1 : 0;
  U.pbReflectOn.value = s.reflection ? 1 : 0;
  U.pbRimOn.value = s.rimLight ? 1 : 0;
  U.pbIblOn.value = s.ibl ? 1 : 0;
  for (const r of detailPending) loadDetail(r);
  loadEnv();
});

let current: PbLightingJson | null = null;
let defaultDiffuse = new THREE.Vector3(0.588, 0.588, 0.588); // i3MaterialAttr default of the chara packs until loaded
const viewers = new Set<PbMtl>();

/** The lighting.json currently applied (null = none / not loaded). */
export function pbLighting(): PbLightingJson | null {
  return current;
}

/** Maps with no lighting.json: no Stage.pef entry in PBCross (pb-extract-tools export-lighting.mjs skips them), so no fetch/404. */
const NO_LIGHTING = new Set(["deadtown"]);

/** Loads public/assets/maps/<map>/lighting.json and makes it the active lighting. Resolves null when missing. */
export async function loadPbLighting(url: string): Promise<PbLightingJson | null> {
  let j: PbLightingJson | null = null;
  const map = /\/maps\/([^/]+)\/lighting\.json$/.exec(url)?.[1];
  if (map && NO_LIGHTING.has(map)) {
    setPbLighting(null);
    clearEnv(null);
    return null;
  }
  try {
    const r = await fetch(url);
    const type = r.headers.get("content-type") ?? "";
    if (r.ok && !type.includes("text/html")) j = (await r.json()) as PbLightingJson;
  } catch {
    j = null;
  }
  setPbLighting(j);
  clearEnv(j?.envRef ? url.replace(/lighting.json$/, j.envRef) : null);
  return j;
}

export function setPbLighting(j: PbLightingJson | null): void {
  current = j;
  lightVolume = j?.lightVolume ? buildLightVolume(j.lightVolume) : null;
  if (!j) return;
  U.pbAmbient.value.fromArray(j.ambient);
  defaultDiffuse = new THREE.Vector3().fromArray(j.defaultDiffuse);
  if (j.light) {
    U.pbLightDir.value.fromArray(j.light.dirToLight).normalize();
    U.pbLightDiffuse.value.fromArray(j.light.diffuse);
    U.pbLightSpecular.value.fromArray(j.light.specular);
  } else {
    U.pbLightDiffuse.value.set(0, 0, 0, 1);
  }
  for (const [i, mode, color, params] of [[0, U.pbFogMode, U.pbFogColor, U.pbFogParams], [1, U.pbSkyFogMode, U.pbSkyFogColor, U.pbSkyFogParams]] as const) {
    const f = j.fog.find((x) => x.index === i);
    mode.value = f && f.enable ? f.mode : 0;
    if (!f) continue;
    color.value.set(f.color[0] / 255, f.color[1] / 255, f.color[2] / 255);
    params.value.set(f.near, f.far, f.density);
  }
  for (const m of viewers) m.reset();
}

/** Renderer / scene state matching the DX9 pipeline: no tone mapping, and no three fog: effects are not fogged (EffectRoot) */
export function configurePbRenderer(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.toneMappingExposure = 1;
  scene.fog = null;
}

/** [RECRIADO] `draw` with both fogs' colours black: what is left of each pixel after its fog (the theater's AO goes under the fog) */
export function withFogBlack(draw: () => void): void {
  const w = U.pbFogColor.value.clone(), s = U.pbSkyFogColor.value.clone();
  U.pbFogColor.value.set(0, 0, 0); U.pbSkyFogColor.value.set(0, 0, 0);
  try { draw(); } finally { U.pbFogColor.value.copy(w); U.pbSkyFogColor.value.copy(s); }
}

/** the table fog's kept fraction (1 = no fog) at view depth z, for D3DFOGMODE `mode` 1 EXP, 2 EXP2, 3 LINEAR (p: near, far,
 * density); with h.x the theater's height fog: full up to h.y (world y), thinning out over h.z m above it */
export const FOG_KEEP = /* glsl */ `
float pbFogKeep(int mode, vec3 p, float z, vec3 h, float y) {
  float f = mode == 3 ? (p.y - z) / max(p.y - p.x, 1e-3) : mode == 1 ? exp(-p.z * z) : exp(-(p.z * z) * (p.z * z));
  f = clamp(f, 0.0, 1.0);
  return h.x > 0.5 ? mix(1.0, f, clamp((h.y - y) / max(h.z, 1e-3) + 1.0, 0.0, 1.0)) : f;
}`;

/**
 * [RECRIADO] Plain three lights carrying the PB light values, for materials that are not ported to the PB shaders
 * yet (grenades, shells, effects, test level). They never touch the PB ShaderMaterials.
 */
export function createPbFallbackLights(): THREE.Object3D {
  const g = new THREE.Group();
  g.name = "pbFallbackLights";
  // three's Lambert BRDF divides by PI, hence intensity PI: diffuse * colour, like the PB terms D*ambient and D*light.
  const a = U.pbAmbient.value, d = U.pbLightDiffuse.value, dd = defaultDiffuse;
  g.add(new THREE.AmbientLight(new THREE.Color().setRGB(a.x, a.y, a.z, THREE.SRGBColorSpace), Math.PI));
  const sun = new THREE.DirectionalLight(new THREE.Color().setRGB(Math.min(1, d.x * dd.x), Math.min(1, d.y * dd.y), Math.min(1, d.z * dd.z), THREE.SRGBColorSpace), Math.PI);
  sun.position.copy(U.pbLightDir.value).multiplyScalar(50);
  g.add(sun);
  return g;
}

// ---- theater scene lights ---------------------------------------------------------------------------------------

/** [RECRIADO] a light the theater put in the scene: `cone` the spot's half angle (rad; 0 = a point), `blur` its soft edge (0-1),
 * `color` rgb x power; `shadow` asks pbShadow.ts for a shadow map (6 for a point, 1 for a spot) */
export interface PbSceneLight { pos: THREE.Vector3; dir: THREE.Vector3; color: THREE.Vector3; range: number; cone: number; blur: number; shadow: boolean }
let sceneLights: readonly PbSceneLight[] = [];

/** the theater's lights this frame (the first LIT_MAX); their shadow tiles come from the next renderPbShadows */
export function setPbSceneLights(list: readonly PbSceneLight[]): void {
  sceneLights = list.slice(0, LIT_MAX);
  U.pbLitCount.value = sceneLights.length;
  sceneLights.forEach((l, i) => {
    U.pbLitPos.value[i].copy(l.pos);
    U.pbLitDir.value[i].copy(l.dir).normalize();
    U.pbLitColor.value[i].copy(l.color);
    const outer = Math.cos(l.cone), inner = Math.cos(l.cone * (1 - Math.max(0.02, l.blur)));
    U.pbLitCone.value[i].set(1 / Math.max(0.05, l.range), l.cone > 0 ? outer : -2, 1 / Math.max(1e-4, inner - outer), -1);
  });
}
export function pbSceneLights(): readonly PbSceneLight[] { return sceneLights; }

// ---- muzzle point lights ------------------------------------------------------------------------------------------

// the chara's muzzle i3Light: created 0x63af86, fired 0x609c00 (diffuse, range), removed after 0.05 s 0x60b72f
const POINT_MAX = 4; // [INFERIDO] the i3 shaders take one point light per draw; four live at once here, summed
const POINT_RGB = new THREE.Vector3(1.4, 1.3, 1.2);
const POINT_RANGE = 3;
const POINT_LIFE = 0.05;
const points: { pos: THREE.Vector3; t: number }[] = [];

export function flashPbPointLight(pos: THREE.Vector3): void {
  if (!getSettings().dynamicLight) return;
  let p = points.find((x) => x.pos.distanceToSquared(pos) < 1); // [INFERIDO] the same shooter's light: within 1 m
  if (!p) {
    if (points.length >= POINT_MAX) points.sort((a, b) => a.t - b.t).pop();
    points.push((p = { pos: new THREE.Vector3(), t: 0 }));
  }
  p.pos.copy(pos);
  p.t = 0;
  syncPoints();
}

export function tickPbPointLights(dt: number): void {
  if (!points.length) return;
  for (const p of points) p.t += dt;
  for (let i = points.length - 1; i >= 0; i--) if (points[i].t > POINT_LIFE) points.splice(i, 1);
  syncPoints();
}

export function clearPbPointLights(): void {
  points.length = 0;
  syncPoints();
}

function syncPoints(): void {
  U.pbPointCount.value = points.length;
  points.forEach((p, i) => {
    U.pbPointPos.value[i].copy(p.pos);
    U.pbPointColor.value[i].copy(POINT_RGB);
    U.pbPointFactor.value[i] = 1 / (POINT_RANGE * POINT_RANGE); // [INFERIDO] g_vLightFactor1.x = 1 / range^2 (att = 1 - d^2 * x)
  });
}

// ---- GLSL ---------------------------------------------------------------------------------------------------------

// DirSHM_ ps (Cache.i3GL): 4 taps sat((stored - z) * 100 + 1) blended by frac(uv * size); here * 100 / + 1 = pbShadowFactor.z / .w (pbShadow.ts depth)
const SHADOW_PARS = /* glsl */ `
#include <packing>
uniform float pbShadowOn;
uniform sampler2D pbShadowMap;
uniform vec4 pbShadowFactor;
uniform float pbShadowSoft;
varying vec4 vPbShadow;
float pbShadowTap(vec2 uv, float z) { return clamp((unpackRGBAToDepth(texture2D(pbShadowMap, uv)) - z) * pbShadowFactor.z + pbShadowFactor.w, 0.0, 1.0); }
float pbShadowAt(vec2 uv, float z) {
  float s = pbShadowFactor.y;
  vec2 f = fract(uv * pbShadowFactor.x);
  return mix(mix(pbShadowTap(uv, z), pbShadowTap(uv + vec2(s, 0.0), z), f.x),
             mix(pbShadowTap(uv + vec2(0.0, s), z), pbShadowTap(uv + vec2(s), z), f.x), f.y);
}
float pbShadowLit() {
  if (pbShadowOn < 0.5) return 1.0;
  vec3 p = vPbShadow.xyz / vPbShadow.w;
  if (p.z >= 1.0 || any(lessThan(p.xy, vec2(0.0))) || any(greaterThan(p.xy, vec2(1.0)))) return 1.0;
  float lit = pbShadowAt(p.xy, p.z);
  if (pbShadowSoft > 0.0) { // [RECRIADO] theater looks: 8 more filtered taps on a ring, pbShadowSoft texels out
    for (int i = 0; i < 8; i++) {
      float odd = float(i % 2), a = (float(i) + 0.5 * odd) * 0.785398; // the odd taps half a step around and halfway in
      lit += pbShadowAt(p.xy + vec2(cos(a), sin(a)) * pbShadowSoft * pbShadowFactor.y * (1.0 - 0.5 * odd), p.z);
    }
    lit /= 9.0;
  }
  vec2 e = min(p.xy, 1.0 - p.xy);
  return mix(1.0, lit, clamp(min(e.x, e.y) * 10.0, 0.0, 1.0)); // [RECRIADO] fades out at the map's edge, no hard line
}`;

// _Point ps (Cache.i3GL Phong_*_Dir_Point); spec1 = light x material specular: 0 on the chara packs, [INFERIDO] 0 on the world
const POINT_PARS = /* glsl */ `
uniform int pbPointCount;
uniform vec3 pbPointPos[4];
uniform vec3 pbPointColor[4];
uniform float pbPointFactor[4];
vec3 pbPoints(vec3 P, vec3 N, vec3 B, vec3 tint) {
  vec3 c = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    if (i >= pbPointCount) break;
    vec3 v = pbPointPos[i] - P;
    float att = max(1.0 - dot(v, v) * pbPointFactor[i], 0.0);
    float w = clamp(dot(normalize(v), N), 0.0, 1.0) * att;
    c += pbPointColor[i] * tint * w * (B * ((B + w) * 0.3 + 1.0));
  }
  return c;
}`;

/** [RECRIADO] lightmap level in a chara's shadow, tuned by eye against the baked shadows (0.25 read too dark) */
const PB_SHADE = "0.32";

// [RECRIADO] theater scene lights: Point Blank's own blend (Phong_D_Dir_: D * E * ((D + E) * 0.3 + 1)) of the light E each sums, which
// falls off with distance (1 / (1 + d^2)) to nothing at its range; a spot's edge between its outer and inner cones; shadows from the
// atlas of distances pbShadow.ts draws (distance / range, packed), 4 taps blended
const LIT_PARS = /* glsl */ `
uniform int pbLitCount;
uniform vec3 pbLitPos[${LIT_MAX}];
uniform vec3 pbLitDir[${LIT_MAX}];
uniform vec3 pbLitColor[${LIT_MAX}];
uniform vec4 pbLitCone[${LIT_MAX}];
uniform sampler2D pbLitShadowMap;
uniform mat4 pbLitShadowMat[${LIT_TILES}];
uniform vec2 pbLitShadowInfo;
float pbLitTap(vec2 uv, float d) { return step(d, unpackRGBAToDepth(texture2D(pbLitShadowMap, uv))); }
float pbLitShadow(int tile, vec3 P, float d) {
  vec4 q = pbLitShadowMat[tile] * vec4(P, 1.0);
  if (q.w <= 0.0) return 1.0;
  float s = pbLitShadowInfo.x, n = pbLitShadowInfo.y;
  vec2 lo = vec2(mod(float(tile), n), floor(float(tile) / n)) / n;
  vec2 uv = clamp(q.xy / q.w, lo + s, lo + 1.0 / n - 2.0 * s); // never a tap in the next tile
  vec2 g = uv / s - 0.5, f = fract(g), b = (floor(g) + 0.5) * s;
  return mix(mix(pbLitTap(b, d), pbLitTap(b + vec2(s, 0.0), d), f.x), mix(pbLitTap(b + vec2(0.0, s), d), pbLitTap(b + vec2(s), d), f.x), f.y);
}
vec3 pbLits(vec3 P, vec3 N) {
  vec3 E = vec3(0.0);
  for (int i = 0; i < ${LIT_MAX}; i++) {
    if (i >= pbLitCount) break;
    vec3 v = pbLitPos[i] - P;
    float d2 = dot(v, v), ir = pbLitCone[i].x, x = d2 * ir * ir;
    if (x >= 1.0) continue;
    vec3 L = v * inversesqrt(max(d2, 1e-8));
    float ndl = dot(L, N);
    if (ndl <= 0.0) continue;
    float win = 1.0 - x * x, att = win * win / (1.0 + d2);
    if (pbLitCone[i].y > -1.5) att *= smoothstep(0.0, 1.0, (dot(-L, pbLitDir[i]) - pbLitCone[i].y) * pbLitCone[i].z);
    if (att <= 0.0) continue;
    int tile = int(pbLitCone[i].w);
    if (tile >= 0) {
      vec3 Ps = P + N * (0.02 + 0.01 * sqrt(d2)), w = Ps - pbLitPos[i], a = abs(w); // pushed off the surface along its normal: no acne
      if (pbLitCone[i].y < -1.5) tile += a.x >= a.y && a.x >= a.z ? (w.x > 0.0 ? 0 : 1) : a.y >= a.z ? (w.y > 0.0 ? 2 : 3) : (w.z > 0.0 ? 4 : 5);
      att *= pbLitShadow(tile, Ps, length(w) * ir - 0.004);
    }
    E += pbLitColor[i] * att * ndl;
  }
  return E;
}
vec3 pbLitBlend(vec3 D, vec3 E) { return D * E * ((D + E) * 0.3 + 1.0); }`;

// [RECRIADO] theater looks (MAT_MODES): clay swaps the texture colour for pbMatColor under the game's lighting; matcap shades
// pbMatColor by a fixed studio light in view space (a light that turns with the camera, like a sculpting app); unlit is the texture alone
const MAT_PARS = /* glsl */ `
uniform int pbMatMode;
uniform vec3 pbMatColor;
vec3 pbMatcap(vec3 Nw) {
  vec3 n = normalize(mat3(viewMatrix) * Nw);
  vec3 key = normalize(vec3(-0.5, 0.6, 0.65));
  float d = max(dot(n, key), 0.0), fill = max(dot(n, normalize(vec3(0.7, -0.1, 0.7))), 0.0);
  float spec = pow(max(dot(reflect(vec3(0.0, 0.0, -1.0), n), key), 0.0), 24.0), rim = pow(1.0 - max(n.z, 0.0), 3.0);
  return pbMatColor * (0.15 + 0.75 * d + 0.2 * fill) * mix(0.7, 1.0, n.y * 0.5 + 0.5) + vec3(0.3 * spec + 0.2 * rim);
}
// the colour the look writes: the lit game colour c, the texture colour D, the shading normal N (world)
vec3 pbMatOut(vec3 c, vec3 D, vec3 N) { return pbMatMode == 2 ? pbMatcap(N) : pbMatMode == 3 ? D : c; }`;

// the merged world has no vertex normals: the face normal from screen derivatives, turned to the eye
const FACE_NORMAL = /* glsl */ `
#define PB_SHADE ${PB_SHADE}
vec3 pbFaceNormal(vec3 P) {
  vec3 n = normalize(cross(dFdx(P), dFdy(P)));
  return dot(n, cameraPosition - P) < 0.0 ? -n : n;
}`;

const pbFogGates = new WeakMap<THREE.Material, { value: number }>();
/** [RECRIADO] the PB table fog (height fog included) on a three material, mixed on the written colour like DX9; `gate` 1 = on
 * (pbFogPlayers: the theater's switch). For world meshes without a lightmap (wires, plain props) and the blood */
export function addPbFog(m: THREE.Material, gate: { value: number } = { value: 1 }): void {
  if (pbFogGates.has(m)) return;
  pbFogGates.set(m, gate);
  const prev = m.onBeforeCompile, key = m.customProgramCacheKey();
  m.onBeforeCompile = (s, r) => {
    prev.call(m, s, r);
    Object.assign(s.uniforms, { pbFogMode: U.pbFogMode, pbFogColor: U.pbFogColor, pbFogParams: U.pbFogParams, pbFogHeight: U.pbFogHeight, pbFogGate: gate });
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying float vPbFogDepth, vPbFogY;")
      .replace("#include <project_vertex>", `#include <project_vertex>
  vPbFogDepth = -mvPosition.z;
  vec4 pbFogWp = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  pbFogWp = instanceMatrix * pbFogWp;
  #endif
  vPbFogY = (modelMatrix * pbFogWp).y;`);
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nuniform int pbFogMode;\nuniform vec3 pbFogColor, pbFogParams, pbFogHeight;\nuniform float pbFogGate;\nvarying float vPbFogDepth, vPbFogY;${FOG_KEEP}`)
      .replace("#include <fog_fragment>", "if (pbFogGate > 0.5 && pbFogMode != 0) gl_FragColor.rgb = mix(pbFogColor, gl_FragColor.rgb, pbFogKeep(pbFogMode, pbFogParams, vPbFogDepth, pbFogHeight, vPbFogY));");
  };
  m.customProgramCacheKey = () => `pbFog|${key}`;
  m.needsUpdate = true;
}

/** addPbFog on a clone of a fogged material (clone drops onBeforeCompile) */
export function copyPbFog(src: THREE.Material, dst: THREE.Material): void {
  const gate = pbFogGates.get(src);
  if (gate) addPbFog(dst, gate);
}

// after vPbWorldPos (the height fog)
const FOG_PARS = /* glsl */ `
uniform int pbFogMode;
uniform vec3 pbFogColor;
uniform vec3 pbFogParams;
uniform vec3 pbFogHeight;
varying float vPbFogDepth;
${FOG_KEEP}
vec3 pbFog(vec3 c) {
  return pbFogMode == 0 ? c : mix(pbFogColor, c, pbFogKeep(pbFogMode, pbFogParams, vPbFogDepth, pbFogHeight, vPbWorldPos.y));
}`;

const WORLD_VS = /* glsl */ `
#include <common>
#ifndef USE_UV1
attribute vec2 uv1;
#endif
varying vec2 vPbUv;
varying vec2 vPbUv1;
varying float vPbFogDepth;
varying vec3 vPbWorldPos;
varying vec4 vPbShadow;
uniform mat4 pbShadowMatrix;
void main() {
  vPbUv = uv;
  vPbUv1 = uv1;
  #include <begin_vertex>
  #include <project_vertex>
  vPbFogDepth = -mvPosition.z; // table fog: view-space depth (W-friendly projection)
  vec4 pbLocal = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  pbLocal = instanceMatrix * pbLocal; // project_vertex applies it to the rest
  #endif
  vPbWorldPos = (modelMatrix * pbLocal).xyz;
  vPbShadow = pbShadowMatrix * vec4(vPbWorldPos, 1.0);
}`;

const WORLD_FS = /* glsl */ `
uniform sampler2D map;
uniform sampler2D luxMap;
uniform vec4 pbLightDiffuse;
uniform vec3 pbLuxLit;
uniform vec3 pbLuxShade;
uniform vec3 pbLightDir;
uniform float alphaTest;
varying vec2 vPbUv;
varying vec2 vPbUv1;
varying vec3 vPbWorldPos;
${SHADOW_PARS}
${POINT_PARS}
${LIT_PARS}
${FACE_NORMAL}
uniform vec3 pbAmbient;
uniform float pbBaked;
${FOG_PARS}
${MAT_PARS}
void main() {
  vec4 D = texture2D(map, vPbUv);
  vec3 pbTex = D.rgb;
  if (pbMatMode == 1) D.rgb = pbMatColor;
  vec3 L = texture2D(luxMap, vPbUv1).rgb;
  bool dyn = pbShadowOn + float(pbPointCount + pbLitCount) > 0.5 || pbBaked < 1.0;
  vec3 N = dyn ? pbFaceNormal(vPbWorldPos) : vec3(0.0, 1.0, 0.0);
  // [RECRIADO] down to PB_SHADE, as dark as the baked shadows (the exe's rgb * (1 - g_vAmbient.x) is far lighter); shaded texels stay
  if (pbShadowOn > 0.5 && dot(pbLightDir, N) > 0.01) {
    float lum = dot(L, vec3(0.3333));
    L = mix(L, L * min(1.0, PB_SHADE / max(lum, 1e-3)), 1.0 - pbShadowLit());
  }
  // [RECRIADO] the sun is baked into the lightmap with everything else: its bright end stands for the sunlit parts
  L *= mix(pbLuxShade, pbLuxLit, smoothstep(0.25, 0.7, dot(L, vec3(0.3333))));
  // [RECRIADO] theater looks: the sun and sky light (the players' own) instead of the bake; half, as 2 * D * L doubles it; a sun under the horizon lights nothing
  if (pbBaked < 1.0) L = mix(0.5 * (pbAmbient + pbLightDiffuse.rgb * max(dot(pbLightDir, N), 0.0) * smoothstep(0.0, 0.05, pbLightDir.y) * pbShadowLit()), L, pbBaked);
  float a = D.a * pbLightDiffuse.a;
  if (a <= alphaTest) discard;
  vec3 c = 2.0 * D.rgb * (L * ((L + D.rgb) * 0.3 + 1.0)); // Phong_DLX_Dir_
  if (dyn) c += pbPoints(vPbWorldPos, N, c, vec3(1.0));
  if (pbLitCount > 0) c += pbLitBlend(D.rgb, pbLits(vPbWorldPos, N));
  gl_FragColor = vec4(pbFog(clamp(pbMatOut(c, pbTex, pbMatMode == 2 ? pbFaceNormal(vPbWorldPos) : N), 0.0, 1.0)), a);
}`;

const CHARA_VS = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
varying vec2 vPbUv;
varying vec3 vPbNormal;
varying vec3 vPbWorldPos;
varying float vPbFogDepth;
varying vec4 vPbShadow;
uniform mat4 pbShadowMatrix;
void main() {
  vPbUv = uv;
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vPbNormal = inverseTransformDirection(transformedNormal, viewMatrix); // vs_1_1: normalised per vertex
  vec4 pbLocal = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  pbLocal = instanceMatrix * pbLocal; // project_vertex and defaultnormal_vertex apply it to the rest
  #endif
  vPbWorldPos = (modelMatrix * pbLocal).xyz;
  vPbShadow = pbShadowMatrix * vec4(vPbWorldPos, 1.0);
  vPbFogDepth = -mvPosition.z;
}`;

const CHARA_FS = /* glsl */ `
uniform sampler2D map;
uniform float hasMap;
uniform sampler2D normalMap;
uniform float pbNormalOn;
uniform float pbSpecOn;
uniform float pbReflectOn;
uniform float pbRimOn;
uniform float pbIblOn;
uniform float hasNormal;
uniform sampler2D specMap;
uniform float hasSpec;
uniform sampler2D refMap;
uniform float hasRef;
uniform samplerCube pbEnvMap;
uniform float pbHasEnv;
uniform vec3 pbEnvAvg[6];
uniform sampler2D emissiveMap;
uniform float hasEmissive;
uniform vec3 emissiveColor;
uniform vec3 baseColor;
uniform vec3 pbAmbient;
uniform vec3 pbLightDir;
uniform vec4 pbLightDiffuse;
uniform vec4 pbLightSpecular;
uniform vec4 mtlDiffuse;
uniform vec3 mtlSpecular;
uniform float mtlShininess;
uniform float alphaTest;
uniform float useFog;
uniform float shadowRecv;
varying vec2 vPbUv;
varying vec3 vPbNormal;
varying vec3 vPbWorldPos;
${FOG_PARS}
${MAT_PARS}
${SHADOW_PARS}
${POINT_PARS}
${LIT_PARS}
float d3dPow(float x, float y) { return y <= 0.0 ? 1.0 : pow(x, y); }
void main() {
  vec4 D = hasMap > 0.5 ? texture2D(map, vPbUv) : vec4(1.0);
  D.rgb *= baseColor;
  vec3 pbTex = D.rgb;
  if (pbMatMode == 1) D.rgb = pbMatColor;
  vec3 N = vPbNormal;                        // interpolated, not renormalised (ps_2_x uses t1 directly)
  if (hasNormal * pbNormalOn > 0.5) {
    // Phong_DN*: n = x*T - y*B + sqrt(1-x^2-y^2)*N. The vertex tangent/binormal in the
    // i3 VA30 are not reliable (zero in half the triangles), so the frame comes from screen derivatives (cotangent frame).
    // [INFERIDO] sign: in the vertex data T = +dP/du and B = -dP/dv (measured on Weapon_AK-47_PBIC2013, B only where non-zero), so
    // -y*B = +y*dP/dv: the D3D map is a GL map with G flipped; uv here is the glTF/D3D one (v down), no flip needed.
    vec3 Ng = normalize(vPbNormal);
    vec3 dp1 = dFdx(vPbWorldPos), dp2 = dFdy(vPbWorldPos);
    vec2 duv1 = dFdx(vPbUv), duv2 = dFdy(vPbUv);
    vec3 dp2perp = cross(dp2, Ng), dp1perp = cross(Ng, dp1);
    vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
    vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
    float inv = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
    vec2 xy = texture2D(normalMap, vPbUv).rg * 2.0 - 1.0;
    N = normalize(xy.x * T * inv + xy.y * B * inv + sqrt(max(1.0 - dot(xy, xy), 0.0)) * Ng); // bytecode: nrm r1.xyz
  }
  vec3 L = pbLightDir;
  vec4 LD = pbLightDiffuse * mtlDiffuse;     // g_vLightDiffuse0
  float a = D.a * LD.a;
  if (a <= alphaTest) discard;
  float nl = dot(L, N);
  float ndl = clamp(nl, 0.0, 1.0);
  if (ndl > 0.01 && shadowRecv > 0.5) ndl *= pbShadowLit(); // Phong_D_DirSHM_: N.L x lit, kept where N.L <= 0.01
  vec3 R = 2.0 * nl * N - L;
  vec3 V = normalize(cameraPosition - vPbWorldPos);
  float rv = clamp(dot(R, V), 0.0, 1.0);
  // d3dPow: ps_2_x pow = exp2(y * log2(x)) with the D3D9 rule 0 * anything = 0, so pow(0, 0) = 1. GLSL pow(0, 0) is NaN:
  // spec maps with alpha 0 (as-50_beyond_spec, coltppython_holder_spec 100 %) painted every R.V = 0 texel black.
  vec3 spec = d3dPow(rv, mtlShininess) * pbLightSpecular.rgb * mtlSpecular; // g_vLightSpecular0
  if (hasSpec * pbSpecOn > 0.5) {
    vec4 S = texture2D(specMap, vPbUv);      // Phong_*S*: specMap.rgb*2 * pow(R.V, specMap.a*255)
    spec = S.rgb * 2.0 * d3dPow(rv, S.a * 255.0);
  }
  vec3 k = (D.rgb + ndl) * 0.3 + 1.0;
  vec3 c = LD.rgb * (ndl * (D.rgb * k + spec)) + D.rgb * pbAmbient;   // Phong_D_Dir_
  if (pbPointCount > 0) c += pbPoints(vPbWorldPos, N, D.rgb, mtlDiffuse.rgb); // g_vLightDiffuse1 = light x material diffuse
  if (pbLitCount > 0) c += pbLitBlend(D.rgb, pbLits(vPbWorldPos, normalize(N)));
  if (pbMatMode == 0 && hasEmissive * pbReflectOn > 0.5) c += texture2D(emissiveMap, vPbUv).rgb * emissiveColor * 4.0; // Phong_*E*: E * g_vMtlEmissive * 4
  if (pbMatMode == 0 && hasRef * pbHasEnv * pbReflectOn > 0.5) {
    // Phong_*RM*: rgb += texCUBE(g_texReflect, g_mInvView * reflect(nrm(viewPos), N)) * reflectMask.rgb (additive, unlit). Done in world space:
    // the world coordinates are the D3D ones (cubemap +Y face = sky, measured), so no axis swap. [INFERIDO] face orientation / no x flip.
    vec3 Rw = reflect(normalize(vPbWorldPos - cameraPosition), normalize(N));
    c += textureCube(pbEnvMap, Rw).rgb * texture2D(refMap, vPbUv).rgb;
  }
  if (pbRimOn + pbIblOn > 0.5) {
    // DX11 "máximo" (ini [DX11] RimLight / IBL): only booleans exist in the clients, the HLSL is encrypted.
    // Everything below is [RECRIADO]; constants are conservative guesses, not exe values.
    vec3 Nn = normalize(N);
    float mapLight = clamp(dot(pbAmbient + pbLightDiffuse.rgb, vec3(0.3333)), 0.0, 1.0); // dark map = no neon
    if (pbHasEnv * pbIblOn > 0.5) {
      // IBL diffuse: the env_ref.dds has no mips, so the CPU averaged each face (pbEnvAvg, cubeFaceAverages); blend the 6 colours by N^2
      // per axis (sign picks +/- face, same GL face order as the reflection sample) x albedo.
      vec3 w2 = Nn * Nn;
      vec3 irr = w2.x * (Nn.x >= 0.0 ? pbEnvAvg[0] : pbEnvAvg[1]) + w2.y * (Nn.y >= 0.0 ? pbEnvAvg[2] : pbEnvAvg[3]) + w2.z * (Nn.z >= 0.0 ? pbEnvAvg[4] : pbEnvAvg[5]);
      c += D.rgb * irr * 0.35;
      // IBL specular: sharp sample along reflect(V) x existing spec map (or its mean when hasSpec off), fresnel-weighted.
      vec3 Vi = normalize(cameraPosition - vPbWorldPos);
      float fres = 0.04 + 0.96 * pow(1.0 - clamp(dot(Nn, Vi), 0.0, 1.0), 5.0);
      vec3 sc = hasSpec > 0.5 ? texture2D(specMap, vPbUv).rgb : vec3(0.5);
      c += textureCube(pbEnvMap, reflect(-Vi, Nn), 2.0).rgb * sc * (0.25 + fres) * 0.5;
    }
    // Rim: pow(1-N.V, 3) * color * 0.5, additive, scaled by map light (ambient + directional).
    if (pbRimOn > 0.5) {
      float rim = pow(1.0 - clamp(dot(Nn, normalize(cameraPosition - vPbWorldPos)), 0.0, 1.0), 3.0);
      c += rim * vec3(0.85, 0.9, 1.0) * 0.5 * mapLight;
    }
  }
  c = clamp(pbMatOut(c, pbTex, N), 0.0, 1.0);
  gl_FragColor = vec4(useFog > 0.5 ? pbFog(c) : c, a);
}`;

// ---- materials ----------------------------------------------------------------------------------------------------

/** the shadow map and point lights, shared by every PB material */
const dynamicUniforms = () => ({
  pbShadowOn: U.pbShadowOn, pbShadowMap: U.pbShadowMap, pbShadowMatrix: U.pbShadowMatrix, pbShadowFactor: U.pbShadowFactor,
  pbPointCount: U.pbPointCount, pbPointPos: U.pbPointPos, pbPointColor: U.pbPointColor, pbPointFactor: U.pbPointFactor,
  pbLitCount: U.pbLitCount, pbLitPos: U.pbLitPos, pbLitDir: U.pbLitDir, pbLitColor: U.pbLitColor, pbLitCone: U.pbLitCone,
  pbLitShadowMap: U.pbLitShadowMap, pbLitShadowMat: U.pbLitShadowMat, pbLitShadowInfo: U.pbLitShadowInfo,
  pbMatMode: U.pbMatMode, pbMatColor: U.pbMatColor, pbShadowSoft: U.pbShadowSoft,
});

/** Textures are sampled raw like DX9 (the value in the file is the value the shader sees). */
function rawTexture(t: THREE.Texture | null | undefined): THREE.Texture | null {
  if (!t) return null;
  if (t.colorSpace !== THREE.NoColorSpace) {
    t.colorSpace = THREE.NoColorSpace;
    t.needsUpdate = true;
  }
  return t;
}

/** D3DBLEND 1..11 */
const D3D_BLEND = [THREE.ZeroFactor, THREE.OneFactor, THREE.SrcColorFactor, THREE.OneMinusSrcColorFactor, THREE.SrcAlphaFactor, THREE.OneMinusSrcAlphaFactor,
  THREE.DstAlphaFactor, THREE.OneMinusDstAlphaFactor, THREE.DstColorFactor, THREE.OneMinusDstColorFactor, THREE.SrcAlphaSaturateFactor] as const;

/** the exporter's extras.blend (pb-extract-tools alphaState): blending on top of the alpha test and depth write, true or its [src, dst] D3DBLEND factors */
export function applyPbBlend(m: THREE.Material): void {
  const b = m.userData.blend as true | [number, number] | undefined;
  if (!b) return;
  m.transparent = true;
  if (b === true) return;
  m.blending = THREE.CustomBlending;
  m.blendSrc = D3D_BLEND[b[0] - 1];
  m.blendDst = D3D_BLEND[b[1] - 1] as THREE.BlendingDstFactor;
  m.blendSrcAlpha = THREE.ZeroFactor; // the frame's own alpha stays
  m.blendDstAlpha = THREE.OneFactor;
}

function common(src: THREE.Material, m: THREE.ShaderMaterial): THREE.ShaderMaterial {
  applyPbBlend(src);
  m.name = src.name;
  m.side = src.side;
  m.transparent = src.transparent;
  m.opacity = src.opacity;
  m.depthWrite = src.depthWrite;
  m.depthTest = src.depthTest;
  m.blending = src.blending;
  m.blendSrc = src.blendSrc;
  m.blendDst = src.blendDst;
  m.blendSrcAlpha = src.blendSrcAlpha;
  m.blendDstAlpha = src.blendDstAlpha;
  m.toneMapped = false;
  m.userData.pb = true;
  return m;
}

/** Lightmapped world material (glTF: baseColor = diffuse, occlusionTexture uv1 = i3LuxMap). */
export function pbWorldMaterial(src: THREE.MeshStandardMaterial): THREE.ShaderMaterial {
  const lux = src.aoMap ?? src.lightMap;
  const m = new THREE.ShaderMaterial({
    vertexShader: WORLD_VS,
    fragmentShader: WORLD_FS,
    uniforms: {
      map: { value: rawTexture(src.map) },
      luxMap: { value: rawTexture(lux) },
      alphaTest: { value: src.alphaTest > 0 ? src.alphaTest : -1 },
      pbLightDiffuse: U.pbLightDiffuse,
      pbLuxLit: U.pbLuxLit,
      pbLuxShade: U.pbLuxShade,
      pbAmbient: U.pbAmbient,
      pbBaked: U.pbBaked,
      pbLightDir: U.pbLightDir,
      pbFogMode: U.pbFogMode,
      pbFogColor: U.pbFogColor,
      pbFogParams: U.pbFogParams,
      pbFogHeight: U.pbFogHeight,
      ...dynamicUniforms(),
    },
  });
  m.userData.pbWorld = true; // pbShadow.ts: a world caster in the theater's look
  return common(src, m);
}

// Merged world (render/mapMerge.ts): same Phong_DLX_Dir_ maths, diffuse + lightmap fetched from texture arrays; the layer of
// each triangle's textures is a per-vertex attribute (pbLayer = diffuse layer, lux layer). Wrap / mips / filtering are per layer.
const WORLD_ARRAY_VS = /* glsl */ `
#include <common>
#ifndef USE_UV1
attribute vec2 uv1;
#endif
attribute vec2 pbLayer;
varying vec2 vPbUv;
varying vec2 vPbUv1;
varying vec2 vPbLayer;
varying float vPbFogDepth;
varying vec3 vPbWorldPos;
varying vec4 vPbShadow;
uniform mat4 pbShadowMatrix;
void main() {
  vPbUv = uv;
  vPbUv1 = uv1;
  vPbLayer = pbLayer;
  #include <begin_vertex>
  #include <project_vertex>
  vPbFogDepth = -mvPosition.z;
  vec4 pbLocal = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  pbLocal = instanceMatrix * pbLocal; // project_vertex applies it to the rest
  #endif
  vPbWorldPos = (modelMatrix * pbLocal).xyz;
  vPbShadow = pbShadowMatrix * vec4(vPbWorldPos, 1.0);
}`;

const WORLD_ARRAY_FS = /* glsl */ `
uniform sampler2DArray mapArr;
uniform sampler2DArray luxArr;
uniform vec4 pbLightDiffuse;
uniform vec3 pbLuxLit;
uniform vec3 pbLuxShade;
uniform vec3 pbLightDir;
uniform float alphaTest;
varying vec2 vPbUv;
varying vec2 vPbUv1;
varying vec3 vPbWorldPos;
${SHADOW_PARS}
${POINT_PARS}
${LIT_PARS}
${FACE_NORMAL}
uniform vec3 pbAmbient;
uniform float pbBaked;
varying vec2 vPbLayer;
${FOG_PARS}
${MAT_PARS}
void main() {
  vec4 D = texture(mapArr, vec3(vPbUv, vPbLayer.x));
  vec3 pbTex = D.rgb;
  if (pbMatMode == 1) D.rgb = pbMatColor;
  vec3 L = texture(luxArr, vec3(vPbUv1, vPbLayer.y)).rgb;
  bool dyn = pbShadowOn + float(pbPointCount + pbLitCount) > 0.5 || pbBaked < 1.0;
  vec3 N = dyn ? pbFaceNormal(vPbWorldPos) : vec3(0.0, 1.0, 0.0);
  // [RECRIADO] down to PB_SHADE, as dark as the baked shadows (the exe's rgb * (1 - g_vAmbient.x) is far lighter); shaded texels stay
  if (pbShadowOn > 0.5 && dot(pbLightDir, N) > 0.01) {
    float lum = dot(L, vec3(0.3333));
    L = mix(L, L * min(1.0, PB_SHADE / max(lum, 1e-3)), 1.0 - pbShadowLit());
  }
  // [RECRIADO] the sun is baked into the lightmap with everything else: its bright end stands for the sunlit parts
  L *= mix(pbLuxShade, pbLuxLit, smoothstep(0.25, 0.7, dot(L, vec3(0.3333))));
  // [RECRIADO] theater looks: the sun and sky light (the players' own) instead of the bake; half, as 2 * D * L doubles it; a sun under the horizon lights nothing
  if (pbBaked < 1.0) L = mix(0.5 * (pbAmbient + pbLightDiffuse.rgb * max(dot(pbLightDir, N), 0.0) * smoothstep(0.0, 0.05, pbLightDir.y) * pbShadowLit()), L, pbBaked);
  float a = D.a * pbLightDiffuse.a;
  if (a <= alphaTest) discard;
  vec3 c = 2.0 * D.rgb * (L * ((L + D.rgb) * 0.3 + 1.0)); // Phong_DLX_Dir_
  if (dyn) c += pbPoints(vPbWorldPos, N, c, vec3(1.0));
  if (pbLitCount > 0) c += pbLitBlend(D.rgb, pbLits(vPbWorldPos, N));
  gl_FragColor = vec4(pbFog(clamp(pbMatOut(c, pbTex, pbMatMode == 2 ? pbFaceNormal(vPbWorldPos) : N), 0.0, 1.0)), a);
}`;

/** World material over texture arrays (render/mapMerge.ts); `src` = a pbWorldMaterial whose state (side, alpha test...) it keeps. */
export function pbWorldArrayMaterial(src: THREE.ShaderMaterial, mapArr: THREE.Texture, luxArr: THREE.Texture): THREE.ShaderMaterial {
  const m = new THREE.ShaderMaterial({
    vertexShader: WORLD_ARRAY_VS,
    fragmentShader: WORLD_ARRAY_FS,
    uniforms: {
      mapArr: { value: mapArr },
      luxArr: { value: luxArr },
      alphaTest: { value: src.uniforms.alphaTest.value },
      pbLightDiffuse: U.pbLightDiffuse,
      pbLuxLit: U.pbLuxLit,
      pbLuxShade: U.pbLuxShade,
      pbAmbient: U.pbAmbient,
      pbBaked: U.pbBaked,
      pbLightDir: U.pbLightDir,
      pbFogMode: U.pbFogMode,
      pbFogColor: U.pbFogColor,
      pbFogParams: U.pbFogParams,
      pbFogHeight: U.pbFogHeight,
      ...dynamicUniforms(),
    },
  });
  m.userData.pbWorld = true; // pbShadow.ts: a world caster in the theater's look
  return common(src, m);
}

/**
 * Per-object i3MaterialAttr state (what CGameCharaMaterialContext drives): diffuse.rgb = light-volume colour or the
 * stage DefaultDiffuse, specular (0,0,0) and shininess 12.8 = the i3MaterialAttr of the chara packs (Chara_*.i3Pack).
 */
export class PbMtl {
  readonly diffuse = { value: new THREE.Vector4(0.588, 0.588, 0.588, 1) };
  readonly specular = { value: new THREE.Vector3(0, 0, 0) };
  readonly shininess = { value: 12.8 };
  /** light-volume smoothing (exe 0x821e50): t accumulates, target/prev colours */
  private t = 1;
  private prev = new THREE.Vector3();
  private target = new THREE.Vector3();
  private primed = false;

  reset(): void {
    this.primed = false;
    this.t = 1;
  }

  /**
   * Every frame: t += dt. When t >= 0.033 s: prev = target, target = sphere query of the light volume (or the stage
   * DefaultDiffuse), t = 0. Otherwise diffuse = prev + (target - prev) * t * 30.303.
   */
  update(feet: THREE.Vector3, dt: number): void {
    const d = this.diffuse.value;
    if (!this.primed) {
      // first frame: no history to blend from
      queryLightVolume(feet, this.target);
      this.prev.copy(this.target);
      d.set(this.target.x, this.target.y, this.target.z, d.w);
      this.primed = true;
      this.t = 0;
      return;
    }
    this.t += dt;
    if (this.t >= LV_PERIOD) {
      this.prev.copy(this.target);
      queryLightVolume(feet, this.target);
      this.t = 0;
      return;
    }
    const f = Math.min(1, this.t * (1 / LV_PERIOD));
    d.set(this.prev.x + (this.target.x - this.prev.x) * f, this.prev.y + (this.target.y - this.prev.y) * f, this.prev.z + (this.target.z - this.prev.z) * f, d.w);
  }
}

/** The local player's material state, used by the 1st-person viewmodel (arms + weapon). */
export const PB_VIEWER_MTL = new PbMtl();
viewers.add(PB_VIEWER_MTL);

export function createPbMtl(): PbMtl {
  const m = new PbMtl();
  viewers.add(m);
  return m;
}

export function disposePbMtl(m: PbMtl): void {
  if (m !== PB_VIEWER_MTL) viewers.delete(m);
}

/** Character / weapon / viewmodel material (Phong_D_Dir_). `fog`: 1 = the world fog on it (map objects; pbFogPlayers = the theater's switch for players) */
export function pbCharaMaterial(src: THREE.Material, mtl: PbMtl, fog: { value: number } = { value: 0 }): THREE.ShaderMaterial {
  const s = src as THREE.MeshStandardMaterial;
  const map = rawTexture(s.map);
  const base = s.color ? s.color.clone() : new THREE.Color(1, 1, 1);
  if (!map) base.convertLinearToSRGB(); // flat-colour placeholders: author the hex as the DX colour
  const m = new THREE.ShaderMaterial({
    vertexShader: CHARA_VS,
    fragmentShader: CHARA_FS,
    uniforms: {
      map: { value: map },
      hasMap: { value: map ? 1 : 0 },
      normalMap: { value: null }, // lazy: only fetched with the Gráficos toggle that needs it (loadDetail)
      hasNormal: { value: 0 },
      specMap: { value: null },
      hasSpec: { value: 0 },
      refMap: { value: null }, // reflect mask (_Ref / _RefMask), lazy like normalMap
      hasRef: { value: 0 },
      emissiveMap: { value: null }, // _Emissive, lazy
      hasEmissive: { value: 0 },
      emissiveColor: { value: new THREE.Vector3().fromArray((s.userData.pbEmissiveColor as number[] | undefined) ?? [1, 1, 1]) }, // i3MaterialAttr emissive = g_vMtlEmissive
      pbEnvMap: U.pbEnvMap,
      pbHasEnv: U.pbHasEnv,
      baseColor: { value: new THREE.Vector3(base.r, base.g, base.b) },
      alphaTest: { value: s.alphaTest > 0 ? s.alphaTest : -1 },
      useFog: fog,
      mtlDiffuse: mtl.diffuse,
      mtlSpecular: mtl.specular,
      mtlShininess: mtl.shininess,
      pbNormalOn: U.pbNormalOn,
      pbSpecOn: U.pbSpecOn,
      pbReflectOn: U.pbReflectOn,
      pbRimOn: U.pbRimOn,
      pbIblOn: U.pbIblOn,
      pbEnvAvg: U.pbEnvAvg,
      pbAmbient: U.pbAmbient,
      pbLightDir: U.pbLightDir,
      pbLightDiffuse: U.pbLightDiffuse,
      pbLightSpecular: U.pbLightSpecular,
      pbFogMode: U.pbFogMode,
      pbFogColor: U.pbFogColor,
      pbFogParams: U.pbFogParams,
      pbFogHeight: U.pbFogHeight,
      shadowRecv: { value: mtl === PB_VIEWER_MTL ? 0 : 1 }, // [INFERIDO] the arms sit inside the own body's shadow caster
      ...dynamicUniforms(),
    },
  });
  if (s.userData.pbNormalUrl || s.userData.pbSpecUrl || s.userData.pbRefUrl || s.userData.pbEmissiveUrl) {
    m.userData.pbNormalUrl = s.userData.pbNormalUrl;
    m.userData.pbSpecUrl = s.userData.pbSpecUrl;
    m.userData.pbRefUrl = s.userData.pbRefUrl;
    m.userData.pbEmissiveUrl = s.userData.pbEmissiveUrl;
    detailPending.add(m);
    m.addEventListener("dispose", () => detailPending.delete(m));
    loadDetail(m);
  }
  return common(src, m);
}

/**
 * Swaps every mesh material under `root` for the PB chara shader bound to `mtl` (a character and its 3rd-person
 * weapon share one PbMtl, like the chara's material context drives both). Already-converted materials are kept.
 */
export function applyPbCharaLighting(root: THREE.Object3D, mtl: PbMtl, fog?: { value: number }): THREE.Material[] {
  const done = new Map<THREE.Material, THREE.Material>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const conv = (mat: THREE.Material): THREE.Material => {
      if (mat.userData.pb || !mat.colorWrite) return mat; // PB already / shadow-only proxies
      let n = done.get(mat);
      if (!n) {
        n = pbCharaMaterial(mat, mtl, fog);
        done.set(mat, n);
      }
      return n;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(conv) : conv(mesh.material);
  });
  return [...done.values()]; // the materials made here (owned by the caller), not the kept PB ones
}

/** A PbMtl of its own for the meshes under `root`, lit as a weapon on the floor: `update` each frame with where it is; `dispose` frees what it made */
export function pbLit(root: THREE.Object3D): { update(at: THREE.Vector3, dt: number): void; dispose(): void } {
  const mtl = createPbMtl(), mats = applyPbCharaLighting(root, mtl, U.pbFogPlayers);
  return { update: (at, dt) => mtl.update(at, dt), dispose: () => { disposePbMtl(mtl); for (const m of mats) m.dispose(); } };
}

// ---- light volume (i3World LightVolumeCollision, <Map>_Light.i3s) --------------------------------------------------

const LV_PERIOD = 0.033; // exe 0x821e9c: 0.033 s between queries, lerp factor t * 30.303
/**
 * Sphere centre above the feet. [INFERIDO] 1.0 m: the up-facing light-volume planes sit at floorY + 1.0 m on every map
 * checked (construction 0 -> 1.0 and 4.09 -> 5.1, airport 6.0 -> 7.0, nstation 0.27 -> 1.3). A centre at 0.5 m only grazed
 * them (distance == radius), so the test missed and every chara fell back to DefaultDiffuse (dark).
 */
const LV_CENTER_Y = 1.0;
/** [NÃO CONFIRMADO] sphere radius comes from a chara DB float (exe 0x8221b0, [db+0x30]) not decoded yet. */
const LV_RADIUS = 0.5;
const CELL = 4;

interface LightVolume {
  p: Float32Array;
  t: Uint32Array;
  c: Float32Array; // rgb * 2 / 255 per triangle
  grid: Map<number, number[]>;
  /** per-triangle "visited in query #n" stamp (replaces a Set per query) */
  seen: Uint32Array;
  stamp: number;
}

/** numeric cell key (gx, gz are small signed ints: 4 m cells) */
const cellKey = (gx: number, gz: number): number => (gx + 32768) * 65536 + (gz + 32768);
let lightVolume: LightVolume | null = null;

function buildLightVolume(lv: NonNullable<PbLightingJson["lightVolume"]>): LightVolume {
  const p = Float32Array.from(lv.positions), t = Uint32Array.from(lv.tris);
  const c = new Float32Array(lv.colors.length);
  for (let i = 0; i < c.length; i++) c[i] = (lv.colors[i] * 2) / 255; // exe 0x822066: byte * (1/255) * 2
  const grid = new Map<number, number[]>();
  for (let k = 0; k < t.length / 3; k++) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let j = 0; j < 3; j++) {
      const i = t[k * 3 + j] * 3;
      x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]);
      z0 = Math.min(z0, p[i + 2]); z1 = Math.max(z1, p[i + 2]);
    }
    for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++)
      for (let gz = Math.floor(z0 / CELL); gz <= Math.floor(z1 / CELL); gz++) {
        const key = cellKey(gx, gz);
        let a = grid.get(key);
        if (!a) grid.set(key, (a = []));
        a.push(k);
      }
  }
  return { p, t, c, grid, seen: new Uint32Array(t.length / 3), stamp: 0 };
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _q = new THREE.Vector3();
const _tri = new THREE.Triangle();

/** avg colour of the light-volume triangles touching the sphere (centre feet + LV_CENTER_Y, radius LV_RADIUS), else DefaultDiffuse. */
export function queryLightVolume(feet: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
  const lv = lightVolume;
  if (!lv) return out.copy(defaultDiffuse);
  const cx = feet.x, cy = feet.y + LV_CENTER_Y, cz = feet.z, r2 = LV_RADIUS * LV_RADIUS;
  _q.set(cx, cy, cz);
  const seen = lv.seen, stamp = ++lv.stamp; // Uint32 wrap after 4e9 queries: not reachable
  let n = 0, sr = 0, sg = 0, sb = 0;
  for (let gx = Math.floor((cx - LV_RADIUS) / CELL); gx <= Math.floor((cx + LV_RADIUS) / CELL); gx++)
    for (let gz = Math.floor((cz - LV_RADIUS) / CELL); gz <= Math.floor((cz + LV_RADIUS) / CELL); gz++) {
      const cell = lv.grid.get(cellKey(gx, gz));
      if (!cell) continue;
      for (const k of cell) {
        if (seen[k] === stamp) continue;
        seen[k] = stamp;
        const i0 = lv.t[k * 3] * 3, i1 = lv.t[k * 3 + 1] * 3, i2 = lv.t[k * 3 + 2] * 3;
        _tri.set(_a.fromArray(lv.p, i0), _b.fromArray(lv.p, i1), _c.fromArray(lv.p, i2));
        _tri.closestPointToPoint(_q, _b);
        if (_b.distanceToSquared(_q) > r2) continue;
        sr += lv.c[k * 3]; sg += lv.c[k * 3 + 1]; sb += lv.c[k * 3 + 2];
        n++;
      }
    }
  if (!n) return out.copy(defaultDiffuse);
  return out.set(sr / n, sg / n, sb / n);
}

import * as THREE from "three";
import { disposeTree, loadSky } from "../realLevel";
import { configurePbRenderer, type MatMode, MAT_MODES, pbUniforms as U } from "../render/pbLighting";
import { SHADOW_BOX, pbShadowLook } from "../render/pbShadow";
import { DEMO_API } from "./demo";
import { LOOK_FX_DEFAULT, type LookFxParams } from "./lookFx";
import { lookFile, parseLook, type Dof } from "./lookFile";
import { hexRgb as rgb, rgbHex as hex } from "../ui/html";

/** colours "#rrggbb" in the engine's gamma space, strengths multiply them, angles in degrees */
export interface Look extends LookFxParams {
  sunAzimuth: number; sunElevation: number; sunColor: string; sunStrength: number;
  ambientColor: string; ambientStrength: number;
  /** baked light: lit (mostly sun) / shaded parts of the lightmap */
  worldLitColor: string; worldLit: number; worldShadeColor: string; worldShade: number;
  /** D3DFOGMODE: 0 off, 1 EXP, 2 EXP2, 3 LINEAR */
  fogMode: number; fogColor: string; fogNear: number; fogFar: number; fogDensity: number;
  /** [RECRIADO] 1: the world fog on the players too; height: 1 = only up to fogHeight (world y), thinning out over fogFade m above it */
  fogPlayers: number; fogHeightOn: number; fogHeight: number; fogFade: number;
  /** "" = the map's own, "none", or another map's id */
  sky: string; skyColor: string; skyStrength: number;
  background: string;
  /** [RECRIADO] the surfaces' look, an index of MAT_MODES; matColor: the clay / matcap colour */
  matMode: number; matColor: string;
  /** [RECRIADO] 1 = the world lit by its lightmaps, 0 = by the sun and tint alone; the shadow box width (m), world casters, extra blur (texels) */
  bakedLight: number; shadowRange: number; worldShadows: number; shadowSoft: number;
  /** the view's clip planes (m): nothing closer than camNear or farther than camFar is drawn (the sky always is) */
  camNear: number; camFar: number;
}

type V3 = [number, number, number];

/** [RECRIADO] the clip planes' ranges (m): a nearer near plane leaves the 24-bit depth too little for the distance, a farther far
 * plane (2000 = the farthest map's) the passes' 32-bit depth maths; the two never meet */
export const CAM_RANGE = { camNear: [0.01, 1], camFar: [10, 2000] } as const;

const round = (v: number, k = 1000) => Math.round(v * k) / k;
/** engine colours go past 1: shown as a colour and a strength */
function split(v: V3): [string, number] {
  const s = Math.max(...v);
  return s > 0 ? [hex(v.map((x) => x / s) as V3), round(s)] : ["#ffffff", 0];
}
const scaled = (h: string, s: number): V3 => rgb(h).map((x) => x * s) as V3;

/** [RECRIADO] theater look over the map's engine lighting, sky and clear colour; dispose puts the map's own values back */
export class LookStage {
  readonly base: Look;
  private look: Look;
  private readonly ownSky: THREE.Object3D | null;
  private readonly skies = new Map<string, Promise<THREE.Object3D | null>>();
  private readonly loaded: THREE.Object3D[] = [];
  private disposed = false;
  // the map's own sky fog (fog 1): the look's fog stands in for it until dispose
  private readonly mapSkyFog: [number, THREE.Vector3, THREE.Vector3];

  constructor(private readonly scene: THREE.Scene, private readonly renderer: THREE.WebGLRenderer, private readonly camera: THREE.PerspectiveCamera) {
    this.ownSky = scene.getObjectByName("pbSky") ?? null;
    const d = U.pbLightDir.value.clone().normalize(), l = U.pbLightDiffuse.value, a = U.pbAmbient.value;
    const f = U.pbFogParams.value, fc = U.pbFogColor.value;
    const [sunColor, sunStrength] = split([l.x, l.y, l.z]), [ambientColor, ambientStrength] = split([a.x, a.y, a.z]);
    const li = U.pbLuxLit.value, sh = U.pbLuxShade.value;
    const [worldLitColor, worldLit] = split([li.x, li.y, li.z]), [worldShadeColor, worldShade] = split([sh.x, sh.y, sh.z]);
    const bg = scene.background instanceof THREE.Color ? "#" + scene.background.getHexString() : "#000000";
    this.base = {
      sunAzimuth: round(THREE.MathUtils.radToDeg(Math.atan2(d.x, d.z)), 10), sunElevation: round(THREE.MathUtils.radToDeg(Math.asin(d.y)), 10),
      sunColor, sunStrength, ambientColor, ambientStrength, worldLitColor, worldLit, worldShadeColor, worldShade,
      fogMode: U.pbFogMode.value, fogColor: hex([fc.x, fc.y, fc.z]), fogNear: f.x, fogFar: f.y, fogDensity: f.z,
      fogPlayers: 0, fogHeightOn: 0, fogHeight: 0, fogFade: 10,
      sky: "", skyColor: "#ffffff", skyStrength: 1, background: bg, matMode: 0, matColor: "#b3b3b3", bakedLight: 1, shadowRange: SHADOW_BOX, worldShadows: 0, shadowSoft: 0, camNear: camera.near, camFar: camera.far, ...LOOK_FX_DEFAULT,
    };
    this.look = { ...this.base };
    this.mapSkyFog = [U.pbSkyFogMode.value, U.pbSkyFogColor.value.clone(), U.pbSkyFogParams.value.clone()];
    this.set({}); // the look's fog on the sky from the start
  }

  get current(): Look { return { ...this.look }; }

  set(change: Partial<Look>): void {
    const k = this.look = { ...this.look, ...change };
    k.matMode = Math.round(k.matMode) in MAT_MODES ? Math.round(k.matMode) : 0; // a file's number may be anything
    k.camNear = THREE.MathUtils.clamp(k.camNear, ...CAM_RANGE.camNear);
    k.camFar = THREE.MathUtils.clamp(k.camFar, ...CAM_RANGE.camFar);
    const c = this.camera;
    if (c.near !== k.camNear || c.far !== k.camFar) { c.near = k.camNear; c.far = k.camFar; c.updateProjectionMatrix(); }
    const az = THREE.MathUtils.degToRad(k.sunAzimuth), el = THREE.MathUtils.degToRad(k.sunElevation);
    U.pbLightDir.value.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    const w = U.pbLightDiffuse.value.w; // alpha of the world / chara output, not a colour
    U.pbLightDiffuse.value.set(...scaled(k.sunColor, k.sunStrength), w);
    U.pbAmbient.value.set(...scaled(k.ambientColor, k.ambientStrength));
    U.pbLuxLit.value.set(...scaled(k.worldLitColor, k.worldLit));
    U.pbLuxShade.value.set(...scaled(k.worldShadeColor, k.worldShade));
    U.pbFogMode.value = k.fogMode;
    U.pbFogColor.value.set(...rgb(k.fogColor));
    U.pbFogParams.value.set(k.fogNear, k.fogFar, k.fogDensity);
    U.pbFogPlayers.value = k.fogPlayers ? 1 : 0;
    U.pbFogHeight.value.set(k.fogHeightOn ? 1 : 0, k.fogHeight, k.fogFade);
    U.pbMatMode.value = k.matMode as MatMode;
    U.pbMatColor.value.set(...rgb(k.matColor));
    U.pbBaked.value = Math.min(1, Math.max(0, k.bakedLight));
    U.pbShadowSoft.value = Math.max(0, k.shadowSoft);
    pbShadowLook.box = Math.max(4, k.shadowRange);
    pbShadowLook.world = !!k.worldShadows;
    U.pbSkyFogMode.value = k.fogMode;
    U.pbSkyFogColor.value.copy(U.pbFogColor.value);
    U.pbSkyFogParams.value.copy(U.pbFogParams.value);
    configurePbRenderer(this.renderer, this.scene);
    if (this.scene.background instanceof THREE.Color) this.scene.background.set(k.background);
    void this.showSky(k.sky);
  }

  private async showSky(id: string): Promise<void> {
    let sky = id === "none" ? null : this.ownSky;
    const url = `/assets/maps/${id}/sky/sky.glb`;
    if (id && id !== "none" && url !== this.ownSky?.userData.url) { // the map's own picked by name is the map's own
      if (!this.skies.has(id)) this.skies.set(id, loadSky(url).then((s) => this.adopt(s)));
      sky = await this.skies.get(id)!;
      if (this.look.sky !== id || this.disposed) return; // another pick meanwhile
    }
    for (const s of [this.ownSky, ...this.loaded]) if (s) s.visible = s === sky;
    sky?.traverse((o) => { if (o instanceof THREE.Mesh) (o.material as THREE.MeshBasicMaterial).color.set(this.look.skyColor).multiplyScalar(this.look.skyStrength); });
  }

  /**
   * [RECRIADO] another map's sky, carried with the camera: its eye point (the centre, a tenth of the way up a dome) on the view, at this
   * map's sky's width. Skies are domes, boxes and spheres of every size and offset, exported around their own maps: one set where it
   * was exported, or centred on another, can leave the camera outside it or under a dome's rim (black gaps). Its height fog goes by
   * where it would stand with its eye at this map's sky's
   */
  private adopt(s: THREE.Object3D | null): THREE.Object3D | null {
    if (!s) return null;
    if (this.disposed) { disposeTree(s); return null; }
    s.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(s), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const eyeY = (b: THREE.Box3) => THREE.MathUtils.clamp(0, b.min.y + 0.1 * (b.max.y - b.min.y), b.max.y);
    const eye = new THREE.Vector3(c.x, eyeY(box), c.z), ownBox = this.ownSky && new THREE.Box3().setFromObject(this.ownSky);
    const own = ownBox?.getSize(new THREE.Vector3()), stand = ownBox ? eyeY(ownBox) : 0;
    const k = own && size.x && size.z ? Math.max(own.x, own.z) / Math.max(size.x, size.z) : 1;
    const place = new THREE.Matrix4().makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(-eye.x, -eye.y, -eye.z)), root = s.matrixWorld.clone().invert();
    const at = new THREE.Vector3();
    s.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const rel = place.clone().multiply(root.clone().multiply(o.matrixWorld)), lift = (o.material as THREE.Material).userData.pbSkyLift as { value: number };
      // set whole on each draw (not added to): a frame draws the scene more than once
      o.onBeforeRender = (_r, _s, cam) => { at.setFromMatrixPosition(cam.matrixWorld); o.matrixWorld.makeTranslation(at.x, at.y, at.z).multiply(rel); lift.value = at.y - stand; };
    });
    s.visible = false;
    (this.ownSky?.parent ?? this.scene).add(s);
    this.loaded.push(s);
    return s;
  }

  /** the map's own values back; the other maps' skies freed */
  dispose(): void {
    this.set(this.base);
    [U.pbSkyFogMode.value] = this.mapSkyFog;
    U.pbSkyFogColor.value.copy(this.mapSkyFog[1]);
    U.pbSkyFogParams.value.copy(this.mapSkyFog[2]);
    this.disposed = true;
    for (const s of this.loaded) { s.removeFromParent(); disposeTree(s); }
  }
}

export async function listLooks(): Promise<string[]> {
  const r = await fetch(`${DEMO_API}/looks`);
  if (!r.ok) throw new Error(`look list ${r.status}`);
  return ((await r.json()) as { name: string }[]).map((x) => x.name.replace(/\.json$/, ""));
}

export async function listSkies(): Promise<string[]> {
  const r = await fetch(`${DEMO_API}/skies`);
  return r.ok ? (r.json() as Promise<string[]>) : [];
}

const lookUrl = (name: string) => `${DEMO_API}/looks/${encodeURIComponent(name)}.json`;

/** a file from disk over the current settings (lookFile.ts parseLook) */
export async function readLook(name: string, cur: Look, dofCur: Dof): Promise<{ look: Look; dof: Dof }> {
  const r = await fetch(lookUrl(name));
  if (!r.ok) throw new Error(`look load ${r.status}`);
  return parseLook(await r.json(), cur, dofCur);
}

export async function writeLook(name: string, l: Look, dof: Dof): Promise<void> {
  const r = await fetch(lookUrl(name), { method: "PUT", body: JSON.stringify(lookFile(l, dof), null, 1) });
  if (!r.ok) throw new Error(`look save ${r.status}`);
}

export async function deleteLook(name: string): Promise<boolean> {
  return (await fetch(lookUrl(name), { method: "DELETE" })).ok;
}

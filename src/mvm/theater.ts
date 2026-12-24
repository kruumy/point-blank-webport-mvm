import * as THREE from "three";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import type { Game } from "../game/game";
import type { KillEvent, PlayerState, Vec3 } from "../game/netAdapter";
import type { HitZone, Team } from "../game/types";
import { MAX_BOT_ALLIES, MAX_BOT_ENEMIES, WORLD_ONLY_QUERY } from "../game/types";
import { AXES, BLEND, CHANNELS, DELTA, EPS, SAMPLE, chanOf, ipOf, ipsOf, jumps, splitPos, type Scene, type KeyDelta, type KeyIn, type Chan, type Interp, type Key, type KeyVals, type SceneActor, type SceneSnap, type ActorKind, type ObjDef } from "./scene";
import { DOPE, DS_ROW, GP, GRAPH, KEYROWS, KR, fits, graphRow, keyFrom, runFrom, type DopeRow, type GraphCh, type GraphDef, type RightClick } from "./sceneRows";
import { SceneObjects, bakeDrop, fxChoices, propChoices } from "./objects";
import { Campath, unwrap, type CamKey, type CamPose } from "./campath";
import { DEMO_API, demoInfo, deleteDemo, listDemos, r3, renameDemo, saveDemo, type Demo, type DemoInfo, type DemoListing, type DemoRecord, type Marker } from "./demo";
import { MAP_SHAPE, STAGE_SHAPE, mapShapeCell } from "../ui/mapShapes";
import { assetUrl } from "../assetMap";
import { jsonOnce } from "../jsonOnce";
import { AVAILABLE_MAPS, MovementConfig, mapIndexEntry } from "../config";
import type { DemoNet } from "./demoNet";
import { Post, type DofParams } from "./post";
import { DOF_DEFAULT, DOF_RANGE, DOF_REF, type Dof } from "./lookFile";
import { aeCameraKey, type AeCameraKey, type CameraOrigin } from "./aeCamera";
import { LAYERS, PASSES, Passes, hudKey, layerPasses, type PassFrame, type PassName } from "./passes";
import { BYTES_PER_PIXEL, type PixelFormat } from "./pixelFormat";
import type { UploadIn, UploadOut } from "./frameUpload.worker";
import { CROSSHAIR, CROSSHAIR_COLORS } from "../game/pbHud/layout";
import { HudCapture } from "./hudCapture";
import { renderOnTop } from "../render/onTop";
import { renderPbShadows, withMatricesDone } from "../render/pbShadow";
import { animSkelFor, charaChoices, charaNameFor, preloadCharacters, type CharVisual } from "../game/charModel";
import { DEATH_ASPECT, deathParts, deathPreview, disposeDeathPreview, type DeathPreview } from "./deathPicker";
import { preloadWeaponAnim3pv } from "../game/charAnimLib";
import { upperClassOf } from "../game/charAnim";
import { audioContext } from "../gameplay/soundMix";
import { pbBotSpeed } from "../game/botMove";
import { actorEquip, hatChoices, type HatChoice, type HatChoices } from "../game/charEquip";
import { WeaponDb } from "../weapons/data";
import { loadWeaponModelIndex } from "../weapons/worldModel";
import { esc, hexRgb, rgbHex } from "../ui/html";
import { iconOf, loadCrossIcons, paintRect } from "../ui/icons";
import { brightnessFactor, crosshairIndex } from "../gameplay/settings";
import { openModsPanel } from "./modsPanel";
import { showSettings } from "./settingsPanel";
import { AO_SMOOTH_MAX, aoOn } from "./lookFx";
import { CAM_RANGE, LookStage, deleteLook, listLooks, listSkies, readLook, writeLook, type Look } from "./looks";
import { MAT_MODES } from "../render/pbLighting";

export interface TheaterHost {
  game: Game;
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  /** game.update + physics step */
  simulate(dt: number): void;
  render(): void;
  exit(): void;
}

type Mode = "pov" | "third" | "free" | "dolly";
const SPEEDS = [0.05, 0.1, 0.2, 0.25, 0.5, 0.75, 1, 1.5, 2, 4, 8];
const SKIP = 5; // s per arrow press
// the timeline: ruler height, kill marker height, px between ruler labels (px); the closest zoom (s)
/** the timeline canvas's own height: the ruler and the Camera lane */
const TL_H = 46;
const TL_RULER = 18, TL_MARK = 6, TL_LABEL = 64, MIN_VIEW = 0.5;
const TL_PAD = 6; // the time axis inset from both edges: the in / out trim handles sit outside the range, even at the demo's ends
const RULER_STEPS = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
/** red, blue, no team (the world) */
const TEAM_CSS = ["#e0503f", "#4a8ef0", "#9a9a9a"];
/** a right-click menu line: an action, "-" a rule, any other text a heading */
type MenuItem = { label: string; on?: boolean; run: () => void } | string;
/** where a menu opens: a mouse event, or a button's bottom left */
type At = { clientX: number; clientY: number };
/** a row of a searchable picker (Theater.picker): `icon` an item id, `tag` a note at its end */
interface PickRow { label: string; run: () => void; on?: boolean; icon?: number; tag?: string; title?: string; badge?: string }
/** a titled group of rows; a `chip` one gets a filter button */
interface PickSection { key: string; title: string; rows: PickRow[]; chip?: boolean }
/** [RECRIADO] the model picker's groups: an accessory family by the character it is (the Cross base charas' names) */
const CHAR_OF_FAMILY: Record<string, string> = { SWAT_Male: "Acid Pol", SWAT_Female: "Keen Eyes", REBEL_Male: "Red Bulls", REBEL_Female: "Tarantula", ViperRed: "Viper Red" };
type CharaChoice = Awaited<ReturnType<typeof charaChoices>>[number];
/** the model picker's sections: one chip per character family (hatChoices familyOf), else per the label's first word.
 * CHARA_ICON = the box its rows' shop icons are drawn in (Cross item_cha cells, 134x78) */
const CHARA_ICON: [number, number] = [36, 21];
function modelSections(charas: readonly CharaChoice[], familyOf: HatChoices["familyOf"], row: (c: CharaChoice) => PickRow): PickSection[] {
  const groups = new Map<string, PickRow[]>();
  for (const c of charas) {
    const fam = familyOf[c.name], g = fam ? CHAR_OF_FAMILY[fam] ?? fam : c.label.split(" ")[0];
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(row(c));
  }
  return [...groups].sort(([x], [y]) => x.localeCompare(y)).map(([g, rows]) => ({ key: g, title: g, rows, chip: true }));
}
/** the selection, kept with each undo step (Blender); cam: indices into that step's nodes */
type Picks = { actor: string | null; multi: string[]; keys: { r: number; o: number }[]; blocks: { r: number; a: number; b: number }[]; sel: number; cam: number[]; graph?: GPick[] };
/** stage: the camera track and markers as JSON, on a step that changes them too (Discard) */
type Snap = SceneSnap & { edits: string; io: [number, number]; label?: string; pick?: Picks; stage?: string; clean?: number };
/** a campath / range undo step: its state as JSON (compared to tell a no-op) and the selection then */
type CamStep = { cam: string; pick: Picks };
/** a death a block edit moved: where it started, its clip, and where it starts now (each block moves by its own amount) */
type DeathMove = { t: number; clip: string | number; at: number };

const STEP_DELAY = 300, STEP_RATE = 30; // a held Ctrl + arrow: ms before it repeats, then ticks per second
const ZOOMS = [0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const ZOOM_KEY = "mvm.uiZoom";
/** the panel sizes the grips set, kept across visits */
const SIZE_KEY = "mvm.panelSizes", SIDE_W = 300;
const demoEdits = (d: Demo) => JSON.stringify({ deaths: d.deaths, charas: d.charas, hats: d.hats, names: d.names });

type WeaponChoices = { list: { itemId: number; label: string; group: string; slot: number }[]; names: Map<number, string>; db: WeaponDb };
let weaponChoicesP: Promise<WeaponChoices> | null = null;
/** every weapon the client shows, primary first, for the actor editor's weapon swap; loaded once */
function weaponChoices(): Promise<WeaponChoices> {
  return (weaponChoicesP ??= loadWeaponChoices().catch((e) => { weaponChoicesP = null; console.warn("[theater] weapon list", e); throw e; }));
}
async function loadWeaponChoices(): Promise<WeaponChoices> {
  const db = new WeaponDb();
  const [models] = await Promise.all([loadWeaponModelIndex(), db.load("/assets/cross/weapons/weapons.json")]);
  const looks = new Map<string, Set<string>>(), out: { itemId: number; label: string; group: string; slot: number; model: string }[] = [];
  for (const w of db.all().sort((a, b) => a.slot - b.slot || a.name.localeCompare(b.name) || a.id - b.id)) {
    const model = models.find((m) => m.itemIds?.includes(w.id))?.id ?? "", seen = looks.get(w.name) ?? new Set<string>();
    looks.set(w.name, seen);
    // a timed / event copy is the same gun, unless its right click differs (HK45 Dual 214007 crosses its pistols, 202025 does not)
    const as = `${model}|${w.pb?.extType ?? ""}`;
    if (seen.has(as)) continue;
    seen.add(as);
    out.push({ itemId: w.id, label: w.name, group: w.slotName, slot: w.slot - 1, model }); // weapons.json slots count from 1, PlayerState.weaponSlot from 0
  }
  // a name left with several looks (KrissSuperV, its _EV and _D) says which model each is
  const list = out.map((o) => (new Set([...looks.get(o.label)!].map((k) => k.split("|")[0])).size > 1 && o.model ? { ...o, label: `${o.label} (${o.model})` } : o));
  return { list, names: new Map(db.all().map((w) => [w.id, w.name])), db };
}

const ICON = {
  focus: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/>',
  camera: '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="M16 10.5l6-3.5v10l-6-3.5z"/>',
  visuals: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  render: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5" fill="currentColor"/>',
  scene: '<path d="M12 2l9 5v10l-9 5-9-5V7z"/><path d="M3 7l9 5 9-5M12 12v10"/>',
  controls: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7.5 14h9"/>',
  play: '<path d="M7 4.5v15l12-7.5z" fill="currentColor"/>',
  pause: '<rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/>',
  back: '<path d="M19 5v14L9 12z" fill="currentColor"/><path d="M5 5v14"/>',
  fwd: '<path d="M5 5v14l10-7z" fill="currentColor"/><path d="M19 5v14"/>',
  magnet: '<path d="M6 15l-4-4 6.75-6.77a7.79 7.79 0 0 1 11 11L13 22l-4-4 6.39-6.36a2.14 2.14 0 0 0-3-3L6 15"/><path d="M5 8l4 4"/><path d="M12 15l4 4"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
  loop: '<path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/>',
};
const TABS = { camera: "Camera", scene: "Scene", visuals: "Visuals", render: "Render", controls: "Controls" };
const MODES: [Mode, string, string][] = [["pov", "POV", "First person (F2)"], ["third", "Third", "Third person (F3)"], ["free", "Free", "Free camera (F)"], ["dolly", "Dolly", "Ride the campath (J)"]];
// common output sizes; the viewport takes the picked one's shape
const icon = (k: keyof typeof ICON, size = 14) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON[k]}</svg>`;
const TEAM = [{ name: "Red", color: "#d33a2c" }, { name: "Blue", color: "#2c6fd3" }];
/** the scene's objects (scene.ts ActorKind) as the Scene tab lists them */
const KIND: Record<ActorKind, { label: string; color: string }> = { prop: { label: "Prop", color: "#9aa3ad" }, light: { label: "Light", color: "#f0d860" }, fx: { label: "FX", color: "#f07a30" } };

const FREE_SPEED = 6; // m/s
const LOOK = 0.0025; // rad per mouse px at 70 deg
// an exact seek replays this much from a reset world at a fixed step: longer than any death, reload or flinch clip
const WARM = 3, WARM_STEP = 1 / 60;
// a smoke grenade's cloud (the longest effect, 13.6 s) is over this long after it went off: the exact seek's pre-roll
// grows the clouds of the time before its replay
const LINGER = 15;
// the 3D campath draws over the world (no depth test): a path through a wall stays visible
const vizMat = (o: THREE.MeshBasicMaterialParameters) => new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false, transparent: true, ...o });
// path colour runs with time: amber at the first node, blue at the last
const PATH_A = new THREE.Color(0xf0a830), PATH_B = new THREE.Color(0x5aa0ff);
const TINT_MAT = vizMat({ vertexColors: true, opacity: 0.9, side: THREE.DoubleSide }), FILL_MAT = vizMat({ color: 0xffffff, opacity: 0.1, side: THREE.DoubleSide });
/** the interpolations a key can have, in the order T cycles them */
const IPS: readonly Interp[] = ["bezier", "ease", "linear", "constant"];
const IP_LABEL: Record<Interp, string> = { bezier: "Bezier (smooth through)", ease: "Ease in / out", linear: "Linear", constant: "Constant (hold)" };
/** a box being dragged to pick (dope sheet, graph, Camera lane): a light fill with a dashed edge, as Blender draws it */
const selBox = (g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void => {
  g.fillStyle = "rgba(255,255,255,.1)"; g.fillRect(x, y, w, h);
  g.save(); g.setLineDash([4, 3]); g.strokeStyle = "rgba(255,255,255,.7)"; g.lineWidth = 1; g.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w) - 1, Math.round(h) - 1); g.restore();
};
/** a key picked in the graph, on one curve */
type GPick = { o: number; c: GraphCh };
/** the channels a move or turn sets (the rest held) */
const NUM_KEYS: readonly string[] = ["x", "y", "z", "yaw", "pitch"];
/** a panel key button's mark: the key's blend by shape, as on the dope sheet (hollow: no key here) */
const kdMark = (ip: Interp | null): string => {
  const d = ip === "bezier" ? "M5 1.2a3.8 3.8 0 1 1 0 7.6a3.8 3.8 0 1 1 0-7.6Z" : ip === "constant" ? "M1.8 1.8H8.2V8.2H1.8Z" : ip === "ease" ? "M1.8 1H8.2L5 5L8.2 9H1.8L5 5Z" : "M5 .8L9 5L5 9.2L1 5Z";
  return `<svg viewBox="0 0 10 10" width="11" height="11"><path d="${d}" ${ip ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="1.2"'}/></svg>`;
};
/** a panel key button's state: its key row (Position, Rotation, Health) keyed at the playhead, or animated somewhere */
const kdState = (a: SceneActor, k: Key | undefined, c: Chan, sc: Scene): { ip: Interp | null; cls: string } => {
  const R = KEYROWS.find((r) => r.chans.includes(c)), cs = R ? R.chans : [c], on = k && cs.find((x) => k.v[x] !== undefined), ip = on ? ipOf(k, on) : null;
  return { ip, cls: `kd ${ip ? "here" : cs.some((x) => sc.animated(a, x)) ? "anim" : ""}` };
};
/** a dope row's line: the first row sharing its lane (a lane's rows draw and hit on one line) */
const headOf = (i: number): number => { const l = DOPE[i]?.lane; return l ? DOPE.findIndex((r) => r.lane === l) : i; };
/** the rows on a line, by its head */
const membersOf = (h: number): number[] => { const l = DOPE[h]?.lane; return l ? DOPE.flatMap((r, i) => (r.lane === l ? [i] : [])) : [h]; };
/** the line a shown row code is drawn on (key rows are their own) */
const lineOf = (r: number): number => (r >= 0 && r < KR ? headOf(r) : r);
/** the Action row's actions, as its block menu offers them */
const ACTIONS: readonly [NonNullable<PlayerState["torsoAction"]>, string][] = [["reload", "Reload"], ["ready", "Grenade ready"], ["plant", "Plant"], ["defuse", "Defuse"]];
const LINE_MAT = new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false, transparent: true, opacity: 0.95 });
const HEAD_MAT = vizMat({ color: 0xffffff }), HALO_MAT = vizMat({ color: 0xffffff, opacity: 0.4 });
const PATH_PTS = new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, vertexColors: true, depthTest: false, depthWrite: false, transparent: true });
const KEY_PTS = new THREE.PointsMaterial({ size: 7, sizeAttenuation: false, vertexColors: true, depthTest: false, depthWrite: false, transparent: true });
const paint = <G extends THREE.BufferGeometry>(g: G, c: THREE.Color): G =>
  g.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: g.attributes.position.count }, () => c.toArray()).flat(), 3)) as G;
function nodeLabel(text: string, c: THREE.Color, cache: Map<string, THREE.SpriteMaterial>): THREE.Sprite {
  const key = `${text}|${c.getHexString()}`;
  let mat = cache.get(key);
  if (!mat) cache.set(key, (mat = new THREE.SpriteMaterial({ map: labelTexture(text, c), depthTest: false, depthWrite: false, transparent: true })));
  const sp = new THREE.Sprite(mat);
  sp.scale.setScalar(0.16);
  return sp;
}
function labelTexture(text: string, c: THREE.Color): THREE.CanvasTexture {
  const cv = document.createElement("canvas"), x = cv.getContext("2d")!;
  cv.width = cv.height = 64;
  x.fillStyle = "rgba(14,16,20,.85)"; x.strokeStyle = `#${c.getHexString()}`; x.lineWidth = 5;
  x.beginPath(); x.arc(32, 32, 27, 0, Math.PI * 2); x.fill(); x.stroke();
  x.fillStyle = "#fff"; x.font = "bold 30px Segoe UI,Arial,sans-serif"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(text, 32, 34);
  return new THREE.CanvasTexture(cv);
}
function disposeViz(o: THREE.Object3D): void {
  o.traverse((x) => (x as THREE.Mesh).geometry?.dispose());
}
// demo editor selection: back faces of each mesh pushed out along the skinned normals in view space, scaled by depth so the
// outline keeps about the same width on screen whatever the model's units or distance
const OUTLINE_MAT = new THREE.MeshBasicMaterial({ color: 0xf0a830, side: THREE.BackSide });
OUTLINE_MAT.onBeforeCompile = (s) => {
  s.vertexShader = s.vertexShader.replace("#include <project_vertex>", `#include <project_vertex>
#ifndef USE_SKINNING
vec3 objectNormal = normal;
#endif
mvPosition.xyz += normalize(normalMatrix * objectNormal) * -mvPosition.z * 0.004;
gl_Position = projectionMatrix * mvPosition;`);
};
// IWXMVM's capture rates: CoD steps its clock in whole ms, so 1000 / fps is an integer; the high ones are for frame-blended motion blur
const FRAMERATES = [50, 100, 125, 250, 500, 1000];
// the render tab's pass list: what each file holds (alpha = the format keeps a matte) and a swatch of what it looks like
// 30 x 20 pictures: a street with a crate (world), a player, a first-person gun; the mattes over a checkerboard where the
// format keeps alpha, else over the green they are keyed on
const WORLD_SVG = `<rect width="30" height="11" fill="#a9c8e4"/><rect y="8" width="30" height="3" fill="#cadded"/>
  <path d="M0 11V7h4V5h3v6h2V6h4v5h3V8h3v3z" fill="#8193a6"/><rect y="11" width="30" height="9" fill="#7d6e52"/>
  <path d="M15 11L8 20M15 11l7 9" stroke="#9a8866" stroke-width=".8"/><path d="M0 5.5l5 1.6v9.2L0 18.5z" fill="#6f6152"/>
  <path d="M21 9h7v8h-7z" fill="#a8743f"/><path d="M21 9h7v1.3h-7z" fill="#c78d52"/><path d="M21 10.3l7 6.7m0-6.7l-7 6.7" stroke="#87592e" stroke-width=".6"/>`;
const PLAYER_SVG = `<path d="M12.6 13.4h2.2l-.4 5.8h-1.9zm2.6 0h2.2l.3 5.8h-1.9z" fill="#36414f"/>
  <path d="M12.2 8.3q2.8-1.5 5.6 0l.5 5.3h-6.6zm0 .2l-1.7 4.7 1.4.4 1.2-3.9zm5.6 0l1.7 4.7-1.4.4-1.2-3.9z" fill="#b94a3c"/>
  <circle cx="15" cy="5.3" r="2.2" fill="#e2b48c"/><path d="M12.8 5a2.2 2.2 0 0 1 4.4 0q-2.2-1.3-4.4 0z" fill="#4a3426"/>`;
const GUN_SVG = `<path d="M30 13.6L16.2 8.1l-1.1 1.6L28.6 17z" fill="#5d636d"/><path d="M30 13.6L16.2 8.1l.3-.6 13.5 5.2z" fill="#949ba6"/>
  <path d="M23.3 12.1l-1.5 4 1.9.8 1.3-3.7z" fill="#454a52"/><path d="M23.6 15.6q2.2-1.7 4.4.3l2 1.1V20h-7.2z" fill="#d9a77e"/>
  <path d="M26 17.6l4-1.1V20h-5z" fill="#4b5a44"/>`;
const HUD_SVG = `<path d="M15 6.5v3m0 4v3m-5-5h3m4 0h3" stroke="#5cf03c" stroke-width="1.1"/><rect x="1" y="1" width="7" height="7" rx=".6" fill="#26303a" stroke="#9aa3ad" stroke-width=".5"/>
  <circle cx="4.5" cy="4.5" r=".9" fill="#5cf03c"/><rect x="20" y="14" width="9" height="5" rx=".6" fill="#2b2f36" stroke="#9aa3ad" stroke-width=".5"/><path d="M21.5 16.5h3" stroke="#8eb740" stroke-width="1.4"/>`;
const CHECK_SVG = Array.from({ length: 24 }, (_, i) => `<rect x="${(i % 6) * 5}" y="${Math.floor(i / 6) * 5}" width="5" height="5" fill="${(i % 6 + Math.floor(i / 6)) % 2 ? "#2e3036" : "#4a4d55"}"/>`).join("");
const svg = (inner: string) => `<svg viewBox="0 0 30 20" width="30" height="20">${inner}</svg>`;
const matteSvg = (alpha: boolean, inner: string, key = "#14b814") => svg((alpha ? CHECK_SVG : `<rect width="30" height="20" fill="${key}"/>`) + inner);
/** the HUD's screen colour (passes.ts hudKey) by the crosshair colour set in the options, as PbHud draws it */
const hudKeyNow = () => { const i = crosshairIndex(); return hudKey(i === null ? CROSSHAIR.color : CROSSHAIR_COLORS[i] ?? CROSSHAIR.color); };
const KEY_NAMES: Record<string, string> = { "1,0,1": "magenta", "0,0,1": "blue" };
/** swatch: an svg, or a CSS background */
const PASS_INFO: Record<PassName, { label: string; note: (alpha: boolean) => string; swatch: (alpha: boolean) => string }> = {
  default: { label: "Default", note: () => "The frame as you see it",
    swatch: () => svg(`${WORLD_SVG}<g transform="translate(-3.5 2.6) scale(.82)">${PLAYER_SVG}</g><g transform="translate(9 6) scale(.7)">${GUN_SVG}</g>`) },
  world: { label: "World", note: () => "Map only: no players or effects", swatch: () => svg(WORLD_SVG) },
  players: { label: "Players", note: (a) => (a ? "Alpha matte" : "On green screen"), swatch: (a) => matteSvg(a, PLAYER_SVG) },
  viewmodel: { label: "Viewmodel", note: (a) => `Arms, gun and its flash · ${a ? "premultiplied alpha" : "on green"}`, swatch: (a) => matteSvg(a, GUN_SVG) },
  hud: { label: "HUD", note: (a) => `The player's own HUD: crosshair, radar, kill feed · ${a ? "alpha matte" : `on ${KEY_NAMES[hudKeyNow().join()]} (its own green rules out green)`}`, swatch: (a) => matteSvg(a, HUD_SVG, `rgb(${hudKeyNow().map((v) => v * 255).join()})`) },
  effects: { label: "Effects", note: (a) => `Flashes, smoke, tracers ${a ? "· premultiplied alpha" : "on black"}`,
    swatch: () => "radial-gradient(circle at 55% 50%,#fff6d0 0 9%,#ffb84a 20%,rgba(255,120,20,.35) 38%,transparent 58%),#050505" },
  depth: { label: "Depth", note: () => "16-bit · white near, black far", swatch: () => "linear-gradient(90deg,#f2f2f2,#101010)" },
  normals: { label: "Normals", note: () => "Surface direction, view space", swatch: () => "linear-gradient(135deg,#9a80ff,#7f7fff 35%,#80ffa8 70%,#ff9a80)" },
  wireframe: { label: "Wireframe", note: () => "Mesh edges on black, hidden lines removed",
    swatch: () => svg(`<rect width="30" height="20" fill="#050505"/><path d="M2 18L10 3l8 15zM10 3l16 3-8 12 10-1-2-11" fill="none" stroke="#e8e8e8" stroke-width=".8"/>`) },
};
// the camera row: a movie camera on its tripod, over the dark of a 3D viewport
const CAMERA_SWATCH = svg(`<rect width="30" height="20" fill="#20242b"/><path d="M0 16h30M6 20l4-4m10 0l4 4" stroke="#3a404a" stroke-width=".7"/>
  <rect x="8" y="6" width="11" height="7" rx="1" fill="#9aa3ad"/><path d="M19 8.2l4.5-2.2v7l-4.5-2.2z" fill="#c9ced6"/><circle cx="11" cy="4.4" r="1.9" fill="#6c7480"/><circle cx="15.6" cy="4.4" r="1.9" fill="#6c7480"/>
  <path d="M13.5 13v3.4M13.5 16.4l-3 3.2m3-3.2l3 3.2" stroke="#9aa3ad" stroke-width=".9"/>`);
/** layers only first person draws: his gun and his HUD */
const povOnly = (p: PassName) => p === "viewmodel" || p === "hud";
const LINK = `<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6.5 9.5l3-3M7 4.5l1.3-1.3a2.6 2.6 0 0 1 3.7 3.7L10.7 8.2M9 11.5l-1.3 1.3a2.6 2.6 0 0 1-3.7-3.7L5.3 7.8"/></svg>`;
/** a padlock: shut while the in / out points follow the campath */
const lockIcon = (shut: boolean) => `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="${shut ? "M5 7.5V5.2a3 3 0 0 1 6 0v2.3" : "M5 7.5V5.2a3 3 0 0 1 5.9-.8"}"/><rect x="3" y="7.5" width="10" height="6.5" rx="1.5" fill="currentColor" stroke="none"/></svg>`;
const EYE = `<svg viewBox="0 0 16 16" width="15" height="15"><path d="M1 8s2.6-4.6 7-4.6S15 8 15 8s-2.6 4.6-7 4.6S1 8 1 8z" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="8" r="2.1" fill="currentColor"/></svg>`;
const CODECS: [string, string][] = [["prores4444xq", "ProRes 4444 XQ"], ["prores4444", "ProRes 4444"], ["prores422hq", "ProRes 422 HQ"],
  ["prores422", "ProRes 422"], ["prores422lt", "ProRes 422 LT"]];

const CSS = `
#mvm{--bg1:#171a1e;--bg2:#1f2328;--bg3:#2a2f35;--ln:#2b3036;--tx:#d6dae0;--mu:#878f99;--am:#f2a93b;--amd:#3b2f1b;--rec:#e2452f;
  position:fixed;inset:0;pointer-events:none;font:12.5px/1.45 Bahnschrift,"Segoe UI",system-ui,sans-serif;color:var(--tx);z-index:50;user-select:none;font-variant-numeric:tabular-nums}
body.mvm-on{background:#0d0f12}body.mvm-on #app{overflow:hidden}
#mvm.off>:not(.mvm-toast):not(.prog){display:none}#mvm.rendering .prev{display:none!important}
#mvm>.shell,#mvm>.cmenu{zoom:var(--ui-zoom,1)}
#mvm .p{pointer-events:auto;background:var(--bg1);border:1px solid var(--ln);border-radius:6px}
#mvm button,#mvm select,#mvm input{font:inherit;color:var(--tx);background:var(--bg2);border:1px solid var(--ln);border-radius:4px;padding:3px 8px;outline:none}
#mvm button:hover{background:var(--bg3)}#mvm button.on{background:var(--am);border-color:var(--am);color:#1a1408}
#mvm :is(button,select,input):focus-visible{box-shadow:0 0 0 2px rgba(242,169,59,.55)}
#mvm input[type=range]{accent-color:var(--am);padding:0;border:0;background:none}#mvm input[type=checkbox]{accent-color:var(--am);width:16px;height:16px;margin:0;padding:0}#mvm input[type=color]{padding:1px 2px;width:32px;height:24px}
#mvm .hint{color:var(--mu)}#mvm .grow{flex:1}
#mvm .shell{position:absolute;inset:0;display:grid;grid-template:"bar bar bar" 38px "stage side rail" minmax(0,1fr) "dock dock dock" auto/minmax(0,1fr) var(--side-w,300px) 54px}
#mvm .grip{position:absolute;z-index:3;pointer-events:auto}#mvm .grip:hover,#mvm .grip.on{background:rgba(240,168,48,.45)}
#mvm .grip.h{left:0;right:0;top:-3px;height:6px;cursor:ns-resize}#mvm .grip.v{top:0;bottom:0;left:-3px;width:6px;cursor:ew-resize}
#mvm .shell>.p{border:0;border-radius:0}
#mvm .shell>.mbar{grid-area:bar;display:flex;align-items:center;gap:12px;padding:0 10px 0 14px;border-bottom:1px solid var(--ln)}
#mvm .brand{font-weight:600;color:var(--am)}#mvm .dname{font-weight:600;max-width:46ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#mvm .zoom{display:flex}#mvm .zoom button{border-radius:0;min-width:26px}
#mvm .zoom button:first-child{border-radius:4px 0 0 4px}#mvm .zoom button:last-child{border-radius:0 4px 4px 0}#mvm .zoom button+button{margin-left:-1px}
#mvm .zoom [data-a="zoomReset"]{min-width:48px}
#mvm .stage{grid-area:stage;display:flex;flex-direction:column;min-width:0;min-height:0}
#mvm .slate{pointer-events:auto;display:flex;align-items:center;gap:8px;padding:10px 16px 0;min-width:0}
#mvm .seg{display:flex}#mvm .seg button{border-radius:0;margin-left:-1px;min-width:52px}
#mvm .seg button:first-child{border-radius:4px 0 0 4px;margin-left:0}#mvm .seg button:last-child{border-radius:0 4px 4px 0}
#mvm .slate select{max-width:180px}
#mvm .spec{display:flex;gap:12px;color:var(--mu);white-space:nowrap}
#mvm .view{flex:1;min-height:0;margin:12px 16px 16px}
#mvm .frame{position:fixed;pointer-events:none;outline:1px solid rgba(255,255,255,.07)}
#mvm .frame i{position:absolute;width:16px;height:16px;border:0 solid var(--am)}
#mvm .frame i:nth-child(1){left:-7px;top:-7px;border-width:2px 0 0 2px}#mvm .frame i:nth-child(2){right:-7px;top:-7px;border-width:2px 2px 0 0}
#mvm .frame i:nth-child(3){right:-7px;bottom:-7px;border-width:0 2px 2px 0}#mvm .frame i:nth-child(4){left:-7px;bottom:-7px;border-width:0 0 2px 2px}
#mvm .frame.pv i{border-color:#7fb3ff}
#mvm .prev{display:flex;gap:8px;align-items:center;padding:2px 3px 2px 10px;border:1px solid #4a74b0;border-radius:4px;background:#1a2433;white-space:nowrap}
#mvm .prev b{color:#9cc4ff;font-weight:600}#mvm .prev button{padding:0 6px;background:none;border:0}
#mvm .shell>.side{grid-area:side;position:relative;display:flex;flex-direction:column;min-height:0;border-left:1px solid var(--ln)}
#mvm .ttl{margin:0;padding:13px 14px 9px;font-size:15px;font-weight:600}
#mvm .body{padding:4px 14px 14px;overflow:auto;display:flex;flex-direction:column;gap:7px;min-height:0}#mvm .body>*{flex-shrink:0}
#mvm .foot{flex:none;padding:10px 14px 14px;border-top:1px solid var(--ln);display:flex;flex-direction:column;gap:7px}#mvm .foot:empty{display:none}
#mvm .shell>.rail{grid-area:rail;display:flex;flex-direction:column;gap:2px;padding:8px 5px;border-left:1px solid var(--ln);background:#14171a}
#mvm .rail button{display:flex;flex-direction:column;align-items:center;gap:3px;padding:8px 0 5px;border:0;border-radius:5px;background:none;color:var(--mu);font-size:10.5px}
#mvm .rail button:hover{background:var(--bg2);color:var(--tx)}#mvm .rail button.on{background:var(--amd);color:var(--am)}
#mvm .shell>.dock{grid-area:dock;position:relative;border-top:1px solid var(--ln);padding:7px 14px 12px;display:flex;flex-direction:column;gap:7px}
#mvm .ctl{display:flex;align-items:center;gap:5px}
#mvm .tp{width:30px;height:28px;padding:0;display:grid;place-items:center}#mvm .tp[disabled]{opacity:.4;cursor:default}#mvm .tp.play{width:40px}
#mvm .tc{font-size:20px;font-weight:600;margin-left:10px;min-width:84px}
#mvm .spd{position:relative;margin-left:10px}#mvm .speed{width:54px;padding:1px 0;text-align:center;border-radius:9px;background:none;color:var(--mu)}#mvm .speed.on{color:var(--am);border-color:var(--am);background:none}
#mvm .spop{position:absolute;bottom:calc(100% + 10px);left:50%;transform:translateX(-50%);width:250px;padding:10px 12px 9px;display:flex;flex-direction:column;gap:6px;z-index:2;box-shadow:0 10px 28px rgba(0,0,0,.5)}
#mvm .spop[hidden]{display:none}#mvm .spop b{font-size:18px;font-weight:600}#mvm .spop input{width:100%;margin:2px 0}
#mvm .sticks{position:relative;height:16px;margin:0 8px;font-size:11px}#mvm .sticks button{position:absolute;transform:translateX(-50%);padding:0 3px;border:0;background:none;color:var(--mu)}
#mvm .sticks button:hover{color:var(--tx)}
#mvm .range{display:flex;align-items:center;gap:14px;color:var(--mu)}#mvm .range b{color:var(--tx);font-weight:400}#mvm .range.locked b{color:var(--mu)}
#mvm .lk{display:grid;place-items:center;padding:0 6px;color:var(--mu)}#mvm .range .lk{width:22px;height:20px;padding:0;border-color:transparent;background:none}#mvm .range .lk:hover{color:var(--tx)}
#mvm .lk.on,#mvm .range .lk.on{color:var(--am);background:var(--amd);border-color:#c47f12}
#mvm .rng button[disabled]{opacity:.4;cursor:default}#mvm .rng button[disabled]:hover{background:var(--bg2)}#mvm .lk.pend{opacity:.55}#mvm .fitlk{display:flex}#mvm .fitlk>button:first-child{border-radius:4px 0 0 4px}#mvm .fitlk>.lk{margin-left:-1px;border-radius:0 4px 4px 0}
#mvm .sect .lkd{display:inline-flex;align-items:center;gap:4px;color:var(--am)}
#mvm .tracks{display:grid;grid-template-columns:96px minmax(0,1fr)}
#mvm .lanes{display:grid;grid-template-rows:18px 1fr;color:var(--mu);font-size:11.5px}
#mvm .lanes span{display:flex;align-items:center;gap:6px;border-top:1px solid var(--ln)}#mvm .lanes span:first-child{border:0}
#mvm .lanes i{font-style:normal;color:#5d646d;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#mvm .chr{display:grid;grid-template-columns:74px minmax(0,1fr) 22px;gap:6px;align-items:center}#mvm .chr>label{color:var(--mu)}
#mvm .side input[type=number][data-ch]{cursor:ew-resize}#mvm .side input[type=number][data-ch]:focus{cursor:text}
#mvm .chr .v{display:flex;gap:3px;min-width:0}#mvm .chr .v>*{flex:1;min-width:0}#mvm .chr .v>input[type=checkbox]{flex:none}#mvm .chr .v>input[type=number]{padding:3px 3px;font-size:11.5px}
#mvm .kd{width:22px;height:20px;padding:0;border:0;background:none;color:#5d646d;font-size:13px;line-height:1}
#mvm .kd.anim{color:#c9a040}#mvm .kd.here{color:#f0c040}#mvm .kd:hover{background:var(--bg3)}
#mvm .item .kc{color:#6c717a;font-size:11px}
#mvm .tlwrap{position:relative;min-width:0}
#mvm canvas.tl{width:100%;height:${TL_H}px;cursor:pointer;display:block;border-radius:3px;background:#121417}
#mvm .dope{margin-top:-6px}#mvm .dope[hidden]{display:none}#mvm .dope .lanes{grid-template-rows:none;grid-auto-rows:var(--ds-row,${DS_ROW}px)}#mvm .dope .lanes span{font-size:10.5px;line-height:var(--ds-row,${DS_ROW}px);overflow:hidden}
#mvm canvas.ds{width:100%;height:${DS_ROW}px;display:block;border-radius:3px;background:#121417;cursor:pointer}
#mvm .cmenu{position:fixed;z-index:5;min-width:180px;max-height:60vh;overflow:auto;padding:4px;display:flex;flex-direction:column;box-shadow:0 10px 28px rgba(0,0,0,.5)}#mvm .cmenu[hidden]{display:none}
#mvm .cmenu button{border:0;background:none;text-align:left;padding:3px 10px 3px 22px;border-radius:3px;position:relative;white-space:nowrap}#mvm .cmenu button:hover{background:var(--bg3)}
#mvm .cmenu button.on{background:none;color:var(--am)}#mvm .cmenu button.on:hover{background:var(--bg3)}#mvm .cmenu button.on::before{content:"✓";position:absolute;left:7px}
#mvm .wpick{display:flex;flex-direction:column;width:340px;max-height:calc(60vh - 8px)}#mvm .wpick .wq{margin:2px 2px 6px;padding:5px 8px}
#mvm .wcat{display:flex;flex-wrap:wrap;gap:3px;margin:0 2px 6px}#mvm .cmenu .wcat button{padding:2px 9px;border:1px solid var(--ln);border-radius:10px;font-size:11px;color:var(--mu)}#mvm .cmenu .wcat button.on{color:var(--am);border-color:var(--am)}#mvm .cmenu .wcat button.on::before{content:none}
#mvm .wlist{overflow:auto;display:flex;flex-direction:column;min-height:0}#mvm .cmenu .wlist button{display:flex;align-items:center;gap:8px}#mvm .cmenu .wlist button.act{background:var(--bg3)}#mvm .wlist [hidden],#mvm .cmenu .wlist button[hidden]{display:none}
#mvm .wbox{position:relative;width:60px;height:20px;flex:none}#mvm .wbox i{position:absolute}#mvm .wlist .wn{flex:1;overflow:hidden;text-overflow:ellipsis}#mvm .wlist em{font-style:normal;font-size:10.5px;color:var(--mu)}#mvm .wlist .wbadge{flex:none;font-weight:400;font-size:10px;padding:0 5px;border:1px solid var(--ln);border-radius:8px;color:var(--am)}#mvm .cmenu h6{margin:4px 8px 2px;font-size:11px;font-weight:600;color:var(--mu)}#mvm .cmenu hr{border:0;border-top:1px solid var(--ln);margin:3px 0;width:100%}
#mvm .cmenu:has(.dpick){max-height:86vh}#mvm .dpick{display:flex;flex-direction:column;gap:6px;padding:2px}
#mvm .dhead{display:flex;gap:12px;align-items:stretch;position:sticky;top:-4px;z-index:1;background:var(--bg2);padding:4px 0 6px;border-bottom:1px solid var(--ln)}
#mvm .dlive{flex:none;width:216px;height:162px;border-radius:4px;background:radial-gradient(ellipse at 50% 70%,#2c3238,#1a1d21 75%)}#mvm .dlive canvas{display:block}
#mvm .dinfo{display:flex;flex-direction:column;gap:4px;flex:none;width:190px;padding-top:4px}#mvm .dinfo b{font-size:14px;color:var(--tx)}#mvm .dinfo span{font-size:11.5px;color:var(--mu);line-height:1.35}
#mvm .cmenu .dauto{margin-top:auto;padding:5px 10px 5px 22px;border:1px solid var(--ln);border-radius:4px;white-space:normal}#mvm .cmenu .dauto.on{border-color:var(--am)}
#mvm .dtabs{display:flex;gap:2px}#mvm .cmenu .dtabs button{padding:3px 12px;border-radius:3px;color:var(--mu)}#mvm .cmenu .dtabs button.on{color:var(--tx);background:var(--bg3)}#mvm .cmenu .dtabs button.on::before{content:none}
#mvm .drow{display:flex;align-items:flex-start;gap:8px}#mvm .drow>b{flex:none;width:40px;padding-top:24px;font-size:11px;font-weight:600;color:var(--mu)}#mvm .drow>div{display:flex;flex-wrap:wrap;gap:4px;max-width:${6 * 96}px}
#mvm .cmenu .dt{display:flex;flex-direction:column;align-items:center;gap:1px;padding:3px;border:1px solid transparent;border-radius:4px;font-size:11px;color:var(--mu)}#mvm .cmenu .dt canvas{width:84px;height:63px;border-radius:3px;background:#1a1d21}
#mvm .cmenu .dt:hover{background:var(--bg3);color:var(--tx)}#mvm .cmenu .dt.on{border-color:var(--am);color:var(--am)}#mvm .cmenu .dt.on::before{content:none}#mvm .cmenu .ddel{align-self:flex-start}
#mvm .side button.pick{flex:1;min-width:0;display:flex;align-items:center;gap:6px;text-align:left}#mvm .pick .wn{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#mvm .pick em{font-style:normal;font-size:10.5px;color:var(--am)}#mvm .pick::after{content:"▾";color:var(--mu)}#mvm .pick[disabled]{color:var(--mu);cursor:default}#mvm .pick[disabled]:hover{background:var(--bg2)}
#mvm .graph{margin-top:-6px}#mvm .graph[hidden]{display:none}#mvm canvas.ge{width:100%;height:150px;display:block;border-radius:3px;background:#121417;cursor:crosshair}
#mvm .glanes{display:flex;flex-direction:column;gap:1px;font-size:11px;color:var(--mu);padding-top:3px}#mvm .glanes label{display:flex;gap:4px;align-items:center}#mvm .glanes label[hidden]{display:none}#mvm .glanes i{width:8px;height:8px;border-radius:2px;display:inline-block}
#mvm .tlhov{position:absolute;left:0;top:${TL_RULER}px;bottom:0;width:1px;display:none;will-change:transform;background:rgba(255,255,255,.35);pointer-events:none}
#mvm .dstip{position:absolute;left:0;top:0;z-index:4;display:none;padding:4px 8px;background:var(--bg1);border:1px solid var(--ln);border-radius:4px;white-space:nowrap;pointer-events:none;font-size:11.5px;line-height:1.4}#mvm .dstip b{color:var(--tx)}#mvm .dstip i{font-style:normal;color:var(--mu)}
#mvm .tltip{position:absolute;left:0;bottom:calc(100% + 4px);display:none;will-change:transform;padding:4px 8px;background:var(--bg1);border:1px solid var(--ln);border-radius:4px;white-space:nowrap;pointer-events:none;font-size:11.5px}
#mvm .row{display:flex;gap:6px;align-items:center}#mvm .row>label{flex:0 0 74px;color:var(--mu)}
#mvm .hd{font-weight:600;margin-top:6px;padding-top:9px;border-top:1px solid var(--ln)}
#mvm .list{display:flex;flex-direction:column;gap:1px}
#mvm .item{display:flex;gap:7px;padding:3px 6px;border-radius:4px;cursor:pointer;align-items:center}
#mvm .item:hover{background:var(--bg2)}#mvm .item.on{background:var(--amd)}
#mvm .dot{width:8px;height:8px;border-radius:50%;flex:none}
#mvm .keys{border-collapse:collapse}#mvm .keys td{padding:3px 6px;vertical-align:top;border-top:1px solid #22262b}
#mvm .keys td:first-child{color:var(--am);font-weight:600;white-space:nowrap}
#mvm .keys tr.kh td{color:var(--tx);font-weight:600;padding-top:12px;border-top:0}
#mvm .mvm-toast{position:fixed;left:var(--vx,50%);top:var(--vy,40%);transform:translateX(-50%);padding:8px 16px;font-size:14px;background:rgba(23,26,30,.94)}
#mvm .prog{display:none;position:absolute;left:50%;bottom:16px;transform:translateX(-50%);width:min(560px,90vw);padding:9px 12px;flex-direction:column;gap:7px}
#mvm.rendering .prog{display:flex}#mvm .prog .pbar{height:5px;border-radius:3px;background:var(--bg3);overflow:hidden}
#mvm .prog .pbar i{display:block;height:100%;width:0;background:var(--rec)}
#mvm .prog .ptext{display:flex;gap:12px}#mvm .prog .ptext b{color:var(--am)}
#mvm .ic{flex:none;width:26px;height:26px;padding:0;display:grid;place-items:center;background:none;border-color:transparent;color:#9aa0a8}
#mvm .ic:hover{color:#fff}#mvm .ic.on{color:var(--am);background:var(--amd);border-color:#c47f12}
#mvm .item .who{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#mvm .sect{display:flex;gap:6px;align-items:center;margin-top:6px;font-weight:600}#mvm .sect .hint{flex:1;font-weight:400}
#mvm .sect button{padding:0 7px;font-size:11px;font-weight:400}
#mvm .passes{display:flex;flex-direction:column;border:1px solid var(--ln);border-radius:5px;overflow:hidden;background:#15181b}
#mvm .pass{display:flex;align-items:center;gap:7px;padding:5px 4px 5px 7px;cursor:pointer;border-top:1px solid #23262c}
#mvm .pass{position:relative}#mvm .pass.joined{border-top-color:transparent}#mvm .pass.joined .recdot,#mvm .pass.joined .eye{visibility:hidden}
#mvm .link{position:absolute;left:4px;top:-8px;z-index:1;width:15px;height:15px;padding:0;display:grid;place-items:center;border-radius:50%;background:#15181b;border:1px solid var(--ln);color:#5c616b}
#mvm .link:hover{color:#ddd;background:var(--bg3)}#mvm .link.on{color:var(--am);border-color:#c47f12;background:var(--amd)}
#mvm .pass:first-child{border-top:0}#mvm .pass:hover{background:#1f2227}#mvm .pass.rec{background:#2a2217}#mvm .pass.rec:hover{background:#33291b}
#mvm .recdot{flex:none;width:11px;height:11px;border-radius:50%;border:2px solid #4c5059;box-sizing:border-box}
#mvm .pass.rec .recdot{border-color:#ff7262;background:radial-gradient(circle at 35% 35%,#ff8a7a,#d2321f)}
#mvm .sw{flex:none;width:30px;height:20px;border-radius:3px;overflow:hidden;box-shadow:0 0 0 1px rgba(255,255,255,.12)}#mvm .sw svg{display:block}
#mvm .pass:not(.rec) .sw{opacity:.55}#mvm .pass.na{cursor:default}#mvm .pass.na>:not(.link){opacity:.4}#mvm .pass.na:hover{background:none}
#mvm .nm{flex:1;min-width:0;display:flex;flex-direction:column;line-height:1.25}
#mvm .nm b{font-weight:600;color:#9aa0a8}#mvm .pass.rec .nm b{color:#f2f2f2}
#mvm .eye{flex:none;display:flex;align-items:center;gap:3px;border:0;background:none;padding:3px 5px;color:#5c616b}
#mvm .eye:hover{background:#2f333b;color:#ccc}#mvm .eye.on{color:#9cc4ff;background:#1a2433}
#mvm .eye kbd{font:inherit;font-size:10.5px;color:inherit;opacity:.8}
#mvm .pass-opt{display:flex;align-items:center;gap:6px;padding:0 8px 6px 45px;color:var(--mu);background:inherit}
#mvm .pass-opt input{width:60px}
#mvm .files{font-size:11.5px;color:#9aa3ad;background:#121418;border:1px solid var(--ln);border-radius:4px;padding:5px 7px;display:flex;flex-direction:column;gap:3px}
#mvm .files>div{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#ccc}
#mvm .files>span{display:flex;flex-wrap:wrap;gap:3px}#mvm .files>span>i{font-style:normal;background:#23262c;border-radius:2px;padding:0 4px}
#mvm .go{padding:7px;font-weight:600;background:var(--rec);border-color:#f06a55;color:#fff;display:flex;align-items:center;justify-content:center;gap:7px}#mvm .go:hover{background:#f0553d}
#mvm .go[disabled]{opacity:.45;pointer-events:none}
#mvm.form .dl{display:none}
#mvm .body>.bm{flex-shrink:1}
#mvm .bm{display:flex;flex-direction:column;gap:10px;min-height:0}
#mvm .bmhead{display:flex;align-items:center;gap:10px}#mvm .bmhead b{font-size:14px}#mvm .bmhead input{width:220px}
#mvm .bmgrid{flex:1;min-height:180px;overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,166px);justify-content:space-between;gap:16px 10px;padding:6px}
#mvm .bmt{position:relative;display:flex;flex-direction:column;gap:5px;padding:0;border:0;border-radius:0;background:none;color:var(--mu);text-align:left}
#mvm .bmt[hidden]{display:none}#mvm .bmt:hover{background:none;color:var(--tx)}
#mvm .bmt i{display:block;width:166px;height:88px;border-radius:2px;background-color:var(--bg2);box-shadow:inset 0 0 0 1px var(--ln)}
#mvm .bmt:hover i{box-shadow:inset 0 0 0 1px #4a525c}
#mvm .bmt span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#mvm .bmt.on{background:none;border:0;color:var(--am);font-weight:600}
#mvm .bmt.on::after{content:"";position:absolute;left:-5px;top:-5px;width:176px;height:98px;pointer-events:none;background-repeat:no-repeat;animation:bm-lock .14s ease-out;
  background-image:linear-gradient(var(--am) 0 0),linear-gradient(var(--am) 0 0),linear-gradient(var(--am) 0 0),linear-gradient(var(--am) 0 0),linear-gradient(var(--am) 0 0),linear-gradient(var(--am) 0 0),linear-gradient(var(--am) 0 0),linear-gradient(var(--am) 0 0);
  background-size:12px 2px,2px 12px,12px 2px,2px 12px,12px 2px,2px 12px,12px 2px,2px 12px;background-position:0 0,0 0,100% 0,100% 0,0 100%,0 100%,100% 100%,100% 100%}
@keyframes bm-lock{from{transform:scale(1.05);opacity:0}}
@media (prefers-reduced-motion:reduce){#mvm .bmt.on::after{animation:none}}
#mvm .bmload{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px}
#mvm .bms{display:grid;grid-template-columns:60px minmax(0,1fr);column-gap:8px;row-gap:2px;align-items:center;padding:5px 8px 6px;text-align:left}
#mvm .bms small{grid-column:1/-1;color:var(--mu);font-size:10.5px}
#mvm .bms .wn{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--mu)}#mvm .bms.set .wn{color:var(--tx)}
#mvm .bms:not(.set) .wbox{display:none}#mvm .bms:not(.set) .wn{grid-column:1/-1}
#mvm .bmbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding-top:10px;border-top:1px solid var(--ln)}
#mvm .setg{display:grid;grid-template-columns:1fr 1fr;gap:6px 24px;margin-top:6px}#mvm .sets .setg .row>label{flex:0 0 150px}#mvm .sets input[type=range]{flex:1;min-width:0}#mvm .sets output{width:28px;text-align:right}
#mvm .bmbar label{color:var(--mu);margin-left:10px}
#mvm .bmsel{font-size:14px;max-width:24ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#mvm .bmstep{display:flex}#mvm .bmstep button{width:26px;padding:3px 0}
#mvm .bmstep button:first-child{border-radius:4px 0 0 4px}#mvm .bmstep button:last-child{border-radius:0 4px 4px 0}
#mvm .bmstep input{width:38px;text-align:center;border-radius:0;margin:0 -1px;appearance:textfield}#mvm .bmstep input::-webkit-inner-spin-button{display:none}
#mvm .bmbar input[type=range]{width:110px}#mvm .bmsk{width:34px;color:var(--mu)}
`;

/** [RECRIADO] Movie theater: demo playback with a rewindable timeline, POV / third-person / free / dolly cameras, keyframed
 * campaths and a frame-exact offline render (scripts/mvm-server.ts pipes the frames into ffmpeg). Workflow and default
 * keys follow IWXMVM (Space play, arrows speed / skip, B / N in / out, F free camera, K / L / J dolly nodes). */
export class Theater {
  private time = 0;
  private playing = true;
  private speedIdx = SPEEDS.indexOf(1);
  private mode: Mode = "pov";
  private free: CamPose = { pos: [0, 0, 0], yaw: 0, pitch: 0, roll: 0, fov: 70 };
  /** POV / third person FOV; null = the game's (option FOV first person, 70 third) */
  private povFov: number | null = null;
  private path = new Campath();
  private readonly pathViz = new THREE.Group();
  private pathSig = "";
  private readonly pathParts = new THREE.Group();
  /** move / rotate handles on the selected node; they drive `gizmoObj`, whose pose is written back into the key */
  private readonly gizmo: TransformControls;
  private readonly gizmoObj = new THREE.Object3D();
  private gizmoDragEnd = 0;
  // a gizmo drag rebuilds the nodes every frame: one canvas texture per label, not per rebuild
  private readonly labelMats = new Map<string, THREE.SpriteMaterial>();
  /** the dolly camera's place at the playhead, with a pulsing halo */
  private readonly pathHead = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8), HEAD_MAT);
  private sel = -1;
  /** the Camera lane's picks: dolly nodes (with the node `sel` they move, turn and delete together) */
  private camPicks = new Set<CamKey>();
  /** the picked nodes, the selected one among them */
  private camSet(): Set<CamKey> { return new Set(this.path.keys.filter((k, i) => i === this.sel || this.camPicks.has(k))); }
  // whole-path JSON snapshots: a campath is a handful of keys, so diffs would buy nothing
  private undoStack: (CamStep | Snap)[] = [];
  private redoStack: (CamStep | Snap)[] = [];
  // the redo steps an edit cleared, back if the edit turns out to change nothing
  private redoKept: (CamStep | Snap)[] = [];
  /** the camera work as last saved: exit warns once it differs */
  private openState = "";
  /** [RECRIADO] Blender's Track To on the dolly camera: it rides the campath aimed at this player's chest (null = the nodes' own angles) */
  private camTrack: string | null = null;
  /** [RECRIADO] timeline markers (M adds one at the playhead) */
  private markers: Marker[] = [];
  /** [RECRIADO] Walk to: clicks on the floor add the selected player's next stop at this pace (m/s; crouch walks crouched) */
  private walkTo: { pace: "walk" | "run" | "crouch" } | null = null;
  // an undo mid in / out drag would be overwritten by the drag's next move
  private rangeDrag = false;
  /** the in / out points follow the campath's first and last node after every edit; setting them by hand waits for an unlock */
  private lockRange = false;
  // a timeline node drag indexes into the keys an undo would swap out
  private keyDrag = false;
  // cached: drawBar runs at 20 Hz and the graph samples the spline once per pixel
  private speedSig = "";
  /** what the timeline canvas last drew, and the tooltip's width for its text */
  private barSig = "";
  private tipW = 0;
  /** the cursor x the tooltip follows, with the timeline's width and left, for the resize observer to re-place it */
  private tipAt: { x: number; w: number; left: number } | null = null;
  /** the timeline canvas's size, from a resize observer: drawBar reading it after its text writes forced a layout every 50 ms */
  private tlSize: { w: number; h: number } | null = null;
  /** a timeline drag's target, sought once in the next frame; the footer elements drawBar writes, found once */
  private pendingSeek: number | null = null;
  private readonly barEls = new Map<string, HTMLElement>();
  private speedPts: number[] = [];
  private speedMax = 0;
  private inPt = 0;
  private outPt: number;
  private held = new Set<string>();
  private looking = false;
  private rendering = false;
  private cancelRender = false;
  private readonly ac = new AbortController();
  private readonly root = document.createElement("div");
  private readonly tl: HTMLCanvasElement;
  /** the game's own stage (canvas, HUD), framed into the viewport slot at the output's shape */
  private readonly app = document.getElementById("app")!;
  private readonly slot: HTMLElement;
  private appStyle: string | null = null;
  private readonly slotSeen = new ResizeObserver(() => this.layout());
  private tab = "camera";
  private kills: number[] = [];
  private killRecs: { t: number; e: KillEvent }[] = [];
  /** every player's key times, in order (Ctrl + arrow steps through them, or the selected player's) */
  private keyTimes: number[] = [];
  /** the length the range and view last followed (refreshDemo) */
  private durSeen = 0;
  /** [RECRIADO] scene editor: the actor whose keys the dope sheet and the Scene tab show */
  private actorSel: string | null = null;
  /** [RECRIADO] players selected with it (Shift + click): the handles and I move and key them all */
  private actorMulti: string[] = [];
  /** the picked keys as indices into the selected player's keys: a view of dsKeys, cached as it is read every frame */
  private get keySel(): number[] {
    const A = this.selActor(), c = this.selCache;
    if (!A || !this.dsKeys.length) return [];
    if (c && c.picks === this.dsKeys && c.keys === A.keys && c.n === A.keys.length) return c.out;
    const os = new Set(this.dsKeys.map((p) => p.o)), out = A.keys.flatMap((k, i) => (k.o !== undefined && os.has(k.o) ? [i] : []));
    this.selCache = { picks: this.dsKeys, keys: A.keys, n: A.keys.length, out };
    return out;
  }
  private set keySel(idx: number[]) {
    const K = this.selActor()?.keys ?? [];
    this.dsKeys = idx.flatMap((i) => { const k = K[i]; return k?.o === undefined ? [] : KEYROWS.flatMap((R, j) => (R.chans.some((c) => k.v[c] !== undefined) ? [{ r: KR + j, o: k.o! }] : [])); });
  }
  private selCache: { picks: unknown; keys: unknown; n: number; out: number[] } | null = null;
  /** bumped on every scene edit: the timeline redraws */
  private sceneVer = 0;
  /** [RECRIADO] the dope sheet: its canvas, a block being dragged, the repaint key and the blocks per row */
  private ds!: HTMLCanvasElement;
  private dsDrag: { row: number; run: { a: number; b: number }; mode: "body" | "a" | "b"; from: number; da: number; db: number; copy: boolean; skip?: ReadonlySet<unknown> } | null = null;
  private dsSig = "";
  /** the dope sheet's row height (it grows with the dock pulled up), and the dock's pull and side panel's width (Blender's area edges) */
  private rowH = DS_ROW;
  private dockPull = 0;
  private sideW = SIDE_W;
  /** the rows shown (DOPE indices, KR + i the key rows) and their key */
  private dsVis: number[] = [];
  /** the diamonds picked on the key rows (row code, key order number) and a drag of them */
  private dsKeys: { r: number; o: number }[] = [];
  /** a drag of the picked diamonds: all shifted, or (Alt on the first or last) stretched about the other end, pivot + (t - pivot) * f */
  private dsKeyDrag: { from: number; shift: number; skip: ReadonlySet<unknown>; stretch?: { pivot: number; end: number; f: number } } | null = null;
  /** the diamond under the cursor (row code, key order number): ringed, and told by the tooltip */
  private dsHover: { r: number; o: number } | null = null;
  /** the blocks picked on the action rows (row, start and end) */
  private dsBlocks: { r: number; a: number; b: number }[] = [];
  /** a drag box on the dope sheet's empty space: times and canvas y */
  private dsBox: { t0: number; y0: number; t1: number; y1: number } | null = null;
  /** the shown rows as last labelled: the lanes' labels are rebuilt only when they change */
  private dsVisSig = "-";
  /** the right-click menu's items while it is open */
  private menuItems: MenuItem[] = [];
  /** [RECRIADO] the graph editor (Blender's): on in place of the action rows, the curves shown, a key being dragged, the repaint key */
  private graphOn = false;
  private ge!: HTMLCanvasElement;
  /** a box being dragged over the graph's empty space (Shift: adds to the pick) */
  private gBox: { x0: number; y0: number; x1: number; y1: number; add: boolean } | null = null;
  private gShow = new Set<string>(GRAPH.filter((c) => c.on).map((c) => c.k));
  /** the graph's own picks, by curve; they hold while dsKeys is the list made from them (a pick elsewhere replaces it) */
  private gPicks: { picks: GPick[]; of: unknown } | null = null;
  /** the picked keys under a drag, by order number (an edit replaces the key objects and a move their indices), with where each started */
  private gDrag: { lead: number; picks: { o: number; c: GraphDef; t0: number; v0: number }[]; x0: number; y0: number; ranges: Map<GraphCh, [number, number]>; tOn: boolean; vOn: boolean; moved: boolean;
    /** the keys as the drag found them (each move starts again from them), the picks by curve now, and the picks the drag leaves alone (hidden curves) */
    keys0: Key[]; now: GPick[]; rest: GPick[] } | null = null;
  private gSig = "";
  private gVer = 0;
  /** the picks by curve as "curve|order", rebuilt only when dsKeys is replaced (it is read on every repaint) */
  private gPickSet: { of: unknown; set: Set<string>; ver: number } = { of: null, set: new Set(), ver: 0 };
  private dsRuns: { sig: string; rows: { a: number; b: number; v: unknown }[][]; keys: { t: number; o: number; ip: Interp }[][] } = { sig: "", rows: [], keys: [] };
  /** the selected actor's stand-in for the move / turn handles */
  private readonly actorObj = new THREE.Object3D();
  private lastPoses: { id: string; pos: [number, number, number]; yaw: number; pitch: number }[] = [];
  /** the selected player's motion path (Blender's motion paths): its line and its keys, rebuilt when its signature changes */
  private readonly motion = new THREE.Group();
  private motionSig = "";
  /** a player grabbed standing keeps its feet on the floor as it moves across; one grabbed in the air keeps its height */
  private floorSnap = true;
  /** seconds either side of the playhead a move on a recorded run fades out over (0 = that tick alone) */
  private falloff = 1;
  /** where the selected player stood when its handles were grabbed */
  private dragFrom: { pos: Vec3; yaw: number; pitch: number; roll: number; scale: number } | null = null;
  /** [RECRIADO] the scene's props, lights and FX spawners, drawn from their keys */
  private readonly objs: SceneObjects;
  /** the time up to which the FX spawners have fired */
  private objT = 0;
  /** what Ctrl + C took: keys (their rows' channels) and blocks, timed from the first */
  private clip: { keys: { t: number; v: KeyVals; ips?: Key["ips"] }[]; blocks: { row: number; a: number; b: number; v: KeyVals }[] } = { keys: [], blocks: [] };
  /** the scene length as last saved (the file's records and made actors are the demo's own until a save): Discard goes back to it */
  private savedLen = 0;
  /** saves so far: an undo step whose `clean` equals it leads back to the file as last saved */
  private saves = 0;
  /** the demo edits as last saved: Discard goes back to them */
  private savedEdits: string;
  /** a held Ctrl + arrow: its way, when it steps next (performance.now ms), and whether it went back by rough seeks */
  private stepHold: { dir: 1 | -1; next: number; rough: boolean } | null = null;
  private uiZoom = 1;
  private lastUi = 0;
  /** demo editor: the player whose menu is open, and edits not yet written to the file */
  private outline: THREE.Mesh[] = [];
  /** the models the outline was put on (the lead's and the group's): one remade (a seek, back from hidden) is outlined again */
  private outlineRoots: (THREE.Object3D | undefined)[] = [];
  private charas: { itemId: number; name: string; label: string }[] = [];
  private hats: HatChoice[] = [];
  /** chars/index.json name -> the hats its head has a GLB for (no entry: not in the equip index) */
  private hatWears: HatChoices["wears"] = {};
  /** chars/index.json name -> its accessory family (the model picker's groups) */
  private hatFam: HatChoices["familyOf"] = {};
  private weaponList: { itemId: number; label: string; group: string; slot: number }[] = [];
  private weaponDb: WeaponDb | null = null;
  private weaponNames = new Map<number, string>();
  private dirty = false;
  private readonly looks: LookStage;
  /** saved looks / maps with a sky; null = not fetched yet */
  private lookNames: string[] | null = null;
  private skyNames: string[] = [];
  private lookName = "";
  /** depth of field: made on first use; the cursor over the canvas (0..1, origin bottom left) and the player in focus */
  private post: Post | null = null;
  private passes: Passes | null = null;
  private readonly hudCap = new HudCapture();
  /** the pass the viewport shows (render tab); a render always draws the default one there */
  private preview: PassName = "default";
  private drawnTab = "";
  private readonly mouseUv = new THREE.Vector2(0.5, 0.5);
  /** the cursor in client px: the focus uv is worked out once a frame from it (a rect read per mouse event forced a layout) */
  private mouseXY: { x: number; y: number } | null = null;
  /** the timeline's mouse moves since the last frame, applied once a frame (each one forced a layout and a redraw) */
  private tlFlush = (): void => {};
  private dofActor: string | null = null;
  private dofZ = 10;
  private dof: Dof = { ...DOF_DEFAULT };

  constructor(private readonly net: DemoNet, private readonly host: TheaterHost) {
    const demo = net.demo;
    this.outPt = demo.dur;
    // the camera work saved with the demo (the campath lives only while the theater is open)
    const st = demo.stage;
    this.camTrack = st?.track ?? null;
    this.markers = st?.markers?.map((m) => ({ ...m })) ?? [];
    this.refreshDemo();
    this.savedEdits = demoEdits(demo);
    this.savedLen = demo.len ?? 0;
    ensureCss();
    this.root.id = "mvm";
    this.root.innerHTML = `<div class="shell">
      <header class="p mbar"><span class="brand">Theater</span><span class="dname" title="${esc(demo.name)}">${esc(demo.name.replace(/\.pbdemo$/, ""))}</span>
        <span class="hint">${esc(mapIndexEntry(demo.map)?.name ?? demo.map)}</span><span class="hint ddur">${fmt(demo.dur)}</span><span class="grow"></span>
        <button data-a="save" class="on" style="display:none">Save changes</button><button data-a="discard" style="display:none">Discard</button>
        <span class="zoom" title="UI size"><button data-a="zoomOut">−</button><button data-a="zoomReset" title="Back to 100%"></button><button data-a="zoomIn">+</button></span>
        <button data-a="exit">Exit</button></header>
      <section class="stage"><div class="slate">
        <span class="seg">${MODES.map(([m, t, tip]) => `<button data-a="${m}" title="${tip}">${t}</button>`).join("")}</span>
        <select name="watch" title="Player to watch ([ / ])"></select><span class="grow"></span>
        <div class="prev" style="display:none"></div><span class="spec" title="Output size (Render tab)"></span></div>
        <div class="view"></div></section>
      <aside class="p side"><div class="grip v" title="Drag to widen or narrow the panel; double-click for its own width"></div><h2 class="ttl"></h2><div class="body"></div><div class="foot"></div></aside>
      <nav class="p rail">${Object.entries(TABS).map(([t, l]) => `<button data-tab="${t}" title="${l}">${icon(t as keyof typeof ICON, 18)}${l === "Controls" ? "Keys" : l}</button>`).join("")}</nav>
      <footer class="p dock"><div class="grip h" title="Pull up to make the timeline, dope sheet and graph taller; double-click to fold it back"></div><div class="ctl">
        <button class="tp" data-a="back" title="Skip back (←)">${icon("back", 14)}</button><button class="tp play" data-a="play" title="Play / pause (Space)"></button>
        <button class="tp" data-a="fwd" title="Skip forward (→)">${icon("fwd", 14)}</button><button class="tp" data-a="loop" title="Loop the in / out range (O)">${icon("loop", 15)}</button><button class="tp" data-a="magnet" title="Snap the playhead, in / out points, keys and blocks to nodes, markers, the selected player's keys and kills (hold Alt to move freely; on the dope sheet Alt + drag copies a block, which still snaps, or stretches picked keys)">${icon("magnet", 15)}</button><button class="tp" data-a="graph" style="width:auto;padding:0 8px" title="Graph editor (G): the selected player's curves, keys to drag">Graph</button>
        <span class="tc"></span><span class="hint tdur">/ ${fmt(demo.dur)}</span><span class="spd"><button class="speed" data-a="speed" title="Playback speed (↑ / ↓)"></button>
          <div class="p spop" hidden><div><b class="sval"></b> <span class="hint">playback speed</span></div>
            <input type="range" name="speed" min="0" max="${SPEEDS.length - 1}" step="1" aria-label="Playback speed">
            <div class="sticks">${[0.1, 0.5, 1, 2, 8].map((v) => `<button data-speed="${SPEEDS.indexOf(v)}" style="left:${(SPEEDS.indexOf(v) / (SPEEDS.length - 1)) * 100}%">${v}×</button>`).join("")}</div></div></span>
        <span class="grow"></span><span class="range" title="In / out points (B / N)"></span></div>
        <div class="tracks"><div class="lanes"><span title="Kills sit on the ruler: click one to go there, right-click to remove it">Kills <i class="nkill">${this.kills.length}</i></span><span title="Campath nodes">Camera <i class="nk"></i></span></div>
          <div class="tlwrap"><canvas class="tl"></canvas><div class="tlhov"></div><div class="tltip"></div></div></div>
        <div class="tracks dope" hidden><div class="lanes"></div><div class="tlwrap"><canvas class="ds"></canvas><div class="dstip"></div></div></div>
        <div class="tracks graph" hidden><div class="glanes">${GRAPH.map((c) => `<label><input type="checkbox" data-gch="${c.k}" ${c.on ? "checked" : ""}><i style="background:${c.col}"></i>${c.label}</label>`).join("")}</div><div class="tlwrap"><canvas class="ge"></canvas></div></div></footer></div>
      <div class="frame"><i></i><i></i><i></i><i></i></div>
      <div class="p cmenu" hidden></div>
      <div class="p prog"><div class="ptext"></div><div class="pbar"><i></i></div></div>`;
    document.body.appendChild(this.root);
    document.body.classList.add("mvm-on");
    this.appStyle = this.app.getAttribute("style");
    this.tl = this.root.querySelector("canvas.tl")!;
    this.ds = this.root.querySelector("canvas.ds")!;
    this.ge = this.root.querySelector("canvas.ge")!;
    this.slot = this.root.querySelector(".view")!;
    let z = 1;
    try { z = Number(localStorage.getItem(ZOOM_KEY)); } catch { /* no storage: 100% */ }
    this.setZoom(ZOOMS.includes(z) ? z : 1);
    try { const v = JSON.parse(localStorage.getItem(SIZE_KEY) ?? "{}"); this.sizePanels(Number(v.pull) || 0, Number(v.side) || SIDE_W); } catch { /* no storage: the panels' own sizes */ }
    this.wire();
    this.wireGrips();
    this.layout();
    this.pathHead.add(new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12), HALO_MAT));
    this.pathViz.add(this.pathParts, this.pathHead);
    this.pathViz.traverse((o) => (o.renderOrder = 999));
    this.gizmoObj.rotation.order = "YXZ"; // as applyPose
    this.gizmo = new TransformControls(host.camera, host.renderer.domElement);
    this.gizmo.size = 0.8;
    this.gizmo.setSpace("local");
    this.gizmo.addEventListener("objectChange", () => this.gizmoMoved());
    this.gizmo.addEventListener("dragging-changed", (e) => {
      if (this.gizmo.object === this.actorObj) {
        const o = this.actorObj;
        if (e.value) { this.dragFrom = { pos: [o.position.x, o.position.y, o.position.z], yaw: o.rotation.y, pitch: o.rotation.x, roll: o.rotation.z, scale: o.scale.x }; this.floorSnap = Math.abs(o.position.y - this.floorAt(o.position.x, o.position.y, o.position.z)) < 0.05; } // [RECRIADO] 5 cm
        else { this.gizmoDragEnd = performance.now(); this.commitActorDrag(); }
        return;
      }
      if (e.value) { this.snap(); return; }
      this.gizmoDragEnd = performance.now(); this.path.unwrapAll(); this.snapEnd(); this.drawSide();
    });
    this.actorObj.rotation.order = "YXZ";
    this.pathViz.add(this.gizmoObj, this.actorObj, this.motion, this.gizmo.getHelper());
    this.looks = new LookStage(host.game.scene, host.renderer, host.camera);
    this.objs = new SceneObjects(host.game.scene, host.game.effects);
    this.objs.onLoad = (id) => { if (id === this.actorSel || this.actorMulti.includes(id)) this.setOutline(this.actorSel); if (id === this.actorSel && this.tab === "scene") this.drawSide(); };
    this.pathViz.add(this.objs.viz);
    this.openState = JSON.stringify(this.stage());
    host.game.scene.add(this.pathViz);
    host.game.demoSource = { time: () => this.time, seeking: () => this.net.seeking, track: (id, t) => this.net.trackOf(id, t) };
    host.game.onHudFocus = () => host.game.hudRewind(this.killRecs, this.time);
    this.seek(0);
    // a Fire block with a grenade in hand throws it: the scene takes what throws from the weapon list
    void weaponChoices().then((w) => {
      this.weaponDb = w.db;
      const edited = net.scene.setThrowable((id) => { const d = w.db.def(id); return d?.family === "GRENADE" ? { speed: d.params.throwSpeed ?? 18.5, fuse: d.params.fuse ?? 2.5 } /* WeaponSystem's throw defaults for an entry without them */ : undefined; });
      if (edited && !this.ac.signal.aborted) { net.rebuild(); this.sceneVer++; this.refreshDemo(); if (!this.playing) this.seek(this.time); }
    }).catch(() => {});
    this.preloadArms(net.roster().flatMap((r) => net.weaponsOf(r.id).map((h) => h.key)));
    // a scene made in the theater has no recording player (and its players may come in later): the free camera, on the Scene tab
    if (net.roster().some((a) => a.id === demo.pov)) this.setMode("pov", demo.pov);
    else { this.tab = "scene"; this.setMode("free"); }
    this.drawSide();
    if (demo.lost || demo.cut) this.toast(`This demo is damaged: ${[demo.cut ? "it ends early" : "", demo.lost ? `${demo.lost} unreadable record${demo.lost > 1 ? "s" : ""} skipped` : ""].filter(Boolean).join(", ")}`, 6000);
  }

  // ---- frame ----
  /** one rAF frame (main.ts animate); during a render the render loop steps the world itself */
  frame(raw: number): void {
    this.tlFlush();
    if (this.rendering) return;
    if (this.stepHold) this.stepHeld();
    // a timeline drag seeks once a frame, however fast the mouse reports
    if (this.pendingSeek !== null) { this.seek(this.pendingSeek, false); this.drawBar(); }
    const dt = Math.min(raw, 0.05);
    let sim = 0;
    if (this.playing) {
      sim = dt * SPEEDS[this.speedIdx];
      // looping: past the out point (crossed while playing) back to the in point
      if (this.loop && this.outPt > this.inPt && this.time < this.outPt && this.time + sim >= this.outPt) { this.seek(this.inPt); sim = 0; }
      this.time += sim;
      if (this.time >= this.net.demo.dur) { this.time = this.net.demo.dur; this.playing = false; }
      this.net.advance(this.time);
    }
    this.lastPoses = this.net.poses(this.time);
    this.host.game.poseRemotes(this.lastPoses);
    // the body under the handles follows them; the key goes in on release
    const held = this.actorHeld();
    if (held) this.host.game.poseRemotes([held, ...this.groupHeld(held)]);
    this.objStep(dt, held ?? undefined);
    this.host.simulate(sim);
    this.updateCamera(dt);
    this.drawPath3d();
    this.drawMotion();
    this.draw(dt);
    if (performance.now() - this.lastUi > 50) {
      this.lastUi = performance.now(); this.drawBar();
      // a seek or a scene edit can make the outlined body anew
      const ol = this.actorSel;
      const roots = [ol, ...this.actorMulti].map((x) => this.bodyOf(x));
      if (roots.length !== this.outlineRoots.length || roots.some((r, i) => r !== this.outlineRoots[i])) this.setOutline(ol);
      // the Scene tab shows the playhead's values, never under a field being typed in: playing, its fields in place (a redraw rebuilds its long lists)
      if (this.tab === "scene" && !this.root.querySelector(".side :is(input, select, textarea):focus")) {
        if (this.playing) this.liveSide();
        else if (this.sceneSig !== this.sceneSigNow()) this.drawSide();
      }
    }
  }

  private updateCamera(dt: number): void {
    if (this.mode === "free") {
      this.moveFree(dt);
      this.applyPose(this.free);
    } else if (this.mode === "dolly") {
      const p = this.path.sample(this.time);
      if (p) this.applyPose(this.tracked(p));
    }
  }

  /** the pose turned to the tracked player's chest (alive or ragdolled; held on the nodes' angles while it is not there) */
  private tracked(p: CamPose): CamPose {
    const v = this.camTrack ? this.host.game.remotes.get(this.camTrack)?.charVisual : null;
    if (!v) return p;
    const c = v.boneWorld("Spine3", new THREE.Vector3()) ?? v.root.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 1.2, 0));
    const dx = c.x - p.pos[0], dy = c.y - p.pos[1], dz = c.z - p.pos[2];
    return { ...p, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
  }

  private moveFree(dt: number): void {
    const f = this.free, h = this.held;
    let v = FREE_SPEED * dt * (h.has("ShiftLeft") || h.has("ShiftRight") ? 3 : 1) * (h.has("ControlLeft") || h.has("ControlRight") ? 0.1 : 1);
    const fwd = new THREE.Vector3(-Math.sin(f.yaw) * Math.cos(f.pitch), Math.sin(f.pitch), -Math.cos(f.yaw) * Math.cos(f.pitch));
    const right = new THREE.Vector3(Math.cos(f.yaw), 0, -Math.sin(f.yaw));
    const d = new THREE.Vector3();
    if (h.has("KeyW")) d.add(fwd);
    if (h.has("KeyS")) d.sub(fwd);
    if (h.has("KeyD")) d.add(right);
    if (h.has("KeyA")) d.sub(right);
    if (h.has("KeyE")) d.y += 1;
    if (h.has("KeyQ")) d.y -= 1;
    if (!d.lengthSq()) return;
    v /= Math.max(1, d.length());
    f.pos[0] += d.x * v; f.pos[1] += d.y * v; f.pos[2] += d.z * v;
  }

  private setPovFov(fov: number | null): void {
    this.povFov = fov === null ? null : Math.max(5, Math.min(140, fov));
    this.host.game.setObserveFov(this.povFov);
    this.toast(this.povFov === null ? "FOV: game default" : `FOV ${this.povFov.toFixed(0)}°`, 800);
    if (this.tab === "camera") this.drawSide();
  }

  private applyPose(p: CamPose): void {
    const c = this.host.camera;
    c.position.set(p.pos[0], p.pos[1], p.pos[2]);
    c.rotation.order = "YXZ";
    c.rotation.set(p.pitch, p.yaw, p.roll);
    if (Math.abs(c.fov - p.fov) > 1e-4) { c.fov = p.fov; c.updateProjectionMatrix(); }
  }

  /** the pose the camera has now (to start the free camera or a key from) */
  private currentPose(): CamPose {
    const c = this.host.camera, e = new THREE.Euler().setFromQuaternion(c.quaternion, "YXZ");
    return { pos: [c.position.x, c.position.y, c.position.z], yaw: e.y, pitch: e.x, roll: e.z, fov: c.fov };
  }

  // ---- playback ----
  /**
   * jump to `t`. exact (default): reset every body WARM s earlier and replay up to `t` at a fixed step, so a seek, a
   * rewind, J and the render all land on the same animation frames. A timeline drag skips the replay until release.
   */
  private seek(t: number, exact = true): void {
    this.pendingSeek = null;
    const target = Math.max(0, Math.min(this.net.demo.dur, t)), game = this.host.game;
    if (!exact) {
      this.time = this.objT = target; // a drag fires no spawner it skips over
      game.snapRemotes(this.net.seek(target));
      game.seekProps(this.net.brokenBy(target));
      game.hudRewind(this.killRecs, this.time);
      game.poseRemotes(this.net.poses(this.time));
      return;
    }
    // on the global WARM_STEP grid: seeks a hair apart replay the same steps, so they show the same clip frames
    this.time = Math.max(0, Math.floor((target - WARM) / WARM_STEP) * WARM_STEP);
    this.objT = this.time > 0 ? this.time - 2 * EPS : -1; // the replay fires what the warm-up covers (a spawner at its very start too: emitTimes keeps past from + EPS)
    game.snapRemotes(this.net.seek(this.time), this.time);
    game.seekProps(this.net.brokenBy(this.time));
    silently(() => game.prerollThrows(this.net.throwsLive(this.time, LINGER), this.time, WARM_STEP, LINGER));
    game.hudRewind(this.killRecs, this.time); // the replay brings the rest
    this.replay(target);
    game.restrideRemotes();
  }

  /** plays on from now to `target` at the fixed step, silently: an exact seek's replay, or a tick step forward */
  private replay(target: number): void {
    const game = this.host.game;
    silently(() => {
      // grid points by count, not a running sum, so float drift never shifts them
      let n = Math.floor(this.time / WARM_STEP + 1e-9);
      while (this.time < target - 1e-9) {
        const next = Math.min(target, ++n * WARM_STEP), h = next - this.time;
        if (h <= 1e-9) continue;
        this.time = next;
        this.net.advance(this.time);
        game.poseRemotes(this.net.poses(this.time));
        this.objs.emit(this.net.scene, this.objT, this.time);
        this.objT = this.time;
        this.host.simulate(h);
      }
      this.net.advance(target); // the steps' float sum can stop short of a record at the target itself
      this.host.simulate(0); // ...and the game takes in what that record brought (a shot exactly at the target: a kill marker)
    });
    this.time = target;
    game.poseRemotes(this.net.poses(this.time));
  }

  private setMode(m: Mode, id?: string): void {
    if ((m === "free" || m === "dolly") && this.mode !== "free" && this.mode !== "dolly") this.free = this.currentPose();
    this.mode = m;
    // no gun to show outside first person, where the world's pass may now be the whole frame
    if (m !== "pov" && povOnly(this.preview)) this.setPreview("default");
    this.host.game.observe(m === "pov" ? "fps" : m === "third" ? "third" : "fly", id);
    // arms mounted now start cold (no shot or reload under way): the exact seek's replay brings them up to this moment
    if (m === "pov") this.seek(this.time);
    this.drawSide();
    this.drawSlate();
  }

  /** dolly off: the free camera where the dolly is now, same time */
  private leaveDolly(): void {
    if (this.mode !== "dolly") return;
    this.free = this.currentPose();
    this.setMode("free");
  }

  private cycleTarget(dir: 1 | -1): void {
    const ids = this.net.roster().map((a) => a.id), cur = this.host.game.observedId;
    const i = ids.indexOf(cur ?? "");
    const next = ids[(i + dir + ids.length) % ids.length];
    if (next) this.setMode(this.mode === "third" ? "third" : "pov", next);
  }

  // ---- campath ----
  /** the camera work a save writes beside the scene */
  private stage() { return { track: this.camTrack, markers: this.markers }; }
  /** what undo restores: the camera work, the campath and the in / out points (these are never saved) */
  private undoState(): string { return JSON.stringify({ ...this.stage(), keys: this.path.keys, in: this.inPt, out: this.outPt, lock: this.lockRange }); }
  /** the selection now, for an undo step */
  private picksNow(): Picks {
    return { actor: this.actorSel, multi: [...this.actorMulti], keys: [...this.dsKeys], blocks: [...this.dsBlocks], sel: this.sel,
      cam: this.path.keys.flatMap((k, i) => (this.camPicks.has(k) ? [i] : [])), graph: this.gPicks?.of === this.dsKeys ? this.gPicks.picks : undefined };
  }
  /** an undo step's selection back, on the lists as that step left them */
  private setPicks(p: Picks): void {
    const sc = this.net.scene;
    this.actorSel = p.actor && sc.actors.has(p.actor) ? p.actor : null;
    this.actorMulti = this.actorSel ? p.multi.filter((x) => sc.actors.has(x)) : [];
    this.dsKeys = this.actorSel ? [...p.keys] : []; this.dsBlocks = this.actorSel ? [...p.blocks] : [];
    if (this.actorSel && p.graph) this.setGPicks(p.graph); // the same keys, by curve
    this.sel = p.sel < this.path.keys.length ? p.sel : -1;
    this.camPicks = new Set(p.cam.flatMap((i) => this.path.keys[i] ?? []));
    this.setOutline(this.actorSel);
    this.gVer++;
  }

  private snap(): void {
    this.undoStack.push({ cam: this.undoState(), pick: this.picksNow() });
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoKept = this.redoStack;
    this.redoStack = [];
  }
  /** after it: an edit that changed nothing (a node clicked, a handle grabbed and let go) leaves no step */
  private snapEnd(): void {
    if (this.locked()) { this.inPt = this.path.start; this.outPt = this.path.end; }
    const top = this.undoStack.at(-1);
    if (top && "cam" in top && top.cam === this.undoState()) { this.undoStack.pop(); this.redoStack = this.redoKept; }
    this.redoKept = [];
    this.showSave();
  }
  private edit(fn: () => void): void { this.snap(); fn(); this.snapEnd(); }
  /** the lock in effect: on, with a path of two nodes or more to fit to (before that, in / out stay free) */
  private locked(): boolean { return this.lockRange && this.path.keys.length > 1; }
  /** the padlock that ties the in / out points to the campath (in the transport bar and the Render tab) */
  private lockButton(): string {
    const title = !this.lockRange ? "Lock in / out to the campath: they follow its first and last node" : this.locked() ? "In / out follow the campath's first and last node · click to unlock" : "Locked: in / out follow the campath once it has two nodes · click to unlock";
    return `<button class="lk${this.lockRange ? " on" : ""}${this.lockRange && !this.locked() ? " pend" : ""}" data-a="lockRange" aria-pressed="${this.lockRange}" aria-label="Lock in / out to the campath" title="${title}">${lockIcon(this.lockRange)}</button>`;
  }

  private history(redo: boolean): void {
    if (this.gizmo.dragging || this.keyDrag || this.rangeDrag) return;
    const from = redo ? this.redoStack : this.undoStack, s = from.pop();
    if (s === undefined) { this.toast(redo ? "Nothing to redo" : "Nothing to undo", 800); return; }
    if (!("cam" in s)) {
      (redo ? this.undoStack : this.redoStack).push({ ...this.restoreSnap(s), pick: this.picksNow() });
      if (s.pick) this.setPicks(s.pick);
      this.toast(`${redo ? "Redo" : "Undo"}${s.label ? `: ${s.label}` : ""}`, 900);
      this.sceneChanged();
      if (s.clean === this.saves) this.setDirty(false); // back to the file as saved (a redone Discard)
      return;
    }
    (redo ? this.undoStack : this.redoStack).push({ cam: this.undoState(), pick: this.picksNow() });
    const st = JSON.parse(s.cam) as { keys: CamKey[]; in: number; out: number; lock: boolean; track: string | null; markers: Marker[] };
    this.path.keys = st.keys; this.inPt = st.in; this.outPt = st.out; this.lockRange = st.lock; this.camTrack = st.track; this.markers = st.markers;
    this.showSave();
    this.setPicks(s.pick);
    if (this.mode === "dolly" && this.path.keys.length < 2) this.leaveDolly();
    this.toast(redo ? "Redo" : "Undo", 800);
    this.drawSide();
    this.drawBar(); // the in / out points, while paused
  }

  /** the Camera lane's picks and selected node let go (a dope sheet or graph pick takes over the selection) */
  private dropCamPick(): void {
    this.camPicks.clear();
    if (this.sel >= 0) { this.sel = -1; if (this.tab === "camera") this.drawSide(); }
  }

  /** a click on node i in the Camera lane: Shift picks it or lets it go; else it is picked alone (a picked one keeps the pick, to drag them all). True: a drag may start */
  private clickNode(i: number, add: boolean): boolean {
    const item = this.path.keys[i];
    if (add) { if (this.camPicks.has(item) || i === this.sel) { this.camPicks.delete(item); if (i === this.sel) this.sel = -1; } else this.camPicks.add(item); return false; }
    if (!this.camSet().has(item)) { this.camPicks = new Set([item]); this.dsKeys = []; this.dsBlocks = []; }
    this.sel = i;
    return true;
  }
  /** dragged nodes let go: those they were dropped on are replaced, as keying there would */
  private landNodes(moved: ReadonlySet<CamKey>, lead: CamKey | undefined): void {
    this.path.keys = this.path.keys.filter((k) => moved.has(k) || ![...moved].some((m) => Math.abs(m.t - k.t) < 1e-3)); this.path.unwrapAll();
    this.sel = lead ? this.path.keys.indexOf(lead) : -1;
    this.keyDrag = false; this.snapEnd(); this.drawSide();
  }

  /** the picked blocks as the rows hold them now (by row and start): an edit since may have retimed or removed one */
  private liveBlocks(A: SceneActor): { r: number; a: number; b: number }[] {
    const rows = this.dopeRuns(A);
    return this.dsBlocks.flatMap((p) => { const x = rows[p.r]?.find((q) => Math.abs(q.a - p.a) < 1e-6); return x ? [{ r: p.r, a: x.a, b: x.b }] : []; });
  }

  /** the order numbers of the row's own keys a block's drag carries (under it, or at the dragged end): never snap targets */
  private blockKeys(A: SceneActor, b: { r: number; a: number; b: number }, mode: "body" | "a" | "b"): (number | undefined)[] {
    const G = DOPE[b.r]?.group ?? [], lo = mode === "b" ? b.b : b.a, hi = mode === "a" ? b.a : b.b;
    return A.keys.flatMap((k) => (k.t >= lo - 1e-4 && k.t <= hi + 1e-4 && G.some((c) => k.v[c] !== undefined) ? [k.o] : []));
  }
  /** those of everything picked, slid together */
  private dragKeys(A: SceneActor | undefined): ReadonlySet<unknown> {
    return new Set([...this.dsKeys.map((p) => p.o), ...(A ? this.liveBlocks(A).flatMap((b) => this.blockKeys(A, b, "body")) : [])]);
  }

  /** Delete: the picked dolly nodes */
  private deleteCamPicks(): void {
    const P = this.camSet(), n = P.size;
    this.edit(() => { this.path.keys = this.path.keys.filter((k) => !P.has(k)); this.path.unwrapAll(); });
    this.camPicks.clear(); this.sel = -1;
    if (this.mode === "dolly" && this.path.keys.length < 2) this.leaveDolly();
    this.toast(`${n} camera key${n === 1 ? "" : "s"} removed`, 800);
    this.drawSide(); this.drawBar();
  }

  private removeKey(i: number): void {
    this.edit(() => this.path.remove(i));
    this.sel = -1;
    this.drawSide();
  }

  private addKey(): void {
    const p = this.mode === "free" ? this.free : this.currentPose();
    let at = 0;
    this.edit(() => (at = this.path.add({ t: this.time, ...p, pos: [...p.pos] as CamKey["pos"] })));
    this.sel = -1; // the insert shifts indices, and a placed node is not picked for editing
    this.toast(`Node ${at + 1} at ${fmt(this.time)}`);
    this.drawSide();
  }

  // ---- scene ----
  /** the playhead as a key time (ms, rounded down: a key just after the playhead would not play yet); the panel, the handles and I share it */
  private kt(): number { return Math.floor(this.time * 1000 + 1e-6) / 1000; }
  /** what the Scene tab last showed: the key time, the scene's version and the picks */
  private sceneSig = "";
  private sceneSigNow(): string { return `${this.kt()}|${this.sceneVer}|${this.actorSel}|${this.keySel.join()}|${this.weaponList.length}`; }
  private selActor(): SceneActor | undefined { return this.actorSel ? this.net.scene.actors.get(this.actorSel) : undefined; }

  /** [RECRIADO] the player the Scene tab, the dope sheet and the handles work on (null = none) */
  private selectActor(id: string | null, add = false): void {
    if (add && id && this.actorSel && this.actorSel !== id) {
      // Shift: into the group or out of it; the first picked keeps the handles
      this.actorMulti = this.actorMulti.includes(id) ? this.actorMulti.filter((x) => x !== id) : [...this.actorMulti, id];
      id = this.actorSel;
    } else if (add && id && id === this.actorSel && this.actorMulti.length) {
      [id, ...this.actorMulti] = this.actorMulti;
    } else this.actorMulti = [];
    if (this.actorSel !== id) { this.keySel = []; this.dsKeys = []; this.dsBlocks = []; }
    this.actorSel = id;
    this.setOutline(id);
    if (this.tab === "scene") this.drawSide();
    this.drawBar();
  }

  /** one undo step; an edit that changes the selection does it inside fn, so undo brings the old one back */
  private sceneEdit(label: string, ids: readonly string[], fn: () => void): void {
    const s = this.snapNow(ids, label);
    fn();
    if (this.net.scene.unchanged(s) && demoEdits(this.net.demo) === s.edits) { this.net.scene.untouch(s); return; } // no step for nothing, and the redo steps stay
    this.undoStack.push(s);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.sceneChanged();
  }

  /** nothing picked: the key at the playhead (`here`: on those channels only); null: the next blend (T) */
  private setBlend(ip: Interp | null, here?: readonly Chan[]): void {
    const a = this.selActor(), sc = this.net.scene;
    if (!a) return;
    const at = sc.keyAt(a, this.kt());
    const T = here ? (at >= 0 ? [{ idx: [at], chans: here }] : []) : this.dsKeys.length
      ? KEYROWS.flatMap((R, j) => { const os = new Set(this.dsKeys.filter((p) => p.r === KR + j).map((p) => p.o)), idx = a.keys.flatMap((k, i) => (k.o !== undefined && os.has(k.o) ? [i] : [])); return idx.length ? [{ idx, chans: R.chans }] : []; })
      : at >= 0 ? [{ idx: [at], chans: BLEND }] : [];
    if (!T.length) { this.toast("Pick keys, or put the playhead on one, to change how it blends", 1500); return; }
    const k = a.keys[T[0].idx[0]], c = T[0].chans.find((x) => k.v[x] !== undefined) ?? "x", next = ip ?? IPS[(IPS.indexOf(ipOf(k, c)) + 1) % IPS.length];
    this.sceneEdit("Interpolation", [a.id], () => { for (const x of T) sc.setInterp(a.id, x.idx, next, x.chans); });
    const n = T.reduce((m, x) => m + x.idx.length, 0);
    this.toast(`${IP_LABEL[next]} · ${n} key${n === 1 ? "" : "s"}`, 1000);
  }

  /** what the player is at the playhead, for the player list: hidden or dead, else nothing */
  private actorStatus(a: SceneActor): string {
    if (!a.keys.length) return "";
    const s = this.net.scene.stateAt(a, this.time);
    return s.hidden ? "hidden · " : !s.alive ? "dead · " : "";
  }

  /** . (Blender's View Selected): the free camera looks at the selected player from where it looks now, 4 m off */
  private viewSelected(): void {
    const a = this.selActor();
    if (!a || !a.keys.length) { this.toast("Select a player to frame (.)", 1200); return; }
    const p = this.net.scene.stateAt(a, this.time).pos, pose = this.currentPose(), cp = Math.cos(pose.pitch);
    const fwd: Vec3 = [-Math.sin(pose.yaw) * cp, Math.sin(pose.pitch), -Math.cos(pose.yaw) * cp];
    if (this.mode !== "free") this.setMode("free");
    this.free = { ...this.free, pos: [p[0] - fwd[0] * 4, p[1] + 1.2 - fwd[1] * 4, p[2] - fwd[2] * 4] };
    this.toast(`Framing ${this.nameOf(a.id)}`, 800);
  }

  /** the picked keys of the selected player: `os` by order (on any row), `has` by row; null when none is picked. What To floor and
   * Decimate change instead of the in / out range */
  private pickedOf(): { a: SceneActor; os: Set<number>; has: (r: number, o: number) => boolean } | null {
    const a = this.selActor();
    if (!a || !this.dsKeys.length) return null;
    const rows = new Set(this.dsKeys.map((p) => `${p.r}|${p.o}`));
    return { a, os: new Set(this.dsKeys.map((p) => p.o)), has: (r, o) => rows.has(`${r}|${o}`) };
  }

  /** every position key set down on the floor under it, and the path between two of them kept on it: the picked keys, else the
   * selected players' keys in the in / out range (after a move left feet in the air, or a straight leg cut through a slope) */
  private dropToFloor(): void {
    const a = this.selActor(), sc = this.net.scene, from = this.inPt, to = this.outPt, pick = this.pickedOf();
    if (!a) return;
    const group = pick ? [a] : [a, ...this.actorMulti.flatMap((x) => sc.actors.get(x) ?? [])];
    let n = 0;
    this.sceneEdit("Drop to floor", group.map((g) => g.id), () => {
      for (const g of group) {
        const P = g.keys.filter((k) => AXES.some((c) => k.v[c] !== undefined)), on = P.map((k) => (pick ? pick.has(KR, k.o!) /* KR: the Position row */ : k.t >= from - 1e-4 && k.t <= to + 1e-4));
        const times = P.map((k) => k.t);
        times.forEach((t, i) => {
          if (!on[i]) return;
          const [x, y, z] = sc.posAt(g, t)!, fy = this.floorAt(x, y, z);
          if (Math.abs(fy - y) > 1e-3) { sc.setKey(g.id, t, { y: fy }); n++; }
        });
        for (let i = 0; i + 1 < times.length; i++) if (on[i] && on[i + 1]) n += sc.floorSpan(g.id, times[i], times[i + 1], this.stepFloor);
      }
    });
    this.toast(n ? `${n} key${n === 1 ? "" : "s"} set on the floor (${pick ? "picked keys" : `${fmt(from)} – ${fmt(to)}`})` : "Already on the floor", 1200);
  }

  /** the ground a walk keeps to under p: only a step up from it (MovementConfig.maxStepHeight), so a crate or rail a leg cuts through is no floor */
  private readonly stepFloor = (p: Vec3): number => this.floorAt(p[0], p[1], p[2], MovementConfig.maxStepHeight);

  /** a scene undo step: the players' keys and the events, with the names, models, hats, death clips and in / out points */
  private snapNow(ids: readonly string[], label: string): Snap {
    return { ...this.net.scene.snapshot(ids), edits: demoEdits(this.net.demo), io: [this.inPt, this.outPt], label, pick: this.picksNow() };
  }
  /** puts a scene undo step back; returns what they were */
  private restoreSnap(s: Snap): Snap {
    const now = { ...this.net.scene.restore(s), edits: demoEdits(this.net.demo), io: [this.inPt, this.outPt] as [number, number], label: s.label,
      ...(s.stage ? { stage: JSON.stringify(this.stage()) } : {}), ...(this.unsaved() ? {} : { clean: this.saves }) };
    this.setEdits(s.edits);
    [this.inPt, this.outPt] = s.io;
    if (s.stage) ({ track: this.camTrack, markers: this.markers } = JSON.parse(s.stage) as { track: string | null; markers: Marker[] });
    return now;
  }
  /** the demo edits as demoEdits wrote them, each changed one set back through DemoNet */
  private setEdits(json: string): void {
    const s = JSON.parse(json) as Pick<Demo, "deaths" | "charas" | "hats" | "names">, d = this.net.demo;
    const changed = (a: Record<string, unknown> = {}, b: Record<string, unknown> = {}) => Object.keys({ ...a, ...b }).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    for (const k of changed(d.deaths, s.deaths)) this.net.setDeathClip(k, s.deaths?.[k] ?? null);
    for (const id of changed(d.charas, s.charas)) this.net.setChara(id, s.charas?.[id] ?? null);
    for (const id of changed(d.hats, s.hats)) this.net.setHat(id, s.hats?.[id] ?? null);
    for (const id of changed(d.names, s.names)) this.net.setName(id, s.names?.[id] ?? null);
  }

  /** an id no actor or player edit uses (a deleted actor's name or model would carry over to a new one on its id) */
  private newActorId(): { id: string; n: number } {
    let n = 1;
    while (this.net.scene.actors.has(`scene${n}`) || !this.newActorIdFree(`scene${n}`)) n++;
    return { id: `scene${n}`, n };
  }
  /** no player edit (name, model, hat, weapon, death clip) is left under this id */
  private newActorIdFree(id: string): boolean {
    const d = this.net.demo;
    return ![d.names, d.charas, d.hats].some((m) => m?.[id] !== undefined) && !Object.keys(d.deaths ?? {}).some((k) => k.startsWith(`${id}@`));
  }

  /** the scene compiled again: the bodies replayed to the playhead, the timeline and panels redrawn */
  private sceneChanged(): void {
    this.net.rebuild();
    this.sceneVer++;
    const a = this.selActor();
    if (!a) this.actorSel = null;
    // picks of keys the edit took out go
    if (this.dsKeys.length) {
      const os = new Set(a?.keys.map((k) => k.o)), g = this.gPicks?.of === this.dsKeys ? this.gPicks.picks : null;
      if (g) this.setGPicks(g.filter((p) => os.has(p.o))); else this.dsKeys = this.dsKeys.filter((p) => os.has(p.o));
    }
    this.refreshDemo();
    this.setDirty(true);
    this.seek(this.time);
    this.drawSide();
    this.drawBar();
  }

  /** what the timeline and stepping read from the played records; a range or view out to the old end follows the new one */
  private refreshDemo(): void {
    const recs = this.net.recs, dur = this.net.demo.dur;
    this.killRecs = recs.flatMap((r) => (r.k === "kill" ? [{ t: r.t, e: r.e }] : []));
    this.kills = this.killRecs.map((r) => r.t);
    this.keyTimes = [...new Set([...this.net.scene.actors.values()].flatMap((a) => a.keys.map((k) => k.t)))].sort((x, y) => x - y);
    if (this.outPt >= this.durSeen - 1e-6 || this.outPt > dur) this.outPt = dur;
    this.inPt = Math.min(this.inPt, this.outPt);
    if (this.durSeen && (this.view.b >= this.durSeen - 1e-6 || this.view.b > dur)) this.view = { a: Math.max(0, Math.min(this.view.a, dur - MIN_VIEW)), b: dur };
    this.durSeen = dur;
    if (this.time > dur) this.time = dur;
    for (const [sel, v] of [[".nkill", String(this.kills.length)], [".ddur", fmt(dur)], [".tdur", `/ ${fmt(dur)}`]]) { const el = this.root.querySelector(sel); if (el) el.textContent = v; }
  }

  /** I: the selected player's position and angles keyed at the playhead, where they are now */
  private insertKey(): void {
    const a = this.selActor();
    if (!a) { this.toast("Select a player first (click it, or pick it on the Scene tab)"); return; }
    const sc = this.net.scene, ids = [a.id, ...this.actorMulti.filter((x) => sc.actors.has(x))];
    this.sceneEdit("Key pose", ids, () => { for (const id of ids) { const A = sc.actors.get(id)!, s = sc.stateAt(A, this.time); sc.setKey(id, this.kt(), { pos: [...s.pos] as Vec3, yaw: s.yaw, pitch: s.pitch, ...(A.kind ? { roll: sc.objAt(A, this.time).roll } : {}) }); } });
    this.toast(`Keyed ${ids.length > 1 ? `${ids.length} players` : this.nameOf(a.id)} at ${fmt(this.kt())}`, 900);
  }

  /** Alt + I: the selected player's key at the playhead goes */
  private deleteKeyHere(): void {
    const a = this.selActor(), i = a ? this.net.scene.keyAt(a, this.kt()) : -1;
    if (!a || i < 0) { this.toast("No key at the playhead", 900); return; }
    this.removeActorKeys([i]);
  }

  private removeActorKeys(idx: readonly number[]): void {
    const id = this.actorSel;
    if (!id || !idx.length) return;
    this.sceneEdit("Delete keys", [id], () => { this.keySel = []; this.net.scene.removeKeys(id, idx); });
    this.toast(`${idx.length} key${idx.length > 1 ? "s" : ""} deleted`, 900);
  }

  /** a panel value changed: as After Effects, on a picked key every picked key changes with it */
  private setChannel(c: Chan, el: HTMLInputElement, scrubbed: boolean): void {
    const a = this.selActor();
    if (!a) return;
    const sc = this.net.scene, s = sc.stateAt(a, this.time);
    let vals: KeyVals;
    if (c === "color") { this.keyHere(a, one(c, hexRgb(el.value)), s); return; }
    const n = inRange(el, +el.value || 0); // a typed number can be past its field's min and max
    if (c === "yaw" || c === "pitch" || c === "roll" || c === "cone") vals = one(c, n * Math.PI / 180);
    else vals = one(c, n);
    const v = vals[c] as number, was = chanOf(s, c) as number, d: KeyDelta = { [c]: scrubbed ? v - was : v };
    if (!this.pickedEdit(a, d, { abs: !scrubbed })) this.keyHere(a, vals, s);
  }

  /** false (nothing done) when the key at the playhead is not picked on each changed row: the edit keys the playhead instead */
  private pickedEdit(a: SceneActor, d: KeyDelta, opt: { abs?: boolean; floor?: boolean } = {}): boolean {
    const sc = this.net.scene, k = a.keys[sc.keyAt(a, this.kt())], chans = (Object.keys(d) as Chan[]).filter((c) => d[c as keyof typeof d] !== undefined);
    if (!k || k.o === undefined || !chans.length || chans.some((c) => k.v[c] === undefined || !(DELTA as readonly Chan[]).includes(c))) return false;
    const rows = [...new Set(chans.map((c) => KR + KEYROWS.findIndex((R) => R.chans.includes(c))))];
    if (!rows.every((r) => this.dsKeys.some((p) => p.r === r && p.o === k.o))) return false;
    const os = this.dsKeys.filter((p) => rows.includes(p.r)).map((p) => p.o);
    let n = 0;
    this.sceneEdit("Edit picked keys", [a.id], () => { n = sc.offsetKeys(a.id, os, d, { abs: opt.abs, floor: opt.floor ? (p) => this.floorAt(p[0], p[1], p[2]) : undefined }); });
    this.toast(`${n} picked key${n === 1 ? "" : "s"} changed`, 1000);
    return true;
  }

  /** on a recorded stretch one key would last a tick: a held value holds, a place or angle bends the run over the falloff */
  private keyHere(a: SceneActor, vals: KeyIn, s: PlayerState): void {
    this.sceneEdit("Key", [a.id], () => this.keyApply(a, vals, s));
  }

  /** keyHere's edit itself, for an undo step that holds several players */
  private keyApply(a: SceneActor, given: KeyIn, s: PlayerState, t = this.kt()): void {
    const vals = splitPos(given);
    const id = a.id, sc = this.net.scene, dense = !a.made && sc.recNear(a, t), R = this.falloff;
    const moves = AXES.some((c) => vals[c] !== undefined) || vals.yaw !== undefined || vals.pitch !== undefined;
    if (!dense || (moves && R <= 0)) { sc.setKey(id, t, vals); return; }
    {
      if (moves) {
        const d = AXES.map((c, i) => (vals[c] !== undefined ? vals[c]! - s.pos[i] : 0)) as Vec3;
        sc.proportional(id, t, R, d, vals.yaw !== undefined ? vals.yaw - s.yaw : 0, vals.pitch !== undefined ? vals.pitch - s.pitch : 0);
        // and a key at the playhead itself, between the ticks too (After Effects keys where the playhead is), blending as they do
        const at = Object.fromEntries((["x", "y", "z", "yaw", "pitch"] as const).flatMap((c) => (vals[c] !== undefined ? [[c, vals[c]]] : []))) as KeyVals;
        sc.setKey(id, t, at, sc.keyAt(a, t) >= 0 ? undefined : "linear");
      }
      const held = Object.fromEntries(Object.entries(vals).filter(([c]) => !NUM_KEYS.includes(c))) as KeyVals;
      if (Object.keys(held).length) sc.setHold(id, t, held);
    }
  }

  /** a hit by the selected player at the playhead: the victim's blood and the HUD's marks (health stays as keyed) */
  private addHit(): void {
    const attacker = this.selActor(), sc = this.net.scene, vid = this.root.querySelector<HTMLSelectElement>('[name="sc-victim"]')?.value, victim = vid ? sc.actors.get(vid) : undefined;
    if (!attacker || !victim) { this.toast("Pick who is hit"); return; }
    const zone = (this.root.querySelector<HTMLSelectElement>('[name="sc-zone"]')?.value ?? "torso") as HitZone, t = this.kt();
    const as = sc.stateAt(attacker, t), vs = sc.stateAt(victim, t), weapon = (as.weaponId && this.weaponNames.get(as.weaponId)) || as.weapon || "";
    const point: Vec3 = [vs.pos[0], vs.pos[1] + (zone === "head" ? 1.6 : zone === "torso" ? 1.2 : 0.6), vs.pos[2]]; // [RECRIADO] head / torso / legs heights by eye
    const id = attacker.id;
    this.sceneEdit("Hit", [id], () => {
      sc.addEvent({ t, k: "hit", e: { attackerId: id, victimId: victim.id, weapon, weaponId: as.weaponId || undefined, zone, baseDamage: 0, preScaled: true, helmetPenetrate: 0, falloff: 1, point, t: Math.round(t * 1000) } });
      if (attacker.made) this.keyShot(id, t);
    });
    this.toast(`${this.nameOf(id)} hits ${this.nameOf(victim.id)} (${zone})`, 1000);
  }

  /** a shot at t, `len` s long, as a Shot block writes it: the trigger alone, so a reload or zoom it overlaps is left as it is */
  private keyShot(id: string, t: number, len = 0.1): void {
    this.net.scene.fill(id, t, r3(t + len), { firing: true, heavy: false });
  }

  /** so a seek's replay binds a swap in step (bindWeaponAnimNow) */
  private preloadArms(keys: readonly (string | number)[]): void {
    void Promise.all([weaponChoices().catch(() => null), preloadCharacters().catch(() => {})])
      .then(([w]) => {
        // each player's skeleton by its character (a body's own animSkel reads swat_male until its model has loaded)
        const skels = new Set(["swat_male", ...this.net.roster().map((r) => animSkelFor(this.net.charaOf(r.id).chara, r.team as Team))]);
        return Promise.all(keys.flatMap((k) => [...skels].map((sk) =>
          preloadWeaponAnim3pv(k, upperClassOf((w?.db.def(+k) ?? w?.db.find(String(k)))?.family), sk))));
      })
      .then(() => { if (!this.ac.signal.aborted && !this.playing && !this.rendering) this.seek(this.time); });
  }

  /** a key row's diamond: its key at the playhead goes, or it is keyed there with the values it has now */
  private toggleChannelKey(c: Chan): void {
    const a = this.selActor();
    if (!a) return;
    const id = a.id, sc = this.net.scene, t = this.kt(), i = sc.keyAt(a, t), R = KEYROWS.find((r) => r.chans.includes(c)), group: Chan[] = c === "weaponId" ? ["weaponId", "weaponSlot", "weapon"] : R ? [...R.key] : [c];
    if (i >= 0 && (R?.chans ?? group).some((x) => a.keys[i].v[x] !== undefined)) { this.sceneEdit("Unkey channel", [id], () => sc.unsetKey(id, t, R ? [...R.chans] : group)); return; }
    const st = sc.stateAt(a, this.time), vals = Object.assign({}, ...group.flatMap((g) => { const v = chanOf(st, g); return v === undefined ? [] : [one(g, Array.isArray(v) ? [...v] : v)]; })) as KeyVals;
    this.sceneEdit("Key channel", [id], () => sc.setKey(id, t, vals));
  }

  /** a new player on the spot the camera looks at, facing it, holding the first primary weapon */
  private async addActor(team: 0 | 1): Promise<void> {
    const w = await weaponChoices().catch(() => null), gun = w?.list.find((x) => x.slot === 0);
    const sc = this.net.scene, { id, n } = this.newActorId(), cam = this.currentPose();
    const v: KeyIn = { pos: this.placeAhead(), yaw: cam.yaw + Math.PI, pitch: 0, alive: true, hp: 100, ...(gun ? { weaponId: gun.itemId, weaponSlot: 0, weapon: w!.names.get(gun.itemId) ?? gun.label } : {}) };
    if (gun) this.preloadArms([gun.itemId]);
    this.sceneEdit("Add player", [id], () => { this.actorSel = id; this.actorMulti = []; this.keySel = []; this.dsBlocks = []; sc.addActor({ id, name: `Player ${n}`, team }, [{ t: this.kt(), v }]); });
    this.toast(`Player ${n} added: drag its handles to place it, scrub and move it again to animate it`, 3500);
  }

  /** [RECRIADO] a prop, light or FX spawner where the camera looks: a prop on the floor facing the camera, a light 2 m over it aimed
   * the camera's way, a spawner on the floor with one Emit block at the playhead */
  private addObject(kind: ActorKind, obj: ObjDef): void {
    const sc = this.net.scene, { id } = this.newActorId(), cam = this.currentPose(), at = this.placeAhead(), t = this.kt();
    const name = `${obj.model ?? obj.fx ?? KIND[kind].label} ${[...sc.actors.values()].filter((x) => x.kind === kind).length + 1}`;
    const v: KeyIn = kind === "light" ? { pos: [at[0], at[1] + 2, at[2]], yaw: cam.yaw, pitch: -0.6, roll: 0 } : { pos: at, yaw: kind === "prop" ? cam.yaw + Math.PI : 0, pitch: 0, roll: 0 };
    this.sceneEdit(`Add ${KIND[kind].label.toLowerCase()}`, [id], () => {
      this.actorSel = id; this.actorMulti = []; this.keySel = []; this.dsBlocks = [];
      sc.addActor({ id, name, team: 0, kind, obj }, [{ t, v }]);
      if (kind === "fx") sc.fill(id, t, r3(t + 0.1), { emit: true });
    });
    this.toast(`${name} added: drag its handles to place it${kind === "fx" ? ", right-click its Emit row for more bursts" : ""}`, 2500);
  }

  /** the model or effect picker of the Scene tab: for a new object (add*), or the selected one's (pick*) */
  private async objPicker(act: string, b: HTMLElement): Promise<void> {
    const r = b.getBoundingClientRect(), at = { clientX: r.left, clientY: r.bottom + 2 }, A = this.selActor(), sc = this.net.scene;
    // the object selected when a row is picked, as it is then (the list loads first)
    const set = (obj: ObjDef) => { const S = this.selActor(); if (S?.kind) this.sceneEdit(obj.model ? "Model" : "Effect", [S.id], () => sc.setDef(S.id, { obj: { ...S.obj, ...obj } })); };
    const sections = <T>(list: readonly T[], group: (x: T) => string, row: (x: T) => PickRow): PickSection[] =>
      [...new Set(list.map(group))].map((g) => ({ key: g, title: g, chip: true, rows: list.filter((x) => group(x) === g).map(row) }));
    if (act === "addProp" || act === "pickProp") {
      const list = await propChoices();
      if (!list.length) { this.toast("No models: objects/index.json did not load"); return; }
      this.picker(at, "models", sections(list, (c) => c.group, (c) => ({ label: c.label, ...(c.label !== c.id ? { tag: c.id } : {}), on: act === "pickProp" && c.id === A?.obj?.model,
        ...(c.clips ? { badge: `▶ ${c.clips.length}`, title: `Animations (Clip blocks): ${c.clips.join(", ")}` } : {}),
        run: () => (act === "addProp" ? this.addObject("prop", { model: c.id }) : set({ model: c.id })) })));
      return;
    }
    const list = await fxChoices();
    if (!list.length) { this.toast("No effects: weapons/fx/weaponfx.json did not load"); return; }
    this.picker(at, "effects", sections(list, (c) => c.group, (c) => ({ label: c.name, on: act === "pickFx" && c.name === A?.obj?.fx,
      run: () => (act === "addFx" ? this.addObject("fx", { fx: c.name, every: 0 }) : set({ fx: c.name })) })));
  }

  /** [RECRIADO] the selected prop dropped (or thrown along the view) from where it is at the playhead, its fall baked into keys */
  private physDrop(): void {
    const A = this.selActor(), sc = this.net.scene, g = this.host.game, box = A ? this.objs.boxOf(A.id) : undefined;
    if (!A || A.kind !== "prop") return;
    if (!box) { this.toast("Its model is still loading", 1200); return; }
    const t0 = this.kt(), s = sc.objAt(A, t0), dur = Math.max(0.5, Math.min(20, +this.choice["sc-pdur"] || 4)), toss = Math.max(0, Math.min(60, +this.choice["sc-ptoss"] || 0));
    const size = box.getSize(new THREE.Vector3()).multiplyScalar(s.scale), c = box.getCenter(new THREE.Vector3()).multiplyScalar(s.scale);
    const vel = this.host.camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(toss);
    const frames = bakeDrop(g.R, g.world, { pos: s.pos, rot: new THREE.Quaternion().setFromEuler(new THREE.Euler(s.pitch, s.yaw, s.roll, "YXZ")),
      half: [Math.max(0.02, size.x / 2), Math.max(0.02, size.y / 2), Math.max(0.02, size.z / 2)], centre: [c.x, c.y, c.z], vel: [vel.x, vel.y, vel.z], dur, step: 1 / 30 });
    const end = r3(t0 + frames[frames.length - 1].t);
    let prev = { yaw: s.yaw, pitch: s.pitch, roll: s.roll }, n = 0;
    this.sceneEdit("Physics drop", [A.id], () => {
      sc.unsetRange(A.id, t0 + 1e-3, end, ["x", "y", "z", "yaw", "pitch", "roll"]); // the fall replaces its stretch's place and turn
      for (const f of frames) {
        // angles that run on: unwrapped against the last, and past vertical YXZ's other answer (as the dolly handles do)
        const e = new THREE.Euler().setFromQuaternion(f.quat, "YXZ");
        if (Math.abs(unwrap(e.y, prev.yaw) - prev.yaw) > Math.PI / 2) e.set(Math.sign(e.x) * Math.PI - e.x, e.y + Math.PI, e.z + Math.PI);
        prev = { yaw: unwrap(e.y, prev.yaw), pitch: e.x, roll: unwrap(e.z, prev.roll) };
        sc.setKey(A.id, r3(t0 + f.t), { pos: f.pos, ...prev }, "linear");
      }
      n = frames.length - sc.simplify(A.id, t0, end, 0.01, Math.PI / 360);
    });
    this.toast(`Fell for ${fmt(end - t0)}: ${n} keys`, 1500);
  }

  /** the floor under the first wall the view meets (40 m at most), a little short of the wall */
  private placeAhead(): Vec3 {
    const g = this.host.game, c = this.host.camera, dir = c.getWorldDirection(new THREE.Vector3()), o = c.position;
    const hit = g.world.castRay(new g.R.Ray({ x: o.x, y: o.y, z: o.z }, { x: dir.x, y: dir.y, z: dir.z }), 40, true, undefined, WORLD_ONLY_QUERY);
    const p = o.clone().addScaledVector(dir, hit ? Math.max(0.5, hit.timeOfImpact - 0.6) : 4);
    const down = g.world.castRay(new g.R.Ray({ x: p.x, y: p.y + 1, z: p.z }, { x: 0, y: -1, z: 0 }), 60, true, undefined, WORLD_ONLY_QUERY);
    if (down) p.y += 1 - down.timeOfImpact;
    return [p.x, p.y, p.z];
  }

  /** the selected player turned to face another's chest at the playhead (yaw and pitch keyed) */
  private aimAt(): void {
    const a = this.selActor(), sc = this.net.scene, tid = this.root.querySelector<HTMLSelectElement>('[name="sc-aim"]')?.value, b = tid ? sc.actors.get(tid) : undefined;
    if (!a || !b) return;
    const p = sc.stateAt(a, this.time).pos, q = sc.stateAt(b, this.time).pos, dx = q[0] - p[0], dz = q[2] - p[2];
    // eye (1.6 m) to chest (1.2 m), [RECRIADO] by eye; forward is (-sin yaw, -cos yaw)
    const yaw = Math.atan2(-dx, -dz), pitch = Math.atan2(q[1] + 1.2 - (p[1] + 1.6), Math.hypot(dx, dz));
    const id = a.id;
    this.sceneEdit("Aim", [id], () => this.keyApply(a, { yaw, pitch }, sc.stateAt(a, this.time)));
    this.toast(`${this.nameOf(id)} aims at ${this.nameOf(b.id)}`, 1000);
  }

  /** a kill by the selected player at the playhead: the kill feed's row, the victim down a tick later; a made killer fires */
  private addKill(): void {
    const killer = this.actorSel, victim = this.root.querySelector<HTMLSelectElement>('[name="sc-victim"]')?.value;
    const hs = !!this.root.querySelector<HTMLInputElement>('[name="sc-hs"]')?.checked, sc = this.net.scene, ka = this.selActor();
    if (!killer || !ka || !victim || !sc.actors.has(victim)) { this.toast("Pick who is killed"); return; }
    const t = this.kt();
    if (!sc.stateAt(sc.actors.get(victim)!, t).alive) { this.toast(`${this.nameOf(victim)} is dead there`, 1200); return; }
    this.sceneEdit("Kill", [killer, victim], () => this.killApply(ka, victim, t, hs, true));
    this.toast(`${this.nameOf(killer)} kills ${this.nameOf(victim)} at ${fmt(t)}`);
  }

  /** the kill-feed line and the victim dead from the next tick; `shot` keys the made killer's shot too */
  private killApply(ka: SceneActor, victim: string, t: number, hs: boolean, shot: boolean): void {
    const sc = this.net.scene, ks = sc.stateAt(ka, t), weapon = (ks.weaponId && this.weaponNames.get(ks.weaponId)) || ks.weapon || "";
    sc.addEvent({ t, k: "kill", e: { killerId: ka.id, victimId: victim, weapon, weaponId: ks.weaponId || undefined, headshot: hs, t: Math.round(t * 1000) } });
    const va = sc.actors.get(victim)!, dt = r3(t + SAMPLE);
    if (!va.made && sc.recNear(va, dt)) sc.setHold(victim, dt, { alive: false, hp: 0 });
    else sc.setKey(victim, dt, { alive: false, hp: 0 });
    if (shot && ka.made) this.keyShot(ka.id, t);
  }

  /** a kill marker right-clicked: its event goes (the victim's dead keys stay: key Alive to bring it back) */
  private removeKill(k: { t: number; e: KillEvent }): void {
    const ev = this.net.scene.events.find((x) => x.r.k === "kill" && x.r.e === k.e);
    if (!ev) return;
    this.sceneEdit("Remove kill", [], () => this.net.scene.removeEvent(ev.r));
    this.toast("Kill removed from the feed; the victim's dead keys stay (set Alive on it to bring it back)", 3000);
  }

  /** [RECRIADO] the selected player's path 5 s either side of the playhead (past amber, future blue) with its keys as dots */
  private drawMotion(): void {
    const a = this.selActor(), M = this.motion, sc = this.net.scene;
    M.visible = !!a && !this.rendering;
    if (!a) { if (this.motionSig) { this.motionSig = ""; for (const c of [...M.children]) { M.remove(c); disposeViz(c); } } return; }
    const from = Math.max(0, Math.round(this.time * 10) / 10 - 5), to = Math.min(this.net.demo.dur, from + 10);
    const sig = `${a.id}|${Math.round(this.time * 10)}|${this.sceneVer}|${this.keySel.join()}`;
    if (sig === this.motionSig) return;
    this.motionSig = sig;
    for (const c of [...M.children]) { M.remove(c); disposeViz(c); }
    const pts: number[] = [], col: number[] = [], now = this.time, c = new THREE.Color();
    for (let t = from; t <= to + 1e-6; t += 0.05) {
      const s = sc.stateAt(a, t);
      pts.push(s.pos[0], s.pos[1] + 0.05, s.pos[2]);
      c.copy(t <= now ? PATH_A : PATH_B).multiplyScalar(1 - Math.min(0.45, Math.abs(t - now) / 10));
      col.push(c.r, c.g, c.b);
    }
    const line = new THREE.BufferGeometry();
    line.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    line.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    // a dot per 0.05 s as well: a one-pixel line alone is lost against the map, and the dots' spacing shows the speed
    M.add(new THREE.Line(line, LINE_MAT), new THREE.Points(line, PATH_PTS));
    const kp: number[] = [], kc: number[] = [], picked = new Set(this.keySel);
    a.keys.forEach((k, i) => {
      if (k.t < from || k.t > to || AXES.every((c) => k.v[c] === undefined)) return;
      const p = sc.posAt(a, k.t)!;
      kp.push(p[0], p[1] + 0.05, p[2]);
      c.set(picked.has(i) ? 0xffffff : 0xf0c040);
      kc.push(c.r, c.g, c.b);
    });
    if (kp.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(kp, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(kc, 3));
      M.add(new THREE.Points(g, KEY_PTS));
    }
    // onion skin: a ghost of the body every half second (its height, stance and the way it faces), fading with distance from now
    const gp: number[] = [], gc: number[] = [];
    for (let t = Math.ceil(from * 2) / 2; t <= to + 1e-6 && !a.kind; t += 0.5) {
      if (Math.abs(t - now) < 0.25) continue;
      const s = sc.stateAt(a, t);
      if (s.hidden) continue;
      const [x, y, z] = s.pos, top = y + (!s.alive ? 0.3 : s.crouch ? 1.15 : 1.7), eye = top - 0.15; // [RECRIADO] body heights by eye, not from the character data
      const cp = Math.cos(s.pitch) * 0.55, fx = -Math.sin(s.yaw) * cp, fz = -Math.cos(s.yaw) * cp;
      gp.push(x, y + 0.05, z, x, top, z, x, eye, z, x + fx, eye + Math.sin(s.pitch) * 0.55, z + fz); // body, then aim
      c.copy(t <= now ? PATH_A : PATH_B).multiplyScalar((s.alive ? 1 : 0.5) * (1 - Math.min(0.6, Math.abs(t - now) / 8)));
      for (let n = 0; n < 4; n++) gc.push(c.r, c.g, c.b);
    }
    if (gp.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(gp, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(gc, 3));
      M.add(new THREE.LineSegments(g, LINE_MAT));
    }
    M.traverse((o) => (o.renderOrder = 999));
  }

  /** the floor under x, z: the first world surface below a point `over` m above y (y itself when there is none) */
  private floorAt(x: number, y: number, z: number, over = 1.2): number {
    const g = this.host.game, hit = g.world.castRay(new g.R.Ray({ x, y: y + over, z }, { x: 0, y: -1, z: 0 }), 60, true, undefined, WORLD_ONLY_QUERY);
    return hit ? y + over - hit.timeOfImpact : y;
  }

  /** Alt + ← / →: the picked keys and blocks a frame (Shift: ten) at the render's fps, as After Effects nudges them */
  private nudgeKeys(dir: 1 | -1, ten: boolean): void {
    const A = this.selActor(), blocks = A ? this.liveBlocks(A) : [];
    if (!A || !(this.dsKeys.length || blocks.length)) { this.toast("Pick keys or blocks to nudge them (Alt + ← / →)", 1200); return; }
    const n = ten ? 10 : 1, dt = (dir * n) / this.renderOpts.fps, first = Math.min(...this.dsKeys.flatMap((p) => A.keys.find((k) => k.o === p.o)?.t ?? []), ...blocks.map((p) => p.a));
    if (first + dt < -1e-6) { this.toast("Nothing before 0", 900); return; }
    this.moveDsKeys(dt, "Nudge");
    this.gVer++;
    this.drawGraph();
    this.toast(`${dir > 0 ? "+" : "−"}${n} frame${n > 1 ? "s" : ""} at ${this.renderOpts.fps} fps`, 800);
  }

  /** Ctrl + C: the picked keys (or the one at the playhead) of the selected player */
  private copyKeys(): void {
    const a = this.selActor();
    if (!a) return;
    const byO = new Map(a.keys.flatMap((k) => (k.o !== undefined ? [[k.o, k] as const] : [])));
    const own = (k: Key, chans: readonly Chan[]) => Object.fromEntries(chans.flatMap((c) => (k.v[c] !== undefined ? [[c, structuredClone(k.v[c])]] : []))) as KeyVals;
    let keys = this.dsKeys.flatMap((p) => { const k = byO.get(p.o), R = KEYROWS[p.r - KR]; return k && R ? [{ t: k.t, v: own(k, R.chans), ips: ipsOf(k, R.chans) }] : []; });
    const blocks = this.liveBlocks(a).flatMap((p) => (DOPE[p.r] ? [{ row: p.r, a: p.a, b: Math.min(p.b, this.net.demo.dur), v: this.groupAt(a, DOPE[p.r], p.a + 1e-3) }] : []));
    // nothing picked: the key at the playhead
    if (!keys.length && !blocks.length) { const k = a.keys[this.net.scene.keyAt(a, this.kt())]; if (k) keys = [{ t: k.t, v: own(k, KEYROWS.flatMap((R) => R.chans)), ips: ipsOf(k, BLEND) }]; }
    if (!keys.length && !blocks.length) { this.toast("Pick keys or blocks on the dope sheet to copy", 1500); return; }
    const t0 = Math.min(...keys.map((k) => k.t), ...blocks.map((b) => b.a));
    this.clip = { keys: keys.map((k) => ({ ...k, t: k.t - t0 })), blocks: blocks.map((b) => ({ ...b, a: b.a - t0, b: b.b - t0 })) };
    const n = keys.length + blocks.length;
    this.toast(`${n} ${keys.length && blocks.length ? "item" : keys.length ? "key" : "block"}${n > 1 ? "s" : ""} copied`, 900);
  }

  /** Ctrl + V: the copied keys onto the selected player, the first at the playhead */
  private pasteKeys(): void {
    const a = this.selActor(), sc = this.net.scene, c = this.clip;
    if (!a || !(c.keys.length || c.blocks.length)) { this.toast(a ? "Nothing copied" : "Select a player to paste onto", 1200); return; }
    const ids = [a.id, ...this.actorMulti.filter((x) => sc.actors.has(x))], t0 = this.kt();
    this.sceneEdit("Paste", ids, () => {
      for (const id of ids) {
        for (const b of c.blocks) sc.fill(id, r3(t0 + b.a), r3(t0 + b.b), structuredClone(b.v));
        const A = sc.actors.get(id)!;
        // onto a recording: one time's keys bend it as an edit there does, a run of them replaces its own
        if (!A.made && c.keys.every((k) => k.t === c.keys[0].t)) { for (const k of c.keys) this.keyApply(A, structuredClone(k.v), sc.stateAt(A, r3(t0 + k.t)), r3(t0 + k.t)); continue; }
        if (!A.made) for (const R of KEYROWS) {
          const ts = c.keys.flatMap((k) => (R.chans.some((x) => k.v[x] !== undefined) ? [t0 + k.t] : [])), lo = Math.min(...ts) - 1e-4, hi = Math.max(...ts) + 1e-4;
          for (const k of A.keys.filter((k) => k.t >= lo && k.t <= hi)) sc.unsetKey(id, k.t, R.chans);
        }
        for (const k of c.keys) sc.setKey(id, r3(t0 + k.t), structuredClone(k.v), undefined, k.ips);
      }
    });
    this.toast(`Pasted at ${fmt(t0)}${ids.length > 1 ? ` on ${ids.length} players` : ""}`, 1200);
  }

  /** the selected players go, after a confirm (undo brings them back) */
  private deleteActors(): void {
    const da = this.selActor(), ids = da ? [da.id, ...this.actorMulti] : [];
    if (!da || !window.confirm(ids.length > 1 ? `Delete these ${ids.length} players? Undo brings them back.` : `Delete ${da.name}${da.made ? "" : " and everything recorded of it"}? Undo brings it back.`)) return;
    this.sceneEdit("Delete player", ids, () => { this.actorSel = null; this.actorMulti = []; for (const id of ids) this.net.scene.removeActor(id); });
  }

  /** a copy of each selected player a metre to the camera's right, as a player of the scene; the copies are selected */
  private duplicateActor(): void {
    const lead = this.selActor();
    if (!lead) return;
    const sc = this.net.scene, src = [lead, ...this.actorMulti.flatMap((x) => sc.actors.get(x) ?? [])], side: Vec3 = [Math.cos(this.currentPose().yaw), 0, -Math.sin(this.currentPose().yaw)];
    const copies: string[] = [];
    // ids taken one by one inside the edit: each copy's id must see the ones made before it
    const made = () => {
      for (const a of src) {
        const { id } = this.newActorId();
        const keys = a.keys.map((k, i) => ({ t: k.t, v: { ...pick(k.v), ...(k.v.x !== undefined ? { x: k.v.x + side[0] } : {}), ...(k.v.z !== undefined ? { z: k.v.z + side[2] } : {}) }, ...(jumps(k, a.keys[i + 1]) ? { ip: "constant" as const } : { ip: k.ip ?? (k.rec ? "linear" as const : undefined), ...(k.ips ? { ips: k.ips } : {}) }) }));
        // an object: its kind and settings come with it
        if (a.kind) { sc.addActor({ id, name: `${a.name} 2`, team: a.team, kind: a.kind, ...(a.obj ? { obj: a.obj } : {}) }, keys); copies.push(id); continue; }
        // the model and headgear it shows now carry over as the copy's own keys (undo takes them with it)
        const chara = this.net.charaOf(a.id).chara, worn = actorEquip(a.id);
        if (keys[0] && chara) keys[0].v.chara = chara;
        sc.addActor({ id, name: `${this.nameOf(a.id)} 2`, team: a.team, ...(a.bot ? { bot: true } : {}) }, keys);
        if (worn && keys[0]) sc.addEvent({ t: keys[0].t, k: "equip", id, eq: { ...worn } });
        for (const { r } of sc.events.slice()) if (r.k === "leave" && r.id === a.id) sc.addEvent({ ...r, id });
        copies.push(id);
      }
    };
    // the undo step must cover ids that do not exist yet: the same ids newActorId will hand out, worked out first
    const ids: string[] = [];
    for (let n = 1; ids.length < src.length; n++) if (!sc.actors.has(`scene${n}`) && this.newActorIdFree(`scene${n}`)) ids.push(`scene${n}`);
    this.sceneEdit("Duplicate", ids, () => { this.keySel = []; this.dsBlocks = []; made(); });
    this.actorSel = copies[0];
    this.actorMulti = copies.slice(1);
    this.setOutline(this.actorSel);
    this.drawSide();
    this.toast(copies.length > 1 ? `${copies.length} copies added` : `${this.nameOf(copies[0])} added`, 1200);
  }

  // hidden while the dolly rides it: the path would sit in front of the lens
  private drawPath3d(): void {
    const g = this.pathViz, K = this.path.keys, a = this.path.start, span = Math.max(this.path.end - a, 1e-6);
    g.visible = this.mode !== "dolly" && !this.root.classList.contains("off");
    const head = K.length > 1 && this.time >= a && this.time <= a + span ? this.path.sample(this.time) : null;
    this.pathHead.visible = !!head;
    if (head) {
      const s = (performance.now() / 900) % 1;
      this.pathHead.position.set(...head.pos);
      this.pathHead.children[0].scale.setScalar(1 + s * 1.6);
      HALO_MAT.opacity = 0.45 * (1 - s);
    }
    const aspect = this.renderOpts.w / this.renderOpts.h, sig = `${this.sel}|${aspect}|${JSON.stringify(K)}`;
    this.syncGizmo();
    if (sig === this.pathSig) return;
    this.pathSig = sig;
    const P = this.pathParts;
    for (const c of [...P.children]) { P.remove(c); disposeViz(c); }
    const add = (o: THREE.Object3D) => { o.traverse((x) => (x.renderOrder = 999)); P.add(o); };
    const colorAt = (t: number) => PATH_A.clone().lerp(PATH_B, Math.min(1, Math.max(0, (t - a) / span)));
    if (K.length > 1) {
      // samples evenly spaced in time, so the curve's own parameter is time
      const n = Math.min(400, K.length * 40), pts: THREE.Vector3[] = [];
      for (let i = 0; i <= n; i++) { const p = this.path.sample(a + span * i / n); if (p) pts.push(new THREE.Vector3(...p.pos)); }
      const curve = new THREE.CatmullRomCurve3(pts), seg = pts.length * 2, rad = 6;
      // a locked-off shot has no length: a tube over it is all NaN
      if (curve.getLength() > 1e-4) {
        const tube = new THREE.TubeGeometry(curve, seg, 0.008, rad, false), col: number[] = [];
        for (let i = 0; i <= seg; i++) { const c = colorAt(a + span * curve.getUtoTmapping(i / seg, 0)); for (let j = 0; j <= rad; j++) col.push(c.r, c.g, c.b); }
        tube.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
        add(new THREE.Mesh(tube, TINT_MAT));
      }
    }
    K.forEach((k, i) => {
      const sel = i === this.sel, c = sel ? new THREE.Color(0xffffff) : colorAt(k.t), d = sel ? 0.42 : 0.3;
      const hy = d * Math.tan(THREE.MathUtils.degToRad(k.fov) / 2), hx = hy * aspect;
      const cam = new THREE.Group();
      cam.position.set(...k.pos);
      cam.rotation.order = "YXZ"; // as applyPose
      cam.rotation.set(k.pitch, k.yaw, k.roll);
      const o = new THREE.Vector3(), [q0, q1, q2, q3] = [[-hx, hy], [hx, hy], [hx, -hy], [-hx, -hy]].map(([x, y]) => new THREE.Vector3(x, y, -d));
      cam.add(new THREE.LineSegments(paint(new THREE.BufferGeometry().setFromPoints([o, q0, o, q1, o, q2, o, q3, q0, q1, q1, q2, q2, q3, q3, q0]), c), LINE_MAT));
      cam.add(new THREE.Mesh(new THREE.PlaneGeometry(hx * 2, hy * 2).translate(0, 0, -d), FILL_MAT));
      cam.add(new THREE.Mesh(paint(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-hx * 0.3, hy * 1.12, -d),
        new THREE.Vector3(hx * 0.3, hy * 1.12, -d), new THREE.Vector3(0, hy * 1.45, -d)]), c), TINT_MAT));
      cam.add(new THREE.Mesh(paint(new THREE.SphereGeometry(sel ? 0.05 : 0.035, 12, 8), c), TINT_MAT));
      const label = nodeLabel(String(i + 1), c, this.labelMats);
      label.position.set(0, hy * 1.45 + 0.13, -d);
      cam.add(label);
      add(cam);
    });
  }

  /** the handles on the selected campath node, else on the selected player (where it stands now) */
  private syncGizmo(): void {
    const k = this.path.keys[this.sel], tc = this.gizmo;
    const A = k || this.rendering ? undefined : this.selActor();
    // a hidden player has no body to pose: its handles stand where its keys put it
    const actor = A ? this.lastPoses.find((p) => p.id === A.id) ?? (A.keys.length ? this.net.scene.stateAt(A, this.time) : undefined) : undefined;
    const obj = k ? this.gizmoObj : actor ? this.actorObj : null;
    if (!obj || !this.pathViz.visible) { if (tc.object) tc.detach(); return; }
    if (!tc.dragging) { // mid-drag the handles own the pose
      if (k) { this.gizmoObj.position.set(...k.pos); this.gizmoObj.rotation.set(k.pitch, k.yaw, k.roll); }
      // its aim tilted only while rotating: moved, its handles stay level; an object's handles turn with it, and size it
      else if (actor && A?.kind) { const s = this.net.scene.objAt(A, this.time); this.actorObj.position.set(...s.pos); this.actorObj.rotation.set(s.pitch, s.yaw, s.roll); this.actorObj.scale.setScalar(A.kind === "prop" ? s.scale : 1); }
      else if (actor) { this.actorObj.position.set(...actor.pos); this.actorObj.rotation.set(tc.mode === "rotate" ? actor.pitch : 0, actor.yaw, 0); this.actorObj.scale.setScalar(1); }
    }
    if (tc.mode === "scale" && !(obj === this.actorObj && A?.kind === "prop")) tc.setMode("translate"); // only a prop sizes
    if (tc.object !== obj) tc.attach(obj);
    // a body turns (Y) and aims up or down (X), never rolls; an object turns any way
    tc.showX = true; tc.showZ = !(obj === this.actorObj && tc.mode === "rotate" && !A?.kind);
  }

  /** the rest of the group where the drag puts it: turned about the handles' player and moved as it is */
  private groupHeld(held: { pos: Vec3; yaw: number; pitch: number }): { id: string; pos: [number, number, number]; yaw: number; pitch: number }[] {
    const from = this.dragFrom;
    if (!from || !this.actorMulti.length) return [];
    const d: Vec3 = [held.pos[0] - from.pos[0], held.pos[1] - from.pos[1], held.pos[2] - from.pos[2]], turn = held.yaw - from.yaw;
    const tilt = this.gizmo.mode === "rotate" ? held.pitch - from.pitch : 0;
    return this.actorMulti.flatMap((id) => {
      const p = this.lastPoses.find((x) => x.id === id);
      return p ? [{ ...p, ...this.groupMove(p.pos, p.yaw, from.pos, d, turn), pitch: THREE.MathUtils.clamp(p.pitch + tilt, -1.55, 1.55) }] : [];
    });
  }

  /** a group member's place and facing after the lead moved by d and turned by `turn` about `pivot` */
  private groupMove(pos: readonly number[], yaw: number, pivot: Vec3, d: Vec3, turn: number): { pos: [number, number, number]; yaw: number } {
    const c = Math.cos(turn), sn = Math.sin(turn), x = pos[0] - pivot[0], z = pos[2] - pivot[2];
    return { pos: [pivot[0] + x * c + z * sn + d[0], pos[1] + d[1], pivot[2] - x * sn + z * c + d[2]], yaw: yaw + turn };
  }

  /** the selected player's pose while its handles are dragged */
  private actorHeld(): { id: string; pos: [number, number, number]; yaw: number; pitch: number } | null {
    const id = this.actorSel, o = this.actorObj;
    if (!id || !this.gizmo.dragging || this.gizmo.object !== o) return null;
    return { id, pos: [o.position.x, o.position.y, o.position.z], yaw: o.rotation.y, pitch: this.gizmo.mode === "rotate" || this.selActor()?.kind ? o.rotation.x : this.lastPoses.find((p) => p.id === id)?.pitch ?? 0 };
  }

  /** the player's handle drag went up or down (its Y handle): picked keys moved with it keep their heights */
  private dragUp = false;

  /** a handle drag let go: the player's position (and its turn, rotating) keyed at the playhead */
  private commitActorDrag(): void {
    const id = this.actorSel, o = this.actorObj, from = this.dragFrom;
    if (!id) return;
    this.dragFrom = null;
    const turn = from ? o.rotation.y - from.yaw : 0, tilt = from && this.gizmo.mode === "rotate" ? o.rotation.x - from.pitch : 0;
    const a = this.selActor(), sc = this.net.scene, mode = this.gizmo.mode;
    // an object: its whole turn (it rolls too), or its size
    if (a?.kind && (mode === "rotate" || mode === "scale")) {
      const roll = from ? o.rotation.z - from.roll : 0, ds = from ? o.scale.x - from.scale : 0;
      if (from && Math.abs(turn) + Math.abs(tilt) + Math.abs(roll) + Math.abs(ds) < 1e-5) return;
      const d: KeyDelta = mode === "scale" ? { scale: ds } : { yaw: turn, pitch: tilt, roll };
      if (from && !this.actorMulti.length && this.pickedEdit(a, d)) return;
      this.sceneEdit(mode === "scale" ? "Scale" : "Turn", [a.id], () => sc.setKey(a.id, this.kt(), mode === "scale" ? { scale: o.scale.x } : { yaw: o.rotation.y, pitch: o.rotation.x, roll: o.rotation.z }));
      this.toast(`Keyed ${this.nameOf(id)} at ${fmt(this.kt())}`, 900);
      return;
    }
    if (from && Math.hypot(o.position.x - from.pos[0], o.position.y - from.pos[1], o.position.z - from.pos[2]) < 1e-4 && Math.abs(turn) < 1e-5 && Math.abs(tilt) < 1e-5) return;
    // the handle used keys its own channel: a turn keys the facing, a tilt the aim, a move the place
    const vals: KeyIn = this.gizmo.mode !== "rotate" ? { pos: [o.position.x, o.position.y, o.position.z] } : !from ? { yaw: o.rotation.y, pitch: o.rotation.x } :
      { ...(Math.abs(turn) > 1e-5 ? { yaw: o.rotation.y } : {}), ...(Math.abs(tilt) > 1e-5 ? { pitch: o.rotation.x } : {}) };
    // on a picked key, the handles move and turn every picked key by as much
    if (a && from && !this.actorMulti.length) {
      const d: Vec3 = [o.position.x - from.pos[0], o.position.y - from.pos[1], o.position.z - from.pos[2]];
      if (this.pickedEdit(a, { ...Object.fromEntries(AXES.flatMap((c, i) => (Math.abs(d[i]) > 1e-6 ? [[c, d[i]]] : []))), ...(Math.abs(turn) > 1e-5 ? { yaw: turn } : {}), ...(Math.abs(tilt) > 1e-5 ? { pitch: tilt } : {}) }, { floor: this.floorSnap && !this.dragUp })) return;
    }
    if (a && from) {
      const d: Vec3 = [o.position.x - from.pos[0], o.position.y - from.pos[1], o.position.z - from.pos[2]];
      const group = this.actorMulti.flatMap((x) => { const g = sc.actors.get(x); return g ? [g] : []; });
      this.sceneEdit("Move players", [a.id, ...group.map((g) => g.id)], () => {
        this.keyApply(a, vals, sc.stateAt(a, this.time));
        for (const g of group) {
          const st = sc.stateAt(g, this.time), m = this.groupMove(st.pos, st.yaw, from.pos, d, turn);
          this.keyApply(g, this.gizmo.mode !== "rotate" ? { pos: m.pos } : { ...(vals.yaw !== undefined ? { pos: m.pos, yaw: m.yaw } : {}), ...(vals.pitch !== undefined ? { pitch: THREE.MathUtils.clamp(st.pitch + tilt, -1.55, 1.55) } : {}) }, st);
        }
      });
    } else if (a) this.keyHere(a, vals, sc.stateAt(a, this.time));
    this.toast(`Keyed ${this.nameOf(id)} at ${fmt(this.kt())}`, 900);
  }

  private gizmoMoved(): void {
    // a player dragged across keeps its feet on the floor; dragged up or down (the Y handle) it goes where it is put
    const ao = this.actorObj, tc = this.gizmo, obj = tc.object === ao && !!this.selActor()?.kind;
    if (tc.object === ao && tc.axis) this.dragUp = String(tc.axis).includes("Y");
    // a prop sizes evenly: by the handle pulled furthest
    if (obj && tc.mode === "scale" && this.dragFrom) { const f = this.dragFrom.scale, c = [ao.scale.x, ao.scale.y, ao.scale.z]; ao.scale.setScalar(Math.max(0.01, c.reduce((m, v) => (Math.abs(v - f) > Math.abs(m - f) ? v : m), f))); }
    // a turn about the world's up from its own ring, a tilt about its side from its own; the free rings decomposed, roll dropped
    if (tc.object === ao && tc.mode === "rotate" && this.dragFrom && !obj) {
      const f = this.dragFrom, e = new THREE.Euler().setFromQuaternion(ao.quaternion, "YXZ"), r = (tc as unknown as { rotationAngle: number }).rotationAngle; // set at runtime, missing from the types
      const yaw = tc.axis === "Y" ? f.yaw + r : tc.axis === "X" ? f.yaw : unwrap(e.y, f.yaw), pitch = tc.axis === "X" ? f.pitch + r : tc.axis === "Y" ? f.pitch : e.x;
      ao.rotation.set(THREE.MathUtils.clamp(pitch, -1.55, 1.55), yaw, 0);
    }
    if (tc.object === ao && tc.mode === "translate" && this.floorSnap && !String(tc.axis ?? "").includes("Y")) ao.position.y = this.floorAt(ao.position.x, ao.position.y, ao.position.z);
    const k = this.path.keys[this.sel], o = this.gizmoObj;
    if (!k || this.gizmo.object !== o) return;
    const was = { ...k }, others = [...this.camPicks].filter((x) => x !== k && this.path.keys.includes(x));
    k.pos = [o.position.x, o.position.y, o.position.z];
    for (const x of others) x.pos = x.pos.map((v, i) => v + k.pos[i] - was.pos[i]) as CamKey["pos"];
    if (this.gizmo.mode !== "rotate") return; // a move leaves the angles exactly as they were
    const e = new THREE.Euler().setFromQuaternion(o.quaternion, "YXZ");
    // past vertical YXZ returns the same turn as (pi - x, y + pi, z + pi): undo that, then stop short of vertical as the free camera does
    if (Math.abs(e.x) > 1 && Math.abs(unwrap(e.y, k.yaw) - k.yaw) > Math.PI / 2) e.set(Math.sign(e.x) * Math.PI - e.x, e.y + Math.PI, e.z + Math.PI);
    k.yaw = unwrap(e.y, k.yaw); k.pitch = THREE.MathUtils.clamp(e.x, -1.55, 1.55); k.roll = unwrap(e.z, k.roll);
    o.rotation.set(k.pitch, k.yaw, k.roll);
    for (const x of others) { x.yaw += k.yaw - was.yaw; x.pitch = THREE.MathUtils.clamp(x.pitch + k.pitch - was.pitch, -1.55, 1.55); x.roll += k.roll - was.roll; }
  }

  /** the players and dolly nodes on screen inside the client-px box: they become the selection (Shift: added to it) */
  private boxPick(x0: number, y0: number, x1: number, y1: number, add: boolean): void {
    const r = this.host.renderer.domElement.getBoundingClientRect(), v = new THREE.Vector3(), g = this.host.game, sc = this.net.scene;
    const inBox = (p: readonly number[]) => {
      v.set(p[0], p[1], p[2]).project(this.host.camera);
      const x = (v.x + 1) / 2 * r.width + r.left, y = (1 - v.y) / 2 * r.height + r.top;
      return v.z <= 1 && x >= x0 && x <= x1 && y >= y0 && y <= y1;
    };
    // a player by its middle (feet + 0.9 m, [RECRIADO]), as it stands at the playhead
    const ids = [...sc.actors.values()].flatMap((a) => {
      if (!a.keys.length || (this.mode === "pov" && a.id === g.observedId)) return [];
      const p = sc.stateAt(a, this.time).pos;
      return inBox([p[0], p[1] + (a.kind ? 0 : 0.9), p[2]]) ? [a.id] : [];
    });
    const nodes = this.pathViz.visible ? this.path.keys.filter((k) => inBox(k.pos)) : [];
    const had = add && this.actorSel ? [this.actorSel, ...this.actorMulti] : [], all = [...new Set([...had, ...ids])];
    if (!add || ids.length) { this.actorMulti = []; this.selectActor(all[0] ?? null); this.actorMulti = all.slice(1); this.setOutline(this.actorSel); }
    if (!add) this.camPicks.clear();
    for (const k of nodes) this.camPicks.add(k);
    this.sel = nodes.length ? this.path.keys.indexOf(nodes[0]) : add ? this.sel : -1;
    if (ids.length || nodes.length) this.toast(`${ids.length ? `${all.length} player${all.length === 1 ? "" : "s"}` : ""}${ids.length && nodes.length ? ", " : ""}${nodes.length ? `${nodes.length} node${nodes.length === 1 ? "" : "s"}` : ""} selected`, 900);
    this.drawSide(); this.drawBar();
  }

  private nodeAt(x: number, y: number): number {
    if (!this.pathViz.visible) return -1;
    const r = this.host.renderer.domElement.getBoundingClientRect(), v = new THREE.Vector3();
    let best = -1, bestD = 16 * 16;
    this.path.keys.forEach((k, i) => {
      v.set(...k.pos).project(this.host.camera);
      if (v.z > 1) return; // behind the camera
      const dx = (v.x + 1) / 2 * r.width + r.left - x, dy = (1 - v.y) / 2 * r.height + r.top - y, d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  }

  // ---- render ----
  private renderOpts = { w: 1920, h: 1080, fps: 500, codec: "prores422lt", name: "", passes: ["world"] as PassName[], joined: ["players", "effects", "viewmodel"] as PassName[], depthRange: 50, hudScale: 100, camera: false, camOrigin: "map" as CameraOrigin };

  /** [RECRIADO] the game's stage at the output's shape in the viewport slot (the window with the UI hidden): the preview is the render's frame */
  private layout(): void {
    const o = this.renderOpts, r = this.root.classList.contains("off") ? new DOMRect(0, 0, innerWidth, innerHeight) : this.slot.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    const k = Math.min(r.width / o.w, r.height / o.h), w = Math.max(2, Math.floor(o.w * k)), h = Math.max(2, Math.floor(o.h * k));
    const box = { position: "fixed", left: `${Math.round(r.left + (r.width - w) / 2)}px`, top: `${Math.round(r.top + (r.height - h) / 2)}px`, width: `${w}px`, height: `${h}px` };
    Object.assign(this.app.style, box);
    Object.assign(this.root.querySelector<HTMLElement>(".frame")!.style, box);
    this.root.style.setProperty("--vx", `${Math.round(r.left + r.width / 2)}px`);
    this.root.style.setProperty("--vy", `${Math.round(r.top + (r.height - h) / 2) + 16}px`);
    // [RECRIADO] the HUD laid out as the game would for output / scale (the exe uses fixed px), shrunk to the frame; capped at 8K wide
    const hud = document.getElementById("pbhud"), hw = Math.min(7680, Math.round(o.w * 100 / o.hudScale)), hh = Math.round(hw * o.h / o.w);
    if (hud) Object.assign(hud.style, { inset: "0 auto auto 0", width: `${hw}px`, height: `${hh}px`, transformOrigin: "0 0", transform: `scale(${w / hw})` });
    const { renderer, camera } = this.host, cv = renderer.domElement;
    if (this.rendering) { cv.style.width = `${w}px`; cv.style.height = `${h}px`; return; } // the drawing buffer stays the output's
    renderer.setSize(w, h);
    camera.aspect = o.w / o.h;
    camera.updateProjectionMatrix();
  }

  private async renderMovie(): Promise<void> {
    if (this.rendering) return;
    const { w, h, fps } = this.renderOpts;
    const a = this.inPt, b = this.outPt;
    if (b <= a) { this.toast("Set an in / out range first (B / N)"); return; }
    const name = this.movieName();
    const passes = this.recorded(), withCam = this.renderOpts.camera;
    if (!passes.length && !withCam) { this.toast("Pick at least one pass"); return; }
    // a stream without alpha goes as rgb24 (what ffmpeg would keep of rgba), or for the 4:2:2 profiles already as their YUV: half of rgba.
    // Only the sparse passes (mattes, wireframe) go as deltas: the others change everywhere each frame
    const streams = passes.map((p) => {
      const alpha = this.mattePass(p) && this.alphaFormat(), input: PixelFormat = p === "depth" ? "gray16le" : alpha ? "rgba" : this.alphaFormat() ? "rgb24" : "yuv422p";
      return { name: this.layersOf(p).join("-"), input, alpha, delta: this.mattePass(p) || p === "wireframe" };
    });
    const start = await fetch(`${DEMO_API}/render/start`, { method: "POST", body: JSON.stringify({ w, h, fps, codec: this.renderOpts.codec, name, passes: streams, camera: withCam }) });
    if (start.status === 503) {
      window.alert("Rendering needs ffmpeg, and none was found on PATH.\n\nInstall it (for example: winget install Gyan.FFmpeg), then restart the server.");
      return;
    }
    if (!start.ok) { this.toast(`Render failed to start: ${await start.text()}`); return; }
    const { jobs, camera: camJob } = await start.json() as { jobs: { id: string; file: string }[]; camera: string | null };
    const camKeys: AeCameraKey[] = [];
    const { renderer, camera } = this.host;
    const ratio = renderer.getPixelRatio(), audio = audioContext();
    this.rendering = true;
    this.pathViz.visible = false;
    this.setOutline(null); // the selection is the editor's: the frames are drawn without it (frame() puts it back afterwards)
    this.gizmo.detach(); // its invisible pickers still take drags; the next frame() puts it back
    this.cancelRender = false;
    this.playing = false;
    this.root.classList.add("off", "rendering");
    // the shown pass draws its own HUD when its file holds one; the next preview frame (drawViews) brings the page's back
    document.getElementById("pbhud")?.style.setProperty("opacity", "0");
    void audio.suspend(); // sounds would play at the render's crawl
    renderer.setPixelRatio(1);
    // the viewport already has the output's shape: only the drawing buffer grows to it
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    this.layout();
    const hudRoot = passes.some((p) => (p === "default" ? this.layersOf("world") : this.layersOf(p)).includes("hud")) ? document.getElementById("pbhud") : null;
    const step = 1 / fps; // game time, like IWXMVM: the playback speed is a preview setting only
    const frames = Math.max(1, Math.round((b - a) / step)); // a range under a frame still renders its in point
    const bf = brightnessFactor(), passer = (this.passes ??= new Passes(renderer));
    let ok = true;
    const inflight: Promise<void>[] = [];
    // one upload worker per stream: the deltas and their uploads run beside the drawing (made inside the try, so a failure ends the render)
    const upload = (j: (typeof jobs)[number], k: number) => {
      const w = new Worker(new URL("./frameUpload.worker.ts", import.meta.url), { type: "module", name: "pb-render-upload" });
      const done = new Map<number, (error: string | null) => void>();
      let dead: string | null = null;
      w.onmessage = (e: MessageEvent<UploadOut>) => { done.get(e.data.n)?.(e.data.error); done.delete(e.data.n); };
      w.onerror = (e) => { dead = `upload worker: ${e.message || "failed to load"}`; for (const f of done.values()) f(dead); done.clear(); };
      w.postMessage({ url: `${DEMO_API}/render/frame?id=${j.id}`, delta: streams[k].delta } satisfies UploadIn);
      const push = (n: number, bytes: Uint8Array<ArrayBuffer>) => new Promise<string | null>((sent) => {
        if (dead) { sent(dead); return; }
        done.set(n, sent);
        w.postMessage({ n, bytes } satisfies UploadIn, [bytes.buffer]);
      });
      return { w, push };
    };
    const uploads: ReturnType<typeof upload>[] = [];
    // frames a stream may have in flight: each holds its pixels and their delta in the worker, so ~256 MB in all
    const frameBytes = streams.reduce((s, x) => s + w * h * BYTES_PER_PIXEL[x.input], 0);
    const ahead = Math.max(1, Math.min(6, Math.floor(256e6 / (2 * frameBytes))));
    const send = async (n: number, all: Uint8Array<ArrayBuffer>[]) => {
      all.forEach((bytes, k) => inflight.push(uploads[k].push(n, bytes).then((error) => {
        if (error && ok) { ok = false; this.toast(`Render failed: ${error}`, 0); }
      })));
      // ffmpeg's own pace holds the rest back
      while (inflight.length >= ahead * jobs.length) await inflight.shift();
    };
    const t0 = performance.now(), bar = this.root.querySelector<HTMLElement>(".prog .pbar i")!, text = this.root.querySelector<HTMLElement>(".prog .ptext")!;
    bar.style.width = "0";
    text.textContent = "Starting…";
    try {
      uploads.push(...jobs.map(upload));
      this.seek(a); // the exact seek: the in point looks as it did in the preview
      for (let i = 0; i < frames && ok && !this.cancelRender; i++) {
        if (i) this.advance(step);
        else { this.objStep(0); this.host.simulate(0); this.updateCamera(0); }
        // every pass from this one simulated frame: the files line up exactly
        // on screen: the previewed pass when it is recorded, else the first one (the digits switch it while it renders)
        const want = this.passOf(this.preview), shown = passes.includes(want) ? want : passes[0] ?? "default";
        if (camJob) camKeys.push(aeCameraKey(camera, w, h));
        if (jobs.length) {
          const hud = hudRoot ? await this.hudCap.capture(hudRoot, w, h) : null;
          renderPbShadows(this.host.renderer, this.host.game.scene, this.host.camera);
          // the next frames draw while this one's deltas are made and uploaded
          await send(i, passer.capture(passes, streams.map((s) => s.input), this.passFrame(hud), bf, () => this.drawFrame(step), shown));
        } else if (i % 100 === 0) { this.drawFrame(step); await new Promise((r) => setTimeout(r)); } // the camera alone: a glimpse now and then, and Esc gets in
        const fps = (i + 1) / ((performance.now() - t0) / 1000), left = Math.round((frames - i - 1) / fps);
        bar.style.width = `${((i + 1) / frames) * 100}%`;
        text.innerHTML = `<span>Frame <b>${i + 1}</b> / ${frames}</span><span>${fps.toFixed(1)} fps</span><span>${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} left</span>
          <span style="flex:1"></span><span class="hint">${jobs.length ? `Showing ${this.passLabel(shown)}` : "Camera only"}${passes.length > 1 ? ` (${passes.map((p) => PASSES.indexOf(p === "default" ? "world" : p) + 1).join(" ")})` : ""} · Esc stops</span>`;
      }
      // a cancel keeps the frames already drawn, so every file ends on the same frame
      await Promise.all(inflight);
    } catch (e) {
      if (ok) { ok = false; this.toast(`Render failed: ${String(e)}`, 0); }
    } finally {
      for (const u of uploads) u.w.terminate(); // every frame they took is answered (inflight awaited), or the render failed
      // a cancel still finishes the file: every frame sent so far has been written in order (inflight awaited above)
      const ends = await Promise.all(jobs.map(async (j) => {
        const e = await fetch(`${DEMO_API}/render/${ok ? "end" : "abort"}?id=${j.id}`, { method: "POST" }).catch(() => null);
        return { ok: !!e?.ok, status: e?.status, ...(await e?.json().catch(() => ({})) as { file?: string; log?: string; error?: string }) };
      }));
      // the camera's keys go only with frames (a cancel keeps those drawn, as the files do)
      if (camJob) {
        const keep = ok && camKeys.length, origin = this.renderOpts.camOrigin;
        // shot start: the first frame's camera at the comp's centre, the rest moved with it
        if (keep && origin === "start") { const [x0, y0, z0] = camKeys[0]; for (const k of camKeys) { k[0] += w / 2 - x0; k[1] += h / 2 - y0; k[2] -= z0; } }
        const e = await fetch(`${DEMO_API}/render/${keep ? "camera" : "abort"}?id=${camJob}`, { method: "POST", body: keep ? JSON.stringify({ origin, keys: camKeys }) : null }).catch(() => null);
        if (keep) ends.push({ ok: !!e?.ok, status: e?.status, ...(await e?.json().catch(() => ({})) as { file?: string; log?: string; error?: string }) });
      }
      const bad = ends.find((e) => !e.ok);
      this.rendering = false;
      this.root.classList.remove("off", "rendering");
      void audio.resume();
      renderer.setPixelRatio(ratio);
      this.layout();
      const saved = `${ends[0]?.file}${ends.length > 1 ? ` + ${ends.length - 1} more file${ends.length > 2 ? "s" : ""}` : ""}`;
      // a failed render keeps its own error on screen
      if (ok) this.toast(!bad ? `${this.cancelRender ? "Stopped early, saved" : "Saved"} ${saved}` : bad.log ? `ffmpeg failed: ${bad.log}` : `Saving failed: ${bad.error ?? (bad.status ? `HTTP ${bad.status}` : "no answer from the dev server")}`, 8000);
    }
  }

  /** the passes a render records: a layer joined to the one under it goes in that one's; the viewmodel and HUD alone only in POV, the one mode that draws the gun and his HUD */
  private recorded(): PassName[] {
    const o = this.renderOpts;
    return PASSES.filter((p) => o.passes.includes(p) && !o.joined.includes(p) && (!povOnly(p) || this.mode === "pov")).map((p) => this.passOf(p));
  }

  /** [RECRIADO] the pass p is drawn in: the world's with every layer drawn joined is the default, the frame drawn once as the game draws it */
  /** p is the first layer of its file (its eye shows the whole file) */
  private heads(p: PassName): boolean {
    return this.layersOf(p)[0] === p;
  }

  private passOf(p: PassName): PassName {
    const head = this.layersOf(p)[0], j = this.renderOpts.joined;
    return head === "world" && j.includes("players") && j.includes("effects") && (j.includes("viewmodel") || this.mode !== "pov") ? "default" : head;
  }

  /** the layers recorded in one pass with p, the pass's own first; [p] for default, depth, normals, wireframe */
  private layersOf(p: PassName): readonly PassName[] {
    return layerPasses(this.renderOpts.joined).find((g) => (g as readonly PassName[]).includes(p)) ?? [p];
  }

  private passLabel(p: PassName): string {
    return this.layersOf(p).map((x) => PASS_INFO[x].label).join(" + ");
  }

  /** a layer pass over nothing (not the world's): its alpha is a matte */
  private mattePass(p: PassName): boolean {
    return p !== "world" && (LAYERS as readonly PassName[]).includes(p);
  }

  /** <file name or demo>_<player>_pov|third, or _cine; the server appends the first free number, then _<pass> */
  private movieName(): string {
    const who = this.net.roster().find((p) => p.id === this.host.game.observedId)?.name ?? "player";
    const tag = this.mode === "pov" || this.mode === "third" ? `_${who}_${this.mode}` : "_cine";
    return `${this.renderOpts.name || this.net.demo.name.replace(/\.pbdemo$/, "")}${tag}`.replace(/[^\w.-]/g, "_");
  }

  /** the viewport shows that layer alone (joined or not); the shown one again = back to default. While rendering: the recorded passes only, kept afterwards */
  private setPreview(p: PassName): void {
    if (this.rendering) p = this.passOf(p); // the render's own files
    if ((this.rendering && !this.recorded().includes(p)) || (povOnly(p) && this.mode !== "pov")) return;
    this.preview = p === this.preview && !this.rendering ? "default" : p;
    this.showPreview();
  }

  private showPreview(): void {
    this.previewLabel();
    if (this.tab === "render") this.drawSide();
  }

  /** the "Previewing" tag: its file's layers follow every link / unlink (drawSide) */
  private previewLabel(): void {
    const el = this.root.querySelector<HTMLElement>(".prev")!;
    el.style.display = this.preview === "default" ? "none" : "flex";
    this.root.querySelector(".frame")!.classList.toggle("pv", this.preview !== "default");
    el.innerHTML = `<span class="hint">Previewing</span><b>${this.rendering || this.heads(this.preview) ? this.passLabel(this.preview) : PASS_INFO[this.preview].label}</b><button data-eye="${this.preview}" title="Back to the default view">✕</button>`;
  }

  /** one fixed render step: demo clock, world, camera (the passes draw it) */
  /** the objects to the playhead (one the handles drag where they hold it), and the spawners fired up to it */
  private objStep(dt: number, held?: { id: string; pos: Vec3; yaw: number; pitch: number }): void {
    const sc = this.net.scene;
    this.objs.emit(sc, this.objT, this.time);
    this.objT = this.time;
    const o = this.actorObj, mine = held && sc.actors.get(held.id)?.kind;
    this.objs.sync(sc, this.time, dt, mine ? { ...held, roll: o.rotation.z, scale: o.scale.x } : undefined);
  }

  /** what a selection outlines: a player's body, a prop's model */
  private bodyOf(id: string | null | undefined): THREE.Object3D | undefined {
    return id ? this.host.game.remotes.get(id)?.charVisual.root ?? this.objs.rootOf(id) : undefined;
  }

  private advance(dt: number): void {
    this.time += dt;
    this.net.advance(this.time);
    this.host.game.poseRemotes(this.net.poses(this.time));
    this.objStep(dt);
    this.host.simulate(dt);
    this.updateCamera(dt);
  }

  // ---- input ----
  private wire(): void {
    const sig = { signal: this.ac.signal };
    // capture on window: the match's own keys (chat, radio, T, Tab...) never see a theater key
    window.addEventListener("keydown", (e) => {
      if (e.altKey && e.code === "Enter") return; // fullscreen (ui/fullscreen.ts)
      // a focused select: the keys that open the browser's popup open the theater menu instead (its Ctrl + wheel zooms the
      // page); with that menu open, they and Escape / the arrows close it, so the select never changes under it
      const fsel = (e.target as HTMLElement).closest?.("select");
      if (fsel && this.root.contains(fsel)) {
        const opens = e.code === "Space" || e.code === "Enter" || e.code === "F4" || (e.altKey && (e.code === "ArrowDown" || e.code === "ArrowUp"));
        const open = this.menuSel === fsel;
        if (opens || (open && (e.code === "Escape" || e.code.startsWith("Arrow")))) {
          e.preventDefault(); e.stopImmediatePropagation();
          if (open) this.closeMenu(); else this.selectMenu(fsel);
          return;
        }
      }
      if ((e.target as HTMLElement).closest?.("input,select")) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (e.code === "Escape" && this.menuItems.length) { this.closeMenu(); return; }
      if (this.rendering && e.code !== "Escape" && !e.code.startsWith("Digit")) return; // the clock and camera stay the render's
      this.held.add(e.code);
      if (!e.repeat) this.key(e);
    }, { capture: true, ...sig });
    window.addEventListener("keyup", (e) => { this.held.delete(e.code); e.stopImmediatePropagation(); }, { capture: true, ...sig });
    const cm = this.root.querySelector<HTMLElement>(".cmenu")!;
    cm.addEventListener("click", (e) => {
      const it = this.menuItems[+((e.target as HTMLElement).closest<HTMLElement>("[data-cm]")?.dataset.cm ?? -1)];
      if (typeof it === "object") { this.closeMenu(); it.run(); }
    }, sig);
    cm.addEventListener("contextmenu", (e) => e.preventDefault(), sig);
    window.addEventListener("mousedown", (e) => {
      // a select opens the theater's menu, not the browser's popup: Ctrl + wheel over that popup zooms the page past the block below
      const sel = e.button === 0 ? (e.target as HTMLElement).closest?.("select") : null;
      if (sel && this.root.contains(sel) && !sel.disabled) {
        e.preventDefault();
        sel.focus();
        if (this.menuSel === sel && !cm.hidden) this.closeMenu(); else this.selectMenu(sel);
        return;
      }
      if (!cm.hidden && !cm.contains(e.target as Node)) this.closeMenu();
    }, { capture: true, ...sig });
    window.addEventListener("wheel", (e) => { if (!cm.hidden && !cm.contains(e.target as Node)) this.closeMenu(); }, { capture: true, ...sig });
    window.addEventListener("blur", () => { this.held.clear(); this.looking = false; }, sig);
    window.addEventListener("resize", () => this.layout(), sig); // the slot's observer misses it with the UI hidden
    this.slotSeen.observe(this.slot);
    // no browser zoom (Ctrl + wheel, pinch): it would resize the frame; the UI has its own zoom
    window.addEventListener("wheel", (e) => { if (e.ctrlKey) e.preventDefault(); }, { capture: true, passive: false, ...sig });
    const cv = this.host.renderer.domElement;
    cv.addEventListener("mousedown", (e) => {
      if (this.rendering) return;
      if (e.button === 2) this.looking = true;
      if (e.button === 1 && this.mode !== "free" && this.mode !== "dolly") { e.preventDefault(); this.setPovFov(null); }
    }, sig);
    window.addEventListener("mouseup", (e) => { if (e.button === 2) this.looking = false; }, sig);
    // window, not canvas: the cursor keeps steering the mouse focus over the panels and while a render runs
    window.addEventListener("mousemove", (e) => { this.mouseXY = { x: e.clientX, y: e.clientY }; }, sig);
    window.addEventListener("mousemove", (e) => {
      if (!this.looking || this.mode !== "free" || this.rendering) return;
      const k = LOOK * this.free.fov / 70;
      this.free.yaw -= e.movementX * k;
      this.free.pitch = Math.max(-1.55, Math.min(1.55, this.free.pitch - e.movementY * k));
    }, sig);
    cv.addEventListener("wheel", (e) => {
      if (this.rendering) return;
      if (this.mode === "third") {
        e.preventDefault();
        this.setPovFov((this.povFov ?? Math.round(this.host.camera.fov)) + Math.sign(e.deltaY) * 2);
        return;
      }
      if (this.mode !== "free") return;
      e.preventDefault();
      if (e.altKey) this.free.roll += Math.sign(e.deltaY) * 0.02;
      else this.free.fov = Math.max(5, Math.min(140, this.free.fov + Math.sign(e.deltaY) * 2));
      this.toast(e.altKey ? `Roll ${(this.free.roll * 180 / Math.PI).toFixed(0)}°` : `FOV ${this.free.fov.toFixed(0)}°`, 800);
    }, { passive: false, ...sig });
    cv.addEventListener("contextmenu", (e) => e.preventDefault(), sig);
    // a left drag over the viewport (not on a handle) boxes players and dolly nodes, as Blender's box select; Shift adds
    let vbox: { x0: number; y0: number; on: boolean } | null = null, vboxEnd = 0;
    const boxEl = document.createElement("div");
    boxEl.style.cssText = "position:fixed;pointer-events:none;border:1px dashed rgba(255,255,255,.7);background:rgba(255,255,255,.08);display:none;z-index:5";
    this.root.append(boxEl);
    cv.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || this.rendering || this.gizmo.axis || this.walkTo) return;
      vbox = { x0: e.clientX, y0: e.clientY, on: false };
    }, sig);
    window.addEventListener("pointermove", (e) => {
      if (!vbox) return;
      if (!vbox.on && Math.hypot(e.clientX - vbox.x0, e.clientY - vbox.y0) < 4) return;
      vbox.on = true;
      Object.assign(boxEl.style, { display: "", left: `${Math.min(e.clientX, vbox.x0)}px`, top: `${Math.min(e.clientY, vbox.y0)}px`, width: `${Math.abs(e.clientX - vbox.x0)}px`, height: `${Math.abs(e.clientY - vbox.y0)}px` });
    }, sig);
    window.addEventListener("pointerup", (e) => {
      const b = vbox;
      vbox = null;
      boxEl.style.display = "none";
      if (!b?.on) return;
      vboxEnd = performance.now(); // its click is not a pick
      this.boxPick(Math.min(b.x0, e.clientX), Math.min(b.y0, e.clientY), Math.max(b.x0, e.clientX), Math.max(b.y0, e.clientY), e.shiftKey);
    }, sig);
    cv.addEventListener("click", (e) => {
      // the click that ends a handle drag or a box is not a pick
      if (this.rendering || this.gizmo.dragging || performance.now() - this.gizmoDragEnd < 150 || performance.now() - vboxEnd < 150) return;
      if (this.walkTo && this.selActor()) { this.walkClick(e.clientX, e.clientY); return; }
      const node = this.nodeAt(e.clientX, e.clientY);
      if (node >= 0) { if (e.shiftKey) this.camPicks.add(this.path.keys[node]); else this.camPicks.clear(); this.sel = node; this.drawSide(); return; }
      const id = this.actorAt(e.clientX, e.clientY);
      if (!id && this.sel >= 0) { this.sel = -1; this.drawSide(); }
      this.selectActor(id, e.shiftKey);
    }, sig);

    this.root.addEventListener("click", (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>("[data-a],[data-tab],[data-key],[data-del],[data-eye],[data-join],[data-pass],[data-cam],[data-speed],[data-dupa],[data-dela],[data-sa],[data-kd]");
      if (!b) return;
      if (b.dataset.speed) { this.speedIdx = +b.dataset.speed; this.drawBar(); return; }
      if (b.dataset.eye) { this.setPreview(b.dataset.eye as PassName); return; }
      if (b.dataset.join) {
        const l = b.dataset.join as PassName, o = this.renderOpts, rec = this.recorded().includes(this.passOf(l)), split = o.joined.includes(l);
        o.joined = split ? o.joined.filter((x) => x !== l) : [...o.joined, l];
        // a recorded layer stays in a file: joined, the pass it went into records; split off, it records as its pass did
        const into = this.layersOf(l)[0];
        o.passes = PASSES.filter((x) => (x !== into ? o.passes.includes(x) : split ? rec : rec || o.passes.includes(x)));
        this.drawSide();
        return;
      }
      if (b.dataset.pass) {
        const p = b.dataset.pass as PassName, o = this.renderOpts;
        o.passes = PASSES.filter((x) => (x === p ? !o.passes.includes(p) : o.passes.includes(x)));
        this.drawSide();
        return;
      }
      if (b.dataset.cam) { this.renderOpts.camera = !this.renderOpts.camera; this.drawSide(); return; }
      if (b.dataset.tab) { this.tab = b.dataset.tab; this.drawSide(); return; }
      const rowAct = b.dataset.dupa ?? b.dataset.dela;
      if (rowAct !== undefined) {
        // a row in the selection acts on the whole selection, another row on itself alone
        if (rowAct !== this.actorSel && !this.actorMulti.includes(rowAct)) this.selectActor(rowAct);
        if (b.dataset.dupa !== undefined) this.duplicateActor(); else this.deleteActors();
        return;
      }
      if (b.dataset.sa !== undefined) { this.selectActor(b.dataset.sa, (e as MouseEvent).shiftKey); return; }
      if (b.dataset.kd) { this.toggleChannelKey(b.dataset.kd as Chan); return; }
      if (b.dataset.key) { const k = this.path.keys[+b.dataset.key]; this.sel = +b.dataset.key; this.camPicks.clear(); if (k) { this.seek(k.t); this.free = { ...k, pos: [...k.pos] as CamKey["pos"] }; } this.drawSide(); return; }
      if (b.dataset.del) { this.removeKey(+b.dataset.del); return; }
      if (b.dataset.a === "pickChara" || b.dataset.a === "pickHat") { this.lookPicker(b.dataset.a, b); return; }
      if (b.dataset.a === "addProp" || b.dataset.a === "pickProp" || b.dataset.a === "addFx" || b.dataset.a === "pickFx") { void this.objPicker(b.dataset.a, b); return; }
      this.action(b.dataset.a!);
    }, sig);
    this.root.addEventListener("pointerdown", (e) => {
      const el = e.target as HTMLInputElement;
      if (e.button !== 0 || el.type !== "number" || !el.dataset.ch || document.activeElement === el) return;
      // not focused yet: a drag scrubs it, a click without one focuses it to type
      e.preventDefault();
      const x0 = e.clientX, v0 = +el.value || 0, step = +el.step || 1;
      let moved = false;
      const move = (m: PointerEvent) => {
        const dx = m.clientX - x0;
        if (!moved && Math.abs(dx) < 3) return;
        moved = true;
        // a step per 4 px; Shift for fine, Ctrl for coarse
        const v = v0 + Math.round(dx / 4) * step * (m.shiftKey ? 0.1 : m.ctrlKey ? 10 : 1);
        el.value = String(+inRange(el, v).toFixed(3));
      };
      el.setPointerCapture(e.pointerId);
      el.addEventListener("pointermove", move);
      el.addEventListener("lostpointercapture", () => {
        el.removeEventListener("pointermove", move);
        if (moved) el.dispatchEvent(new CustomEvent("change", { bubbles: true, detail: "scrub" })); // one key, one undo step, on release; picked keys move by as much
        else { el.focus(); el.select(); }
      }, { once: true });
    }, sig);
    this.root.addEventListener("change", (e) => {
      const t = e.target as HTMLInputElement | HTMLSelectElement;
      const o = this.renderOpts;
      // the scene panel: every change keys the playhead
      if (t.dataset.ch && this.actorSel) { this.setChannel(t.dataset.ch as Chan, t as HTMLInputElement, (e as CustomEvent).detail === "scrub"); return; }
      if (t.dataset.gch) { const k = t.dataset.gch; if ((t as HTMLInputElement).checked) this.gShow.add(k); else this.gShow.delete(k); this.gSig = ""; this.drawGraph(); return; }
      if (t.name.startsWith("sc-")) t.blur(); // focus kept would swallow the theater's keys
      const oa = this.selActor();
      if (oa?.kind && (t.name === "sc-ltype" || t.name === "sc-lshadow" || t.name === "sc-every")) {
        const v: ObjDef = t.name === "sc-ltype" ? { light: t.value === "spot" ? "spot" : "point" } : t.name === "sc-lshadow" ? { shadow: (t as HTMLInputElement).checked } : { every: ((x) => (x > 0 ? Math.max(0.05, x) : 0))(+t.value || 0) };
        this.sceneEdit(t.name === "sc-every" ? "Repeat" : "Light", [oa.id], () => this.net.scene.setDef(oa.id, { obj: { ...oa.obj, ...v } }));
        return;
      }
      if (t.name in this.choice) { this.choice[t.name] = t.type === "checkbox" ? String((t as HTMLInputElement).checked) : t.value; return; }
      if (t.name === "sc-pace") { this.walkPace = t.value as "walk" | "run" | "crouch"; if (this.walkTo) this.walkTo.pace = this.walkPace; return; }
      if (t.name === "sc-burst") { this.burstN = Math.max(1, Math.min(60, Math.round(+t.value) || 1)); t.value = String(this.burstN); return; }
      if (t.name === "sc-bkill") { this.burstKill = (t as HTMLInputElement).checked; return; }
      if (t.name === "sc-falloff") { this.falloff = Math.max(0, Math.min(30, +t.value || 0)); t.value = String(this.falloff); return; }
      if (t.name === "sc-len") { const v = Math.max(1, Math.min(3600, Math.round(+t.value) || 1)); this.sceneEdit("Scene length", [], () => { this.net.scene.len = v; }); return; }
      if ((t.name === "sc-aname" || t.name === "sc-team") && this.actorSel) {
        const id = this.actorSel, name = t.value.trim();
        // a recorded player's name is an edit over the whole demo (empty: the recorded one)
        if (t.name === "sc-aname" && !this.selActor()?.made) { this.sceneEdit("Rename", [], () => this.net.setName(id, name || null)); return; }
        if (t.name === "sc-team" || name) this.sceneEdit("Rename / team", [id], () => this.net.scene.setDef(id, t.name === "sc-team" ? { team: +t.value ? 1 : 0 } : { name }));
        return;
      }
      // even sizes: the 4:2:2 formats halve the width of the colour planes
      if (t.name === "w" || t.name === "h") { const v = Math.max(16, Math.min(t.name === "w" ? 7680 : 4320, Math.round(+t.value / 2) * 2 || 2)); o[t.name] = v; t.value = String(v); this.layout(); }
      else if (t.name === "watch") { t.blur(); this.setMode(this.mode === "third" ? "third" : "pov", t.value); } // focus kept would swallow the theater's keys
      else if (t.name === "speed") t.blur(); // the drag's end; on input it would cut the drag short
      else if (t.name === "fps") o.fps = +t.value;
      else if (t.name === "codec") { o.codec = t.value; this.drawSide(); } // the mattes' notes and swatches follow the alpha
      else if (t.name === "camtrack") { this.edit(() => { this.camTrack = t.value || null; }); t.blur(); }
      else if (t.name === "povfov") this.setPovFov(t.value === "" ? null : +t.value || null);
      else if (t.name === "name") { o.name = t.value; const el = this.root.querySelector(".files>div"); if (el) el.textContent = `${this.movieName()}#`; } // a redraw here would eat the click that blurred it
      else if (t.name === "depthrange") { o.depthRange = Math.max(1, +t.value || 50); t.value = String(o.depthRange); }
      else if (t.name === "hudscale") { o.hudScale = Math.max(25, Math.min(400, +t.value || 100)); t.value = String(o.hudScale); this.layout(); }
      else if (t.name === "camorigin") o.camOrigin = t.value === "start" ? "start" : "map";
      else if (t.name === "lookname") this.lookName = t.value;
      else if (t.name === "dofactor") this.dofActor = t.value || null;
      else if ((t.name === "kfov" || t.name === "kroll") && this.path.keys[this.sel]) {
        const k = this.path.keys[this.sel], nodes = this.camSet();
        this.edit(() => {
          const dv = t.name === "kfov" ? Math.max(5, Math.min(140, +t.value || k.fov)) - k.fov : (+t.value || 0) * Math.PI / 180 - k.roll;
          for (const x of nodes) if (t.name === "kfov") x.fov = Math.max(5, Math.min(140, x.fov + dv)); else x.roll += dv;
        });
      }
    }, sig);
    // the speed slider closes on a click anywhere else, the viewport included
    window.addEventListener("pointerdown", (e) => { if (!(e.target as Element).closest?.(".spd")) this.root.querySelector<HTMLElement>(".spop")!.hidden = true; }, sig);
    this.root.addEventListener("input", (e) => {
      const t = e.target as HTMLInputElement, k = t.dataset.look as keyof Look | undefined, d = t.dataset.dof as keyof Dof | undefined;
      if (t.name === "speed") { this.speedIdx = +t.value; this.drawBar(); return; }
      if (k) this.looks.set({ [k]: t.type === "checkbox" ? +t.checked : typeof this.looks.base[k] === "number" ? +t.value || 0 : t.value });
      else if (d) this.dof[d] = +t.value || 0;
      else return;
      if (t.type === "range") t.nextElementSibling!.textContent = t.value;
      if (d === "mode" || k === "fogMode" || k === "fogHeightOn" || k === "matMode") this.drawSide(); // their own controls per mode
    }, sig);
    // right-click a look / depth of field control: back to the map's own value / the default
    this.root.addEventListener("contextmenu", (e) => {
      // a panel key button: the blend of that key row at the playhead
      const kb = (e.target as HTMLElement).closest<HTMLElement>("[data-kd]"), A = this.selActor();
      if (kb && A) {
        e.preventDefault();
        const i = this.net.scene.keyAt(A, this.kt()), R = KEYROWS.find((r) => r.chans.includes(kb.dataset.kd as Chan));
        const c = R?.chans.find((x) => i >= 0 && A.keys[i].v[x] !== undefined);
        if (!R || !c) { this.toast("No key here: click to key it first", 1200); return; }
        const cur = ipOf(A.keys[i], c);
        this.menu(e, [`${R.noun[0].toUpperCase()}${R.noun.slice(1)} at ${fmt(A.keys[i].t)}`, ...IPS.map((ip) => ({ label: IP_LABEL[ip], on: ip === cur, run: () => this.setBlend(ip, R.chans) }))]);
        return;
      }
      const t = e.target as HTMLInputElement, k = t.dataset.look as keyof Look | undefined, d = t.dataset.dof as keyof Dof | undefined;
      if (!k && !d) return;
      e.preventDefault();
      if (t.type === "checkbox") t.checked = !!this.looks.base[k!];
      else t.value = String(k ? this.looks.base[k] : DOF_DEFAULT[d!]);
      t.dispatchEvent(new Event("input", { bubbles: true }));
    }, sig);
    this.wireTimeline();
    this.wireDope();
    this.wireGraph();
    // closing or reloading the tab with unsaved work: the browser asks first
    window.addEventListener("beforeunload", (e) => { if (this.losing()) e.preventDefault(); }, { signal: this.ac.signal });
  }

  private key(e: KeyboardEvent): void {
    const digit = /^Digit([1-8])$/.exec(e.code);
    if (digit) { this.setPreview(PASSES[+digit[1] - 1]); return; }
    switch (e.code) {
      case "Space": this.action("play"); break;
      case "ArrowUp": this.speedIdx = Math.min(SPEEDS.length - 1, this.speedIdx + 1); break;
      case "ArrowDown": this.speedIdx = Math.max(0, this.speedIdx - 1); break;
      case "ArrowLeft": if (e.altKey) { e.preventDefault(); this.nudgeKeys(-1, e.shiftKey); } else if (e.ctrlKey) this.holdStep(-1); else this.skip(-1); break;
      case "ArrowRight": if (e.altKey) { e.preventDefault(); this.nudgeKeys(1, e.shiftKey); } else if (e.ctrlKey) this.holdStep(1); else this.skip(1); break;
      case "KeyC": if (e.ctrlKey || e.metaKey) this.copyKeys(); break;
      case "KeyV": if (e.ctrlKey || e.metaKey) this.pasteKeys(); break;
      case "KeyB": this.action("setIn"); break;
      case "KeyN": this.action("setOut"); break;
      case "KeyM": this.addMarker(); break;
      case "KeyG": this.action("graph"); break;
      case "KeyF": this.setMode("free"); break;
      case "F2": this.setMode("pov"); break;
      case "F3": this.setMode("third"); break;
      case "BracketLeft": this.cycleTarget(-1); break;
      case "BracketRight": this.cycleTarget(1); break;
      case "KeyK": this.addKey(); break;
      case "KeyT": this.setBlend(null); break;
      case "F9": e.preventDefault(); this.setBlend("ease"); break; // After Effects' Easy Ease
      case "Period": case "NumpadDecimal": this.viewSelected(); break;
      case "KeyR": if (this.gizmo.object) {
        const prop = this.gizmo.object === this.actorObj && this.selActor()?.kind === "prop", m = this.gizmo.mode === "translate" ? "rotate" : this.gizmo.mode === "rotate" && prop ? "scale" : "translate";
        this.gizmo.setMode(m); this.toast(m === "rotate" ? "Rotate" : m === "scale" ? "Scale" : "Move", 800);
      } break;
      case "KeyI": if (e.altKey) this.deleteKeyHere(); else this.insertKey(); break;
      case "KeyZ": if (e.ctrlKey || e.metaKey) this.history(e.shiftKey); break;
      case "KeyL": this.edit(() => this.path.clear()); this.sel = -1; this.leaveDolly(); this.toast("Campath cleared"); this.drawSide(); break;
      case "KeyJ": this.action("dolly"); break;
      case "KeyO": this.action("loop"); break;
      case "Delete": case "Backspace":
        if (this.camSet().size) this.deleteCamPicks();
        else if (this.dsKeys.length || this.dsBlocks.length) this.deleteDsKeys();
        break;
      case "KeyH": this.root.classList.toggle("off"); this.layout(); break;
      case "Escape": this.cancelRender = true; if (this.walkTo) { this.walkTo = null; this.toast("Walk to: off", 800); if (this.tab === "scene") this.drawSide(); }
        else if (this.actorMulti.length) { this.actorMulti = []; this.setOutline(this.actorSel); if (this.tab === "scene") this.drawSide(); }
        break;
    }
  }

  private action(a: string): void {
    if (this.locked() && (a === "setIn" || a === "setOut" || a === "pathRange")) { this.toast("In / out follow the campath · unlock them to set them", 1400); return; }
    switch (a) {
      case "play": if (this.time >= this.net.demo.dur) this.seek(0); this.playing = !this.playing; break;
      case "back": this.skip(-1); break;
      case "magnet": this.magnet = !this.magnet; this.toast(this.magnet ? "Snapping on" : "Snapping off", 1000); this.drawBar(); break;
      case "loop": this.loop = !this.loop; this.toast(this.loop ? `Loop ${fmt(this.inPt)} – ${fmt(this.outPt)}` : "Loop off", 1000); this.drawBar(); break;
      case "fwd": this.skip(1); break;
      case "pov": this.setMode("pov"); break;
      case "third": this.setMode("third"); break;
      case "free": this.setMode("free"); break;
      case "dolly":
        if (this.mode === "dolly") { this.leaveDolly(); break; }
        if (this.path.keys.length < 2) { this.toast("Add at least two nodes (K)"); break; }
        this.setMode("dolly"); // play / pause stays as it is
        this.seek(this.path.start);
        break;
      case "add": this.addKey(); break;
      case "clear": this.edit(() => this.path.clear()); this.sel = -1; this.leaveDolly(); this.drawSide(); break;
      case "lockRange": this.edit(() => { this.lockRange = !this.lockRange; }); this.toast(this.lockRange ? "In / out locked to the campath" : "In / out unlocked", 1000); this.drawSide(); this.drawBar(); break;
      case "pathRange": if (this.path.keys.length > 1) this.edit(() => { this.inPt = this.path.start; this.outPt = this.path.end; }); this.drawSide(); break;
      case "setIn": this.edit(() => { if (this.time > this.outPt) this.outPt = Math.min(this.net.demo.dur, this.time + this.outPt - this.inPt); this.inPt = this.time; }); this.toast(`In ${fmt(this.inPt)}`); if (this.tab === "render") this.drawSide(); break;
      case "setOut": this.edit(() => { if (this.time < this.inPt) this.inPt = Math.max(0, this.time - (this.outPt - this.inPt)); this.outPt = this.time; }); this.toast(`Out ${fmt(this.outPt)}`); if (this.tab === "render") this.drawSide(); break;
      case "passesDefault": Object.assign(this.renderOpts, { passes: ["world"], joined: ["players", "effects", "viewmodel"], camera: false }); this.drawSide(); break;
      case "passesAll": Object.assign(this.renderOpts, { passes: [...PASSES], camera: true }); this.drawSide(); break;
      case "render": void this.renderMovie(); break;
      case "speed": { const pop = this.root.querySelector<HTMLElement>(".spop")!; pop.hidden = !pop.hidden; this.drawBar(); break; }
      case "save": void this.save(); break;
      case "discard": if (window.confirm("Discard your unsaved demo changes?")) this.discard(); break;
      case "zoomOut": this.setZoom(ZOOMS[Math.max(0, ZOOMS.indexOf(this.uiZoom) - 1)]); break;
      case "zoomIn": this.setZoom(ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(this.uiZoom) + 1)]); break;
      case "zoomReset": this.setZoom(1); break;
      case "addRed": void this.addActor(0); break;
      case "addBlue": void this.addActor(1); break;
      case "addKill": this.addKill(); break;
      case "addLight": this.addObject("light", { light: "point", shadow: false }); break;
      case "fireHere": case "clipHere": {
        const oa = this.selActor(), t = this.kt();
        if (!oa) break;
        const clip = this.clipChoice(oa.id);
        const len = a === "fireHere" ? 0.1 : this.objs.clipLength(oa.id, clip) ?? 2;
        this.sceneEdit(a === "fireHere" ? "Emit" : "Clip", [oa.id], () => this.net.scene.fill(oa.id, t, r3(t + Math.max(0.05, len)), a === "fireHere" ? { emit: true } : { clip }));
        break;
      }
      case "physDrop": this.physDrop(); break;
      case "aimAt": this.aimAt(); break;
      case "graph": if (!this.selActor()?.keys.length) { this.toast("Select a player or object to see its curves", 1400); break; } this.graphOn = !this.graphOn; this.dsSig = this.gSig = ""; this.drawBar(); break;
      case "trackAim": this.trackAim(); break;
      case "burst": void this.burst(); break;
      case "walkTo": this.walkTo = this.walkTo ? null : { pace: this.walkPace }; this.toast(this.walkTo ? "Walk to: click the floor for each stop (Esc ends)" : "Walk to: off", 1600); this.drawSide(); break;
      case "addHit": this.addHit(); break;
      case "dropFloor": this.dropToFloor(); break;
      case "simplify": {
        const sa = this.selActor(), sc = this.net.scene, pick = this.pickedOf();
        if (!sa) break;
        // the picked keys, else the in / out range
        const pt = pick ? sa.keys.flatMap((k) => (pick.os.has(k.o!) ? [k.t] : [])) : [];
        const from = pick ? Math.min(...pt) : this.inPt, to = pick ? Math.max(...pt) : this.outPt, group = pick ? [sa] : [sa, ...this.actorMulti.flatMap((x) => sc.actors.get(x) ?? [])];
        if (pick ? pt.length < 3 : from >= to) { this.toast(pick ? "Pick three keys or more to decimate" : "Pick keys or set an in / out range first (B / N)"); break; }
        // a picked key changes only on the rows it is picked on; a channel on no row (stance, weapon) with any of them
        const only = pick && ((o: number, c: Chan) => { const r = KEYROWS.findIndex((R) => R.chans.includes(c)); return r < 0 ? pick.os.has(o) : pick.has(KR + r, o); });
        let n = 0;
        this.sceneEdit("Decimate", group.map((g) => g.id), () => {
          this.keySel = [];
          for (const g of group) n += sc.simplify(g.id, from, to, undefined, undefined, only || undefined);
        });
        this.toast(`${n} key${n === 1 ? "" : "s"} simplified away`, 1500);
        break;
      }
      case "resetActor": {
        const id = this.actorSel, d = this.net.demo;
        if (!id) break;
        this.sceneEdit("Reset look", [], () => {
          if (d.names?.[id] !== undefined) this.net.setName(id, null);
          if (d.charas?.[id] !== undefined) this.net.setChara(id, null);
          if (d.hats?.[id] !== undefined) this.net.setHat(id, null);
        });
        break;
      }
      case "focusActor":
        if (this.dofActor === this.actorSel && this.dof.mode === 3) this.dof.mode = 0;
        else { this.dofActor = this.actorSel; this.dof.mode = 3; }
        this.drawSide();
        break;
      case "lookLoad": void this.loadLook(); break;
      case "lookSave": void this.saveLook(); break;
      case "lookDel": void this.deleteLook(); break;
      case "lookReset": this.looks.set(this.looks.base); this.dof = { ...DOF_DEFAULT }; this.lookName = ""; this.drawSide(); break;
      case "exit": {
        if (!this.losing() || window.confirm(this.unsaved() ? "Exit and lose your unsaved changes?" : "Exit and lose the campath? It is never saved.")) this.host.exit();
        break;
      }
    }
  }

  // ---- timeline ----
  /** the shown span of the demo (s): the wheel zooms around the cursor, the middle button or Shift + wheel pans */
  private view = { a: 0, b: 0 };
  /** the playhead at the last timeline draw */
  private barT = 0;
  private loop = false;
  private magnet = true;
  /** what the last drag step snapped onto, for the tooltip */
  private snapped: string | null = null;

  /** t pulled onto what is within a few px, unless snapping is off or Alt is held; `skip`: the keys being dragged, never targets */
  private magnetT(t: number, w: number, e: { altKey: boolean }, ends = true, skip?: ReadonlySet<unknown>): number {
    this.snapped = null;
    if (!this.magnet || e.altKey) return t;
    let best = t, gap = 6;
    const A = this.selActor(), a0 = this.tlT(this.tlX(t, w) - 8, w), b0 = this.tlT(this.tlX(t, w) + 8, w), near: [number, string][] = [];
    // the selected player's keys and the kills, only those near the cursor (a recording has a key per tick); in the graph, the shown curves' keys
    const vis = this.graphOn ? GRAPH.filter((c) => this.gShow.has(c.k)).map((c) => c.ch) : null;
    if (A) for (let i = keyFrom(A.keys, a0); i < A.keys.length && A.keys[i].t <= b0; i++) {
      const k = A.keys[i];
      if ((k.o === undefined || !skip?.has(k.o)) && (!vis || vis.some((c) => k.v[c] !== undefined))) near.push([k.t, "Key"]);
    }
    for (const k of this.killRecs) if (k.t >= a0 && k.t <= b0) near.push([k.t, "Kill"]);
    const targets: [number, string][] = [...this.path.keys.flatMap((k, i): [number, string][] => (skip?.has(k) ? [] : [[k.t, `Node ${i + 1}`]])), ...this.markers.map((m): [number, string] => [m.t, m.name]), ...near];
    if (ends) targets.push([this.inPt, "In point"], [this.outPt, "Out point"]);
    for (const [s, label] of targets) {
      const d = Math.abs(this.tlX(s, w) - this.tlX(t, w));
      if (d < gap) { gap = d; best = s; this.snapped = label; }
    }
    return best;
  }

  private tlX(t: number, w: number): number { return TL_PAD + ((t - this.view.a) / (this.view.b - this.view.a)) * (w - 2 * TL_PAD); }
  private tlT(x: number, w: number): number { return this.view.a + ((x - TL_PAD) / (w - 2 * TL_PAD)) * (this.view.b - this.view.a); }

  /** a middle drag pans the time view on any canvas that shows it (timeline, dope sheet, graph); the wheel goes to the timeline's zoom */
  private timeNav(cv: HTMLCanvasElement): void {
    const sig = { signal: this.ac.signal };
    cv.addEventListener("mousedown", (e) => {
      if (e.button !== 1) return;
      e.preventDefault(); // no autoscroll
      e.stopImmediatePropagation();
      // by ratio: right however the UI zoom scales the box on screen
      const x0 = e.clientX, v = { ...this.view }, s = v.b - v.a, px = cv.getBoundingClientRect().width / cv.clientWidth;
      const move = (m: MouseEvent) => this.setView(s, v.a - ((m.clientX - x0) / px / (cv.clientWidth - 2 * TL_PAD)) * s, 0);
      window.addEventListener("mousemove", move, sig);
      window.addEventListener("mouseup", () => window.removeEventListener("mousemove", move), { once: true, ...sig });
    }, { capture: true, ...sig });
    if (cv !== this.tl) cv.addEventListener("wheel", (e) => { e.preventDefault(); this.tl.dispatchEvent(new WheelEvent("wheel", e)); }, { passive: false, ...sig });
  }

  /** a span `s` long with time `at` kept `k` of the way across, inside the demo */
  private setView(s: number, at: number, k: number): void {
    const dur = this.net.demo.dur;
    s = Math.max(Math.min(MIN_VIEW, dur), Math.min(dur, s));
    const a = Math.max(0, Math.min(dur - s, at - k * s));
    this.view = { a, b: a + s };
    this.drawBar();
  }

  /** what sits under timeline x: a dolly node, the in / out handle, kills */
  private tlHit(x: number, y: number, w: number, h: number) {
    const near = (t: number) => Math.abs(this.tlX(t, w) - x) < 5;
    // the ruler (kills, markers) over the campath lane
    const lane = y < TL_RULER ? -1 : 0;
    const key = lane === 0 ? this.path.keys.findIndex((k) => near(k.t)) : -1;
    // the ruler only moves the playhead
    // both handles at one x: the cursor's side picks, or the range could never open to the right
    // locked to the campath, the handles only show the range
    const edge = y < TL_RULER || this.locked() ? null : near(this.outPt) && (!near(this.inPt) || x > this.tlX(this.inPt, w)) ? "out" as const : near(this.inPt) ? "in" as const : null;
    const kills = lane < 0 ? this.killRecs.filter((k) => near(k.t)) : [];
    return { key, edge, kills };
  }

  /** a box dragged over the Camera lane's empty space: picks the nodes in its time span */
  private camBox: { t0: number; t1: number } | null = null;

  private wireTimeline(): void {
    const cv = this.tl, sig = { signal: this.ac.signal };
    this.view = { a: 0, b: this.net.demo.dur };
    let drag: { kind: "seek" | "in" | "out" | "range" | "box"; from: number; view: { a: number; b: number } } | { kind: "cam"; from: number; lead: CamKey; t0: Map<CamKey, number> } | null = null;
    this.timeNav(cv);
    // the cursor in the timeline's own px, by ratio: right however the UI zoom scales its box on screen
    const at = (e: MouseEvent) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * cv.clientWidth, y: (e.clientY - r.top) / r.height * cv.clientHeight }; };
    const tAt = (x: number) => Math.max(0, Math.min(this.net.demo.dur, this.tlT(x, cv.clientWidth)));
    cv.addEventListener("mousedown", (e) => {
      const p = at(e), hit = this.tlHit(p.x, p.y, cv.clientWidth, cv.clientHeight);
      const mk = p.y < TL_RULER ? this.markerAt(p.x, cv.clientWidth) : -1;
      if (mk >= 0 && e.button === 2) { const m = this.markers[mk]; this.edit(() => { this.markers = this.markers.filter((x) => x !== m); }); this.drawBar(); return; }
      if (mk >= 0 && e.button === 0) { this.seek(this.markers[mk].t); this.drawBar(); return; }
      if (e.button === 2) {
        if (hit.key >= 0) this.removeKey(hit.key);
        else if (hit.kills.length) this.removeKill(hit.kills[0]);
        return;
      }
      if (e.button !== 0) return;
      const item = this.path.keys[hit.key];
      if (item && this.clickNode(hit.key, e.shiftKey)) {
        const P = this.camSet();
        this.snap(); this.keyDrag = true;
        drag = { kind: "cam", from: tAt(p.x), lead: item, t0: new Map([...P].map((x) => [x, x.t])) };
        this.drawSide(); this.drawBar();
        return;
      }
      if (item) { this.drawSide(); this.drawBar(); return; }
      if (e.shiftKey && !this.locked() && p.y >= TL_RULER) { const t = this.magnetT(tAt(p.x), cv.clientWidth, e, false); this.snap(); this.rangeDrag = true; drag = { kind: "range", from: t, view: this.view }; this.inPt = this.outPt = t; this.drawBar(); return; }
      if (hit.edge) { this.snap(); this.rangeDrag = true; drag = { kind: hit.edge, from: p.x, view: this.view }; return; }
      if (hit.kills.length) { this.seek(hit.kills[0].t); this.drawBar(); return; } // a kill marker: jump to it
      // the Camera lane's empty space: a box picks what is in it; the ruler scrubs
      if (p.y >= TL_RULER) { const t = tAt(p.x); this.camBox = { t0: t, t1: t }; drag = { kind: "box", from: p.x, view: this.view }; this.drawBar(); return; }
      drag = { kind: "seek", from: p.x, view: this.view };
      this.seek(this.magnetT(tAt(p.x), cv.clientWidth, e), false);
      this.drawTip(p);
    }, sig);
    cv.addEventListener("dblclick", (e) => {
      const p = at(e), mk = p.y < TL_RULER ? this.markerAt(p.x, cv.clientWidth) : -1;
      if (mk < 0) return;
      const m = this.markers[mk], name = window.prompt("Marker name", m.name)?.trim().slice(0, 24);
      if (name) { this.edit(() => { this.markers = this.markers.map((x) => (x === m ? { ...x, name } : x)); }); this.drawBar(); }
    }, sig);
    cv.addEventListener("wheel", (e) => {
      e.preventDefault();
      const p = at(e), w = cv.clientWidth, s = this.view.b - this.view.a;
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { this.setView(s, this.view.a + ((e.shiftKey ? e.deltaY : e.deltaX) / (w - 2 * TL_PAD)) * s, 0); return; }
      this.setView(s * Math.exp(e.deltaY * 0.0015), this.tlT(p.x, w), (p.x - TL_PAD) / (w - 2 * TL_PAD));
    }, { passive: false, ...sig });
    const tip = this.root.querySelector<HTMLElement>(".tltip")!;
    const ro = new ResizeObserver((es) => {
      for (const e of es) {
        if (e.target === tip) { this.tipW = e.borderBoxSize[0].inlineSize; this.placeTip(tip); }
        else this.tlSize = { w: cv.clientWidth, h: cv.clientHeight };
      }
    });
    ro.observe(tip);
    ro.observe(cv);
    this.ac.signal.addEventListener("abort", () => ro.disconnect());
    let hover: MouseEvent | null = null, moved: MouseEvent | null = null;
    cv.addEventListener("mousemove", (e) => { hover = e; }, sig);
    cv.addEventListener("mouseleave", () => { hover = null; this.drawTip(null); }, sig);
    window.addEventListener("mousemove", (e) => { if (drag !== null) moved = e; }, sig);
    this.tlFlush = () => {
      // the hover point read before the drag writes styles: a read after them forces a layout
      const hp = hover && at(hover);
      hover = null;
      if (moved) { const e = moved; moved = null; dragTo(e); }
      if (hp) this.drawTip(hp);
    };
    const dragTo = (e: MouseEvent) => {
      if (drag === null) return;
      const p = at(e), t = tAt(p.x);
      if (drag.kind === "cam") {
        // every picked item by as much as the one held, its landing caught by the magnet; none before 0
        const d = drag, lead0 = d.t0.get(d.lead)!, first = Math.min(...d.t0.values());
        const dt = Math.max(-first, this.magnetT(lead0 + t - d.from, cv.clientWidth, e, false, new Set(d.t0.keys())) - lead0);
        for (const [x, t0] of d.t0) x.t = r3(t0 + dt);
        this.path.keys.sort((a, b) => a.t - b.t);
        if (this.locked()) { this.inPt = this.path.start; this.outPt = this.path.end; }
        const lk = this.path.keys[this.sel]; if (lk) this.sel = this.path.keys.indexOf(lk);
        this.drawBar(); this.drawTip(p);
        return;
      }
      if (drag.kind === "box") { if (this.camBox) this.camBox.t1 = t; this.drawBar(); return; }
      if (drag.kind === "seek") { this.pendingSeek = this.magnetT(t, cv.clientWidth, e); this.drawTip(p); return; }
      else if (drag.kind === "in") this.inPt = Math.min(this.magnetT(t, cv.clientWidth, e, false), this.outPt);
      else if (drag.kind === "out") this.outPt = Math.max(this.magnetT(t, cv.clientWidth, e, false), this.inPt);
      else { const s = this.magnetT(t, cv.clientWidth, e, false); this.inPt = Math.min(drag.from, s); this.outPt = Math.max(drag.from, s); }
      this.drawBar();
      this.drawTip(p); // after the snap, so it can say what it caught
    };
    window.addEventListener("mouseup", (e) => {
      this.tlFlush(); // the release lands where the last move went
      if (drag?.kind === "cam") this.landNodes(new Set(drag.t0.keys()), this.path.keys[this.sel]);
      else if (drag?.kind === "box") {
        const b = this.camBox!;
        this.camBox = null;
        if (Math.abs(this.tlX(b.t1, cv.clientWidth) - this.tlX(b.t0, cv.clientWidth)) < 3) { this.camPicks.clear(); this.sel = -1; this.seek(this.magnetT(b.t0, cv.clientWidth, e)); this.drawSide(); }
        else {
          const a = Math.min(b.t0, b.t1) - 1e-6, z = Math.max(b.t0, b.t1) + 1e-6;
          this.camPicks = new Set(this.path.keys.filter((k) => k.t >= a && k.t <= z));
          this.sel = this.path.keys.findIndex((k) => this.camPicks.has(k));
          if (this.camPicks.size) { this.dsKeys = []; this.dsBlocks = []; this.drawDope(); }
          this.drawSide();
        }
        this.drawBar();
      }
      else if (drag?.kind === "seek") this.seek(this.pendingSeek ?? this.time);
      else if (drag) { this.rangeDrag = false; this.snapEnd(); if (this.tab === "render") this.drawSide(); } // its range line
      const ended = drag !== null, p = at(e);
      drag = null;
      this.snapped = null;
      // a drag can end off the timeline, where no mouseleave hides the tip
      if (ended) this.drawTip(p.x >= 0 && p.x <= cv.clientWidth && p.y >= 0 && p.y <= cv.clientHeight ? p : null);
    }, sig);
  }

  // ---- scene building ----
  private walkPace: "walk" | "run" | "crouch" = "walk";
  private burstN = 5;
  private burstKill = false;
  /** the Scene panel's target, aim, zone and headshot picks (by control name): a redraw keeps them */
  private readonly choice: Record<string, string> = { "sc-victim": "", "sc-aim": "", "sc-zone": "torso", "sc-hs": "false", "sc-clip": "", "sc-pdur": "4", "sc-ptoss": "0" };

  /** Walk to: the floor under the cursor becomes the player's next stop, after its last key at the pace's speed; it turns to face the way it goes */
  private walkClick(x: number, y: number): void {
    const A = this.selActor(), sc = this.net.scene, g = this.host.game;
    if (!A || !this.walkTo) return;
    if (!A.made) { this.toast("Walk to places stops for players made in the scene (a recorded one walks its recording)", 2200); return; }
    const r = this.host.renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), this.host.camera);
    const o = ray.ray.origin, d = ray.ray.direction, hit = g.world.castRay(new g.R.Ray({ x: o.x, y: o.y, z: o.z }, { x: d.x, y: d.y, z: d.z }), 200, true, undefined, WORLD_ONLY_QUERY);
    if (!hit) { this.toast("Click on the map's floor", 1200); return; }
    const p: Vec3 = [o.x + d.x * hit.timeOfImpact, o.y + d.y * hit.timeOfImpact, o.z + d.z * hit.timeOfImpact];
    // from its last position key; its first stop goes at the playhead
    const L = A.keys.filter((k) => AXES.some((c) => k.v[c] !== undefined)), last = L.at(-1), t0 = last ? last.t : this.kt(), from = last ? sc.stateAt(A, t0).pos : p;
    const pace = this.walkTo.pace, speed = pbBotSpeed(0, 1, { crouch: pace === "crouch", zoom: false, firing: false, walk: pace === "walk" });
    const dist = Math.hypot(p[0] - from[0], p[2] - from[2]), yaw = dist > 0.05 ? Math.atan2(-(p[0] - from[0]), -(p[2] - from[2])) : sc.stateAt(A, t0).yaw;
    const t1 = r3(t0 + (last ? Math.max(0.2, dist / speed) : 0)), id = A.id;
    const crouch = pace === "crouch", turn = r3(t0 + Math.min(0.15, (t1 - t0) / 3));
    this.sceneEdit("Walk to", [id], () => {
      // it arrives facing the way it came, turns just after (not over the leg before), then walks on the floor; every stop says its stance
      if (last) {
        sc.setKey(id, t0, { crouch });
        sc.setKey(id, turn, { yaw, crouch }, "linear");
        const i = sc.keyAt(A, t0);
        if (i >= 0) sc.setInterp(id, [i], "linear");
      }
      sc.setKey(id, t1, { pos: p, yaw, crouch }, "linear");
      if (last) sc.floorSpan(id, t0, t1, this.stepFloor); // over the ground between, not through it
    });
    if (this.net.demo.dur < t1 + 1) { this.net.scene.len = Math.max(this.net.scene.len, t1 + 1); this.sceneChanged(); }
    this.seek(t1);
    this.toast(`Stop at ${fmt(t1)} (${dist.toFixed(1)} m)`, 900);
  }

  /** Blender's Track To, baked: the aim on the target from the in to the out point, a key every tick (a recording) or tenth of a second */
  private trackAim(): void {
    const A = this.selActor(), sc = this.net.scene, tid = this.root.querySelector<HTMLSelectElement>('[name="sc-aim"]')?.value, B = tid ? sc.actors.get(tid) : undefined;
    if (!A || !B) return;
    const from = this.inPt, to = this.outPt;
    if (to <= from) { this.toast("Set an in / out range to track over (B / N)", 1600); return; }
    const times = A.made ? Array.from({ length: Math.floor((to - from) / 0.1) + 1 }, (_, i) => r3(from + i * 0.1)) : A.keys.filter((k) => k.t >= from - 1e-4 && k.t <= to + 1e-4).map((k) => k.t);
    const aims = times.map((t) => {
      const p = sc.stateAt(A, t).pos, q = sc.stateAt(B, t).pos, dx = q[0] - p[0], dz = q[2] - p[2];
      return { t, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(q[1] + 1.2 - (p[1] + 1.6), Math.hypot(dx, dz)) }; // [RECRIADO] chest and eye heights by eye
    });
    // its own keys blend straight; a key already there keeps its interpolation (it shapes the path too)
    this.sceneEdit("Track aim", [A.id], () => { for (const k of aims) sc.setKey(A.id, k.t, { yaw: k.yaw, pitch: k.pitch }, A.made && sc.keyAt(A, k.t) < 0 ? "linear" : undefined); });
    this.toast(`${this.nameOf(A.id)} tracks ${this.nameOf(B.id)} over ${(to - from).toFixed(1)} s`, 1400);
  }

  /** shots from the playhead at the weapon's rate, each a hit on the picked player; the last kills if asked */
  private async burst(): Promise<void> {
    const A = this.selActor(), sc = this.net.scene, vid = this.root.querySelector<HTMLSelectElement>('[name="sc-victim"]')?.value, V = vid ? sc.actors.get(vid) : undefined;
    if (!A || !V) { this.toast("Pick who is hit"); return; }
    const n = Math.max(1, Math.min(60, this.burstN)), zone = (this.root.querySelector<HTMLSelectElement>('[name="sc-zone"]')?.value ?? "torso") as HitZone;
    const t0 = this.kt(), st = sc.stateAt(A, t0), weapon = (st.weaponId && this.weaponNames.get(st.weaponId)) || st.weapon || "";
    // [INFERIDO] 600 rpm where the weapon's fire delay is not in weapons.json
    const db = (await weaponChoices().catch(() => null))?.db, gap = Math.max(0.05, (st.weaponId && db?.def(st.weaponId)?.fireDelay) || 0.1), id = A.id;
    const hs = !!this.root.querySelector<HTMLInputElement>('[name="sc-hs"]')?.checked;
    if (!sc.stateAt(V, t0).alive) { this.toast(`${this.nameOf(V.id)} is dead there`, 1200); return; }
    let fired = 0, last = t0;
    this.sceneEdit("Burst", [id, V.id], () => {
      for (let i = 0; i < n; i++) {
        const t = r3(t0 + i * gap), vs = sc.stateAt(V, t);
        if (!vs.alive) break; // dead already: no more shots, and no second kill
        fired++; last = t;
        const point: Vec3 = [vs.pos[0], vs.pos[1] + (zone === "head" ? 1.6 : zone === "torso" ? 1.2 : 0.6), vs.pos[2]];
        sc.addEvent({ t, k: "hit", e: { attackerId: id, victimId: V.id, weapon, weaponId: st.weaponId || undefined, zone, baseDamage: 0, preScaled: true, helmetPenetrate: 0, falloff: 1, point, t: Math.round(t * 1000) } });
        this.keyShot(id, t, Math.min(0.1, gap / 2));
      }
      // the kill with the last shot, in the same undo step
      if (this.burstKill && fired === n) this.killApply(A, V.id, last, hs, false);
    });
    this.toast(`${fired} shot${fired === 1 ? "" : "s"} at ${this.nameOf(V.id)}${this.burstKill && fired === n ? ", the last kills" : ""}`, 1200);
  }

  /** a marker at the playhead, named in order */
  private addMarker(): void {
    const t = this.kt();
    if (this.markers.some((m) => Math.abs(m.t - t) < 1e-3)) { this.toast("A marker is already here", 900); return; }
    let n = this.markers.length + 1;
    while (this.markers.some((m) => m.name === `M${n}`)) n++;
    this.edit(() => { this.markers = [...this.markers, { t, name: `M${n}` }].sort((a, b) => a.t - b.t); });
    this.drawBar();
    this.toast(`Marker M${n} at ${fmt(t)} (right-click it on the ruler to delete, double-click to rename)`, 1600);
  }

  /** the marker under ruler x, within 5 px */
  private markerAt(x: number, w: number): number {
    return this.markers.findIndex((m) => Math.abs(this.tlX(m.t, w) - x) < 5);
  }

  // ---- graph editor ----
  private graphVal(A: SceneActor, c: GraphDef, t: number): number | undefined {
    const v = this.net.scene.channelAt(A, c.ch, t);
    return v === undefined ? undefined : c.of(v);
  }
  /** the graph shows: on, and a selected player with keys to show */
  private graphShown(): boolean { return this.graphOn && !!this.selActor()?.keys.length; }

  /** the picked keys by curve: the graph's own picks while the dope sheet's are still made from them, else each picked row key on every curve of its row */
  private gPickList(): GPick[] {
    const g = this.gPicks;
    if (g && g.of === this.dsKeys) return g.picks;
    return this.dsKeys.flatMap((p) => GRAPH.filter((c) => graphRow(c) === p.r).map((c) => ({ o: p.o, c: c.k })));
  }
  /** sets the graph's picks, and the dope sheet's (one per key and row) from them */
  private setGPicks(picks: GPick[]): void {
    const rows = new Map<string, { r: number; o: number }>();
    for (const p of picks) { const r = graphRow(GRAPH.find((c) => c.k === p.c)!); rows.set(`${r}|${p.o}`, { r, o: p.o }); }
    this.dsKeys = [...rows.values()];
    this.gPicks = { picks, of: this.dsKeys };
  }

  /** picked keys' channels moved in time by dt (a key's picked channels together); their picks where they land */
  private moveCurves(A: SceneActor, picks: readonly { o: number; c: GraphDef }[], dt: number): GPick[] {
    const byO = new Map<number, GraphDef[]>(), groups = new Map<string, { os: number[]; cs: GraphDef[] }>(), out: GPick[] = [];
    for (const p of picks) byO.set(p.o, [...(byO.get(p.o) ?? []), p.c]);
    for (const [o, cs] of byO) { const id = cs.map((c) => c.k).sort().join(), g = groups.get(id) ?? { os: [], cs }; g.os.push(o); groups.set(id, g); }
    const G = [...groups.values()], landed = this.net.scene.moveGroups(A.id, G.map((g) => ({ os: g.os, chans: g.cs.map((c) => c.ch) })), dt);
    G.forEach((g, i) => { for (const o of landed[i]) out.push(...g.cs.map((c) => ({ o, c: c.k }))); });
    return out;
  }

  /** each shown curve's value range in view (fixed while keys are dragged, or the curves would slide under the cursor) */
  private graphRanges(A: SceneActor, w: number): Map<GraphCh, [number, number]> {
    const out = new Map<GraphCh, [number, number]>();
    for (const c of GRAPH) {
      if (!this.gShow.has(c.k)) continue;
      const fixed = this.gDrag?.ranges.get(c.k);
      if (fixed) { out.set(c.k, fixed); continue; }
      let lo = Infinity, hi = -Infinity;
      for (let x = 0; x <= w; x += 3) { const v = this.graphVal(A, c, this.tlT(x, w)); if (v !== undefined) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
      if (lo > hi) continue;
      const pad = Math.max((hi - lo) * 0.08, c.min);
      out.set(c.k, [lo - pad, hi + pad]);
    }
    return out;
  }

  private drawGraph(): void {
    const A = this.selActor(), wrap = this.ge.closest<HTMLElement>(".graph")!, on = this.graphShown();
    if (wrap.hidden !== !on) wrap.hidden = !on;
    if (!A || !on) return;
    // only the curves the selection can have (a player's health, an object's roll, size and light)
    for (const el of wrap.querySelectorAll<HTMLInputElement>("[data-gch]")) { const c = GRAPH.find((x) => x.k === el.dataset.gch), off = !!c?.kinds && !c.kinds.includes(A.kind ?? "player"); const l = el.closest("label")!; if (l.hidden !== off) l.hidden = off; }
    const cv = this.ge, w = cv.clientWidth, h = cv.clientHeight, dpr = window.devicePixelRatio || 1;
    if (!w) return;
    const ps = this.gPickSet;
    if (ps.of !== this.dsKeys) { ps.of = this.dsKeys; ps.set = new Set(this.gPickList().map((p) => `${p.c}|${p.o}`)); ps.ver++; }
    const picked = ps.set, sig = `${w}|${h}|${dpr}|${this.view.a}|${this.view.b}|${this.time}|${A.id}|${this.sceneVer}|${this.gVer}|${[...this.gShow].join()}|${ps.ver}`;
    if (sig === this.gSig) return;
    this.gSig = sig;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext("2d")!, ranges = this.graphRanges(A, w), Y = (v: number, [lo, hi]: [number, number]) => GP + (1 - (v - lo) / (hi - lo)) * (h - 2 * GP);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.fillStyle = "#1c2024"; for (const f of [0.25, 0.5, 0.75]) g.fillRect(0, Math.round(h * f), w, 1);
    let drawn = 0;
    for (const c of GRAPH) {
      const r = ranges.get(c.k);
      if (!r) continue;
      g.strokeStyle = c.col; g.lineWidth = 1.5; g.beginPath();
      let pen = false;
      for (let x = 0; x <= w; x += 2) {
        const v = this.graphVal(A, c, this.tlT(x, w));
        if (v === undefined) { pen = false; continue; }
        if (pen) g.lineTo(x, Y(v, r)); else { g.moveTo(x, Y(v, r)); pen = true; }
      }
      g.stroke();
      // its keys (a recorded tick one each) as handles; where they crowd, dots (zoom in to grab one)
      const K = A.keys;
      let last = -Infinity;
      for (let i = keyFrom(K, this.view.a - 1); i < K.length && K[i].t <= this.view.b + 1; i++) {
        const k = K[i];
        if (k.v[c.ch] === undefined) continue;
        const x = this.tlX(k.t, w), y = Y(c.of(k.v[c.ch]), r), sel = picked.has(`${c.k}|${k.o}`);
        let nx = Infinity;
        for (let j = i + 1; j < K.length; j++) if (K[j].v[c.ch] !== undefined) { nx = this.tlX(K[j].t, w); break; }
        const s = Math.min(x - last, nx - x) >= 9 ? 3.5 : 1.5;
        last = x;
        g.fillStyle = c.col; g.fillRect(x - s, y - s, 2 * s, 2 * s);
        if (sel) { g.strokeStyle = "#fff"; g.lineWidth = 1.5; g.strokeRect(x - s - 0.5, y - s - 0.5, 2 * s + 1, 2 * s + 1); }
        else if (s > 2) { g.strokeStyle = "#0d0f11"; g.lineWidth = 1; g.strokeRect(x - s, y - s, 2 * s, 2 * s); }
      }
      // the curve's own scale at the left edge
      g.fillStyle = c.col; g.font = "10px system-ui, sans-serif"; g.textBaseline = "top";
      const i = drawn++;
      g.fillText(`${c.label} ${c.fmt(r[1])} – ${c.fmt(r[0])}`, 6 + (i % 3) * 140, 2 + Math.floor(i / 3) * 11);
    }
    const px = Math.round(this.tlX(this.time, w));
    g.fillStyle = "#f0a830"; g.fillRect(px, 0, 1, h);
    if (this.gBox) { const b = this.gBox; selBox(g, Math.min(b.x0, b.x1), Math.min(b.y0, b.y1), Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0)); }
  }

  /** the key handle under (x, y) on a shown curve, within 6 px */
  private graphHit(x: number, y: number, w: number, h: number): { c: GraphCh; idx: number } | null {
    const A = this.selActor();
    if (!A) return null;
    const ranges = this.graphRanges(A, w), K = A.keys;
    let best: { c: GraphCh; idx: number } | null = null, gap = 6;
    for (const c of GRAPH) {
      const r = ranges.get(c.k);
      if (!r) continue;
      for (let i = keyFrom(K, this.tlT(x - 6, w)); i < K.length && K[i].t <= this.tlT(x + 6, w); i++) {
        const k = K[i];
        if (k.v[c.ch] === undefined) continue;
        const d = Math.hypot(this.tlX(k.t, w) - x, GP + (1 - (c.of(k.v[c.ch]) - r[0]) / (r[1] - r[0])) * (h - 2 * GP) - y);
        if (d <= gap) { gap = d; best = { c: c.k, idx: i }; }
      }
    }
    return best;
  }

  private wireGraph(): void {
    const cv = this.ge, sig = { signal: this.ac.signal };
    const at = (e: MouseEvent) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * cv.clientWidth, y: (e.clientY - r.top) / r.height * cv.clientHeight }; };
    cv.addEventListener("mousedown", (e) => {
      const A = this.selActor(), p = at(e), hit = this.graphHit(p.x, p.y, cv.clientWidth, cv.clientHeight);
      if (!A) return;
      if (e.button === 2) {
        if (!hit) return;
        const k = A.keys[hit.idx], ch = GRAPH.find((c) => c.k === hit.c)!.ch;
        this.sceneEdit("Delete key", [A.id], () => this.net.scene.unsetKey(A.id, k.t, [ch]));
        return;
      }
      if (e.button !== 0) return;
      this.dropCamPick();
      // empty space: a box picks the shown curves' keys in it (Shift adds); a click without a drag lets them go and moves the playhead
      if (!hit) { this.gBox = { x0: p.x, y0: p.y, x1: p.x, y1: p.y, add: e.shiftKey }; return; }
      const o = A.keys[hit.idx].o;
      if (o === undefined) return;
      // a pick is a key on one curve: Shift + click picks more (or drops one), on any curves; a drag moves every picked key
      const list = this.gPickList(), has = list.some((q) => q.o === o && q.c === hit.c);
      if (e.shiftKey) { this.setGPicks(has ? list.filter((q) => q.o !== o || q.c !== hit.c) : [...list, { o, c: hit.c }]); this.gVer++; this.drawGraph(); this.drawBar(); return; }
      if (!has) this.setGPicks([{ o, c: hit.c }]);
      const byO = new Map(A.keys.map((k) => [k.o, k])), all = this.gPickList();
      const picks = all.flatMap((q) => {
        const k = byO.get(q.o), c = GRAPH.find((x) => x.k === q.c)!;
        return k && this.gShow.has(q.c) && k.v[c.ch] !== undefined ? [{ o: q.o, c, t0: k.t, v0: c.of(k.v[c.ch]) }] : [];
      });
      // one undo step for the whole drag, taken before it starts
      const nk = new Set(picks.map((pk) => pk.o)).size;
      this.undoStack.push(this.snapNow([A.id], nk > 1 ? `Graph edit (${nk} keys)` : "Graph edit"));
      this.keyDrag = true;
      this.gDrag = { lead: o, picks, x0: p.x, y0: p.y, ranges: this.graphRanges(A, cv.clientWidth), tOn: false, vOn: false, moved: false, keys0: A.keys.slice(), now: picks.map((pk) => ({ o: pk.o, c: pk.c.k })), rest: ((on) => all.filter((q) => !on.has(`${q.c}|${q.o}`)))(new Set(picks.map((pk) => `${pk.c.k}|${pk.o}`))) };
      this.gVer++; this.drawGraph();
    }, sig);
    window.addEventListener("mousemove", (e) => {
      if (this.gBox) { const p = at(e); this.gBox = { ...this.gBox, x1: p.x, y1: p.y }; this.gSig = ""; this.drawGraph(); return; }
      const d = this.gDrag, A = this.selActor();
      if (!d || !A) return;
      const p = at(e), dx = p.x - d.x0, dy = p.y - d.y0, sc = this.net.scene, w = cv.clientWidth;
      // each axis wakes past 4 px, so a straight drag stays straight; Shift keeps only the larger one (After Effects)
      if (Math.abs(dx) > 4) d.tOn = true;
      if (Math.abs(dy) > 4) d.vOn = true;
      const lock = e.shiftKey ? (Math.abs(dx) > Math.abs(dy) ? "t" : "v") : null, moveV = d.vOn && lock !== "t", moveT = d.tOn && lock !== "v";
      if (!d.tOn && !d.vOn) return;
      A.keys = d.keys0.slice();
      sc.touch(A.id);
      if (moveV) {
        // each curve by the same height on screen, in its own units
        const f = -dy / (cv.clientHeight - 2 * GP), byO = new Map(A.keys.map((k) => [k.o, k])), vals = new Map<number, KeyVals>();
        // a key's curves gathered first: two of one channel (a colour's red and green) each keep the other's edit
        for (const pk of d.picks) {
          const k = byO.get(pk.o), r = d.ranges.get(pk.c.k), v = vals.get(pk.o) ?? {};
          if (k && r) vals.set(pk.o, { ...v, ...pk.c.to(pk.v0 + f * (r[1] - r[0]), v[pk.c.ch] ?? k.v[pk.c.ch], A.kind) });
        }
        for (const [o, v] of vals) sc.setKey(A.id, byO.get(o)!.t, v);
      }
      d.now = d.picks.map((pk) => ({ o: pk.o, c: pk.c.k }));
      if (moveT) {
        const lead = d.picks.find((pk) => pk.o === d.lead) ?? d.picks[0];
        // no picked key before 0
        const to = this.magnetT(lead.t0 + this.tlT(p.x, w) - this.tlT(d.x0, w), w, e, false, new Set(d.picks.map((pk) => pk.o)));
        const shift = Math.max(r3(to) - lead.t0, -Math.min(...d.picks.map((pk) => pk.t0)));
        if (Math.abs(shift) > 1e-4) d.now = this.moveCurves(A, d.picks, shift);
      }
      d.moved = true;
      this.gVer++; this.drawGraph();
    }, sig);
    window.addEventListener("mouseup", (e) => {
      const b = this.gBox, BA = this.selActor();
      if (b) {
        this.gBox = null;
        const w = cv.clientWidth, h = cv.clientHeight;
        if (!b.add) { this.dsKeys = []; this.dsBlocks = []; }
        if (Math.hypot(b.x1 - b.x0, b.y1 - b.y0) < 3) {
          this.gVer++; this.drawGraph(); if (this.tab === "scene") this.drawSide();
          this.seek(this.magnetT(Math.max(0, Math.min(this.net.demo.dur, this.tlT(b.x0, w))), w, e)); this.snapped = null; this.drawBar();
          return;
        }
        if (BA) {
          const ranges = this.graphRanges(BA, w), x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1), y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1), K = BA.keys;
          const list = this.gPickList().slice(), seen = new Set(list.map((q) => `${q.c}|${q.o}`));
          for (const c of GRAPH) {
            const r = ranges.get(c.k);
            if (!r) continue;
            for (let i = keyFrom(K, this.tlT(x0, w)); i < K.length && K[i].t <= this.tlT(x1, w); i++) {
              const k = K[i], y = k.v[c.ch] === undefined ? NaN : GP + (1 - (c.of(k.v[c.ch]) - r[0]) / (r[1] - r[0])) * (h - 2 * GP);
              if (k.o !== undefined && y >= y0 && y <= y1 && !seen.has(`${c.k}|${k.o}`)) { seen.add(`${c.k}|${k.o}`); list.push({ o: k.o, c: c.k }); }
            }
          }
          this.setGPicks(list);
        }
        this.gVer++; this.drawGraph(); this.drawDope(); if (this.tab === "scene") this.drawSide();
        return;
      }
      const d = this.gDrag;
      if (!d) return;
      this.gDrag = null;
      this.keyDrag = false;
      this.snapped = null;
      const A = this.selActor();
      if (A) { const os = new Set(A.keys.map((k) => k.o)); this.setGPicks([...d.now, ...d.rest].filter((q) => os.has(q.o))); }
      if (d.moved) { this.redoStack = []; this.sceneChanged(); } else { this.undoStack.pop(); this.gVer++; this.drawGraph(); }
    }, sig);
    cv.addEventListener("dblclick", (e) => {
      const A = this.selActor(), p = at(e);
      if (!A || this.graphHit(p.x, p.y, cv.clientWidth, cv.clientHeight)) return;
      // a key on every shown curve at that time, holding the values the curves have there
      const t = r3(Math.max(0, this.tlT(p.x, cv.clientWidth))), st = this.net.scene.stateAt(A, t), vals: KeyVals = {};
      for (const c of GRAPH) if (this.gShow.has(c.k)) Object.assign(vals, { [c.ch]: structuredClone(chanOf(st, c.ch)) });
      if (Object.keys(vals).length) this.sceneEdit("Key curves", [A.id], () => this.net.scene.setKey(A.id, t, vals));
    }, sig);
    cv.addEventListener("contextmenu", (e) => e.preventDefault(), sig);
    this.timeNav(cv);
    cv.addEventListener("mousemove", (e) => {
      if (this.gDrag) return;
      const p = at(e), hit = this.graphHit(p.x, p.y, cv.clientWidth, cv.clientHeight);
      cv.style.cursor = hit ? "grab" : "crosshair";
      cv.title = hit ? "Drag up / down to change it, sideways to retime it (Shift: one direction only); Shift + click picks more keys, on any curves, to move together; right-click takes it off this curve"
        : "Double-click to key the shown curves here; click to move the playhead. Decimate (Scene tab) thins a stretch's keys";
    }, sig);
  }

  // ---- dope sheet ----
  /** each row's blocks for the selected player (cached until the scene changes) */
  private dopeRuns(A: SceneActor): { a: number; b: number; v: unknown }[][] {
    const sig = `${A.id}|${this.sceneVer}|${this.net.demo.dur}`;
    if (this.dsRuns.sig !== sig) this.dsRuns = { sig, rows: DOPE.map((r) => (r.val ? this.net.scene.runsOf(A, r.reads ?? r.group, r.val, this.net.demo.dur) : this.net.scene.runs(A, r.c, this.net.demo.dur)).filter((x) => r.on(x.v))),
      keys: KEYROWS.map((r) => A.keys.flatMap((k) => { const c = r.chans.find((x) => k.v[x] !== undefined); return k.o !== undefined && c ? [{ t: k.t, o: k.o, ip: ipOf(k, c) }] : []; })) };
    return this.dsRuns.rows;
  }
  /** each key row's diamonds for the selected player, a recorded tick one each */
  private dopeKeys(A: SceneActor): { t: number; o: number; ip: Interp }[][] { this.dopeRuns(A); return this.dsRuns.keys; }

  /** the block under x on a row, and which part: an end within 4 px of a block wide enough to have ends */
  private dopeHit(x: number, y: number, w: number): { row: number; run: { a: number; b: number; v?: unknown } | null; mode: "body" | "a" | "b"; ko?: number } {
    const row = this.dsVis[Math.floor(y / this.rowH)] ?? -2, A = this.selActor(); // -2: no row there (none shown)
    if (!A || row === -2) return { row, run: null, mode: "body" };
    if (row >= KR) {
      // the nearest diamond within 5 px
      let ko: number | undefined, gap = 5;
      const L = this.dopeKeys(A)[row - KR] ?? [], to = this.tlT(x + 5, w);
      for (let i = keyFrom(L, this.tlT(x - 5, w)); i < L.length && L[i].t <= to; i++) { const dx = Math.abs(this.tlX(L[i].t, w) - x); if (dx <= gap) { gap = dx; ko = L[i].o; } }
      return { row, run: null, mode: "body", ko };
    }
    // a block under the pointer first; else an end within 6 px outside one grips it, so a sliver can still be stretched
    let near: { row: number; run: { a: number; b: number; v?: unknown }; mode: "a" | "b" } | null = null, gap = 6;
    for (const m of membersOf(row)) {
      const runs = this.dopeRuns(A)[m] ?? [];
      for (let i = runFrom(runs, this.tlT(x - 6, w)); i < runs.length; i++) {
        const r = runs[i], x0 = this.tlX(r.a, w), x1 = Math.max(x0 + 3, this.tlX(r.b, w));
        if (x0 - 6 > x) break;
        if (x >= x0 && x <= x1) {
          const ends = x1 - x0 >= 12;
          return { row: m, run: r, mode: ends && x - x0 < 4 ? "a" : ends && x1 - x < 4 ? "b" : "body" };
        }
        const dx = x < x0 ? x0 - x : x - x1;
        if (dx < gap) { gap = dx; near = { row: m, run: r, mode: x < x0 ? "a" : "b" }; }
      }
    }
    return near ?? { row, run: null, mode: "body" };
  }

  /** a row's channels on the player at t */
  private groupAt(A: SceneActor, R: DopeRow, t: number): KeyVals {
    const st = this.net.scene.stateAt(A, t), v = Object.fromEntries(R.group.map((c) => [c, structuredClone(st[c as keyof PlayerState])])) as KeyVals;
    // a shot recorded as the "fire" action alone (trigger up) moves, copies and pastes as the trigger
    if (R.c === "firing" && st.torsoAction === "fire") v.firing = true;
    return v;
  }

  /** what a block goes back to when it moves away: the value before it, or the row's resting one where that is the block's own */
  private restOf(A: SceneActor, R: DopeRow, t: number, vals: KeyVals, end?: number): KeyVals {
    // nothing before the scene's first block: it takes what follows it (a weapon has no resting value)
    const before = this.groupAt(A, R, t < 0.001 && !Object.keys(R.rest).length && end !== undefined ? end + 1e-3 : Math.max(0, t - 0.001)) as Record<string, unknown>, own = vals as Record<string, unknown>;
    for (const c of R.group) if (c in R.rest && (t < 0.001 || JSON.stringify(before[c]) === JSON.stringify(own[c]))) before[c] = (R.rest as Record<string, unknown>)[c];
    if (before.torsoAction === "fire") before.torsoAction = "idle"; // a shot before it would last as long as the block
    if (R.c === "firing") before.firing = false;
    return before as KeyVals;
  }

  private drawDope(): void {
    const A = this.selActor(), wrap = this.ds.closest<HTMLElement>(".dope")!, off = this.graphShown() || !A;
    // no player picked: its rows fold away and the Camera lane takes the dock's pull
    const tlH = `${TL_H + (!A && !this.graphShown() ? this.dockPull : 0)}px`;
    if (this.tl.style.height !== tlH) this.tl.style.height = tlH;
    if (wrap.hidden !== off) wrap.hidden = off;
    if (off) return;
    const rows = this.dopeRuns(A), keys = this.dopeKeys(A);
    // the key rows, then the rows the player has something on (Blender's dope sheet; right-click adds the others)
    // the Weapon row always: a player who never swaps can still be given another gun
    // an object's own rows likewise: a spawner's Emit row always
    const vis = [...KEYROWS.flatMap((R, i) => (keys[i].length && fits(R, A) ? [KR + i] : [])), ...[...new Set(DOPE.flatMap((r, i) => (fits(r, A) && (rows[i].length || r.c === "weaponId" || r.c === "emit") ? [headOf(i)] : [])))].sort((x, y) => x - y)];
    if (vis.join() !== this.dsVisSig) {
      this.dsVisSig = vis.join();
      this.dsVis = vis;
      wrap.querySelector(".lanes")!.innerHTML = vis.length ? vis.map((r) => (r >= KR ? `<span title="${KEYROWS[r - KR].tip.toLowerCase()}">${KEYROWS[r - KR].label}</span>` : `<span title="${DOPE[r].tip.toLowerCase()}">${DOPE[r].lane ?? DOPE[r].label}</span>`)).join("") : "<span>Actions</span>";
    }
    // the dock pulled up: its height shared among the rows (up to three times as tall), the rest below them
    const rowH = Math.min(DS_ROW * 3, DS_ROW + Math.floor(this.dockPull / Math.max(1, vis.length))), dsH = `${vis.length * DS_ROW + this.dockPull}px`;
    if (rowH !== this.rowH || this.ds.style.height !== dsH) { this.rowH = rowH; this.root.style.setProperty("--ds-row", `${rowH}px`); this.ds.style.height = dsH; }
    const cv = this.ds, w = cv.clientWidth, h = cv.clientHeight, dpr = window.devicePixelRatio || 1, d = this.dsDrag;
    if (!w) return;
    const sig = `${w}|${h}|${dpr}|${this.view.a}|${this.view.b}|${this.time}|${this.inPt}|${this.outPt}|${A?.id}|${this.sceneVer}|${d ? [d.row, d.da, d.db, d.copy].join() : ""}|${this.dsKeys.map((k) => `${k.r}:${k.o}`).join()}|${this.dsBlocks.map((k) => `${k.r}:${k.a}`).join()}|${this.dsHover?.r}:${this.dsHover?.o}|${this.dsKeyDrag?.shift}:${this.dsKeyDrag?.stretch?.f}|${JSON.stringify(this.dsBox)}`;
    if (sig === this.dsSig) return;
    this.dsSig = sig;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext("2d")!, X = (t: number) => this.tlX(t, w), a0 = this.view.a, b0 = this.view.b;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.font = "10px system-ui, sans-serif";
    g.textBaseline = "middle";
    g.fillStyle = "#22262b";
    for (let r = 1; r < this.dsVis.length; r++) g.fillRect(0, r * this.rowH, w, 1);
    // the diamonds grow with the rows (the dock pulled up)
    const dr = Math.min(9, 4.5 + (this.rowH - DS_ROW) * 0.25);
    // a key's shape tells its blend, as After Effects: linear a diamond, hold a square, easy ease an hourglass, bezier a circle
    const diamond = (x: number, y: number, r: number, ip: Interp = "linear") => {
      g.beginPath();
      if (ip === "bezier") g.arc(x, y, r * 0.85, 0, Math.PI * 2);
      else if (ip === "constant") g.rect(x - r * 0.75, y - r * 0.75, r * 1.5, r * 1.5);
      else if (ip === "ease") { const h = r * 0.8; g.moveTo(x - h, y - r); g.lineTo(x + h, y - r); g.lineTo(x, y); g.lineTo(x + h, y + r); g.lineTo(x - h, y + r); g.lineTo(x, y); }
      else { g.moveTo(x, y - r); g.lineTo(x + r * 0.9, y); g.lineTo(x, y + r); g.lineTo(x - r * 0.9, y); }
      g.closePath();
    };
    // keys in time order on a row: a diamond where there is room, a line where they crowd (zoom in to pick one)
    const marks = (ts: readonly { t: number; sel: boolean; ip: Interp }[], y: number, r: number, col: string) => {
      for (let i = 0; i < ts.length; i++) {
        const x = X(ts[i].t), room = Math.min(i ? x - X(ts[i - 1].t) : Infinity, i + 1 < ts.length ? X(ts[i + 1].t) - x : Infinity);
        const rr = Math.min(r, room / 2 - 0.5); // smaller where they crowd, a line once too small to tell
        if (rr < 2.5) { g.fillStyle = ts[i].sel ? "#fff" : col; g.fillRect(Math.round(x), y - r + 1, 1, 2 * r - 2); continue; }
        diamond(x, y, rr, ts[i].ip); g.fillStyle = col; g.fill();
        if (ts[i].sel) { g.strokeStyle = "#fff"; g.lineWidth = 1.5; g.stroke(); }
      }
    };
    // where a drag puts a picked key; a stretch can bring keys from anywhere on the row
    const st = this.dsKeyDrag?.stretch, sh = this.dsKeyDrag?.shift ?? 0, mv = (t: number) => (st ? st.pivot + (t - st.pivot) * st.f : t + sh), far = st ? Infinity : Math.abs(sh);
    const shown = (K: readonly { t: number; o?: number; ip: Interp }[], ok: (i: number) => boolean, sel: (o: number) => boolean) => {
      const out: { t: number; sel: boolean; ip: Interp }[] = [];
      for (let i = Math.max(0, keyFrom(K, a0 - 1 - far)); i < K.length && K[i].t <= b0 + 1 + far; i++) {
        if (!ok(i)) continue;
        const s = K[i].o !== undefined && sel(K[i].o!);
        out.push({ t: s ? mv(K[i].t) : K[i].t, sel: s, ip: K[i].ip });
      }
      return out.sort((p, q) => p.t - q.t);
    };
    if (this.dsBox) { const b = this.dsBox, x0 = X(Math.min(b.t0, b.t1)); selBox(g, x0, Math.min(b.y0, b.y1), X(Math.max(b.t0, b.t1)) - x0, Math.abs(b.y1 - b.y0)); }
    // the key rows' diamonds: picked ones white, shifted while dragged
    if (A) KEYROWS.forEach((R, i) => {
      const vi = this.dsVis.indexOf(KR + i), y = vi * this.rowH + this.rowH / 2;
      if (vi < 0) return;
      const picked = new Set(this.dsKeys.filter((p) => p.r === KR + i).map((p) => p.o));
      marks(shown(keys[i], () => true, (o) => picked.has(o)), y, dr, R.col);
      // the key under the cursor: a ring, so it is plain which one the tooltip tells
      const hk = this.dsHover?.r === KR + i ? keys[i].find((k) => k.o === this.dsHover!.o) : undefined;
      if (hk && !this.dsKeyDrag) { diamond(X(hk.t), y, dr + 2.5, hk.ip); g.strokeStyle = "rgba(255,255,255,.6)"; g.lineWidth = 1; g.stroke(); }
    });
    const block = (row: number, a: number, b: number, col: string, ghost: boolean, label?: string, picked = false) => {
      const vi = this.dsVis.indexOf(lineOf(row));
      if (b < a0 || a > b0 || vi < 0) return;
      const x0 = X(a), x1 = Math.max(x0 + 3, X(b)), y = vi * this.rowH + 2;
      g.globalAlpha = ghost ? 0.35 : 1;
      g.fillStyle = col; g.beginPath(); g.roundRect(x0, y, x1 - x0, this.rowH - 4, 2); g.fill();
      if (label && x1 - x0 > 30) { const pad = picked ? 7 : 3; g.fillStyle = "#0d0f11"; g.fillText(label, Math.max(x0, 0) + pad, y + (this.rowH - 4) / 2, Math.min(x1, w) - Math.max(x0, 0) - 2 * pad); }
      if (picked) {
        g.strokeStyle = "#fff"; g.lineWidth = 1; g.beginPath(); g.roundRect(x0 + 0.5, y + 0.5, x1 - x0 - 1, this.rowH - 5, 2); g.stroke();
        // its ends as grips, where it is wide enough for dopeHit to give them
        if (x1 - x0 >= 12) { g.fillStyle = "#fff"; g.fillRect(x0 + 2, y + 2, 2, this.rowH - 8); g.fillRect(x1 - 4, y + 2, 2, this.rowH - 8); }
      }
      g.globalAlpha = 1;
    };
    const side = A && d ? this.alongside(A, d) : []; // the other picked blocks an end drag resizes with it
    if (A) DOPE.forEach((R, i) => {
      const from = runFrom(rows[i], a0);
      for (let j = from; j < rows[i].length && rows[i][j].a <= b0; j++) {
        const r = rows[i][j], held = d?.row === i && Math.abs(d.run.a - r.a) < 1e-9 && Math.abs(d.run.b - r.b) < 1e-9;
        const label = R.c === "weaponId" ? String(this.net.scene.channelAt(A, "weapon", r.a + 1e-3) ?? "") : R.c === "torsoAction" || R.c === "clip" ? String(r.v) : R.label.toLowerCase();
        const picked = this.dsBlocks.some((p) => p.r === i && Math.abs(p.a - r.a) < 1e-6), kd = this.dsKeyDrag, slid = picked && kd && !kd.stretch ? kd.shift : 0;
        const along = picked && !held ? side.find((x) => x.row === i && Math.abs(x.run.a - r.a) < 1e-6) : undefined;
        block(i, r.a, r.b, R.col, (held && !d.copy) || !!slid || !!along, label, picked && !held && !slid && !along);
        if (held) block(i, d.da, d.db, R.col, false, label, picked);
        if (slid) block(i, r.a + slid, r.b + slid, R.col, false, label, true);
        if (along) block(i, along.da, along.db, R.col, false, label, true);
      }
    });
    const px = Math.round(X(this.time));
    g.fillStyle = "#f0a830"; g.fillRect(px, 0, 1, h);
  }

  private wireDope(): void {
    const cv = this.ds, sig = { signal: this.ac.signal };
    const at = (e: MouseEvent) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * cv.clientWidth, y: (e.clientY - r.top) / r.height * cv.clientHeight }; };
    const tAt = (x: number) => Math.max(0, Math.min(this.net.demo.dur, this.tlT(x, cv.clientWidth)));
    cv.addEventListener("mousedown", (e) => {
      const p = at(e), hit = this.dopeHit(p.x, p.y, cv.clientWidth);
      if (e.button === 2) { this.dopeMenu(e, hit, r3(tAt(p.x))); return; }
      if (e.button !== 0) return;
      this.dropCamPick(); // one selection: the dope sheet's picks or the Camera lane's
      if (hit.ko !== undefined) {
        // Shift adds or drops a key; a plain click on a picked one keeps the pick, to drag them all
        const me = { r: hit.row, o: hit.ko }, has = this.dsKeys.some((k) => k.r === me.r && k.o === me.o);
        if (e.shiftKey && has) { this.dsKeys = this.dsKeys.filter((k) => k.r !== me.r || k.o !== me.o); this.drawDope(); return; }
        if (e.shiftKey) this.dsKeys = [...this.dsKeys, me];
        else if (!has) { this.dsKeys = [me]; this.dsBlocks = []; }
        const A = this.selActor();
        this.dsKeyDrag = { from: tAt(p.x), shift: 0, skip: this.dragKeys(A) };
        // Alt on the first or last picked key: the pick stretches about the other end (After Effects)
        const ts = A ? this.dsKeys.flatMap((q) => A.keys.find((k) => k.o === q.o)?.t ?? []) : [], kt = A?.keys.find((k) => k.o === hit.ko)?.t;
        if (e.altKey && !e.shiftKey && kt !== undefined && ts.length) {
          const lo = Math.min(...ts), hi = Math.max(...ts);
          if (hi - lo > 1e-3 && (Math.abs(kt - lo) < 1e-6 || Math.abs(kt - hi) < 1e-6)) this.dsKeyDrag.stretch = { pivot: Math.abs(kt - hi) < 1e-6 ? lo : hi, end: kt, f: 1 };
        }
        this.keyDrag = true;
        this.drawDope();
        return;
      }
      // empty space (or Ctrl anywhere): a box picks the keys and blocks in it, Shift adds; a click without a drag moves the playhead
      if ((!hit.run || e.ctrlKey || e.metaKey) && this.selActor()) {
        if (!e.shiftKey) { this.dsKeys = []; this.dsBlocks = []; }
        const t = tAt(p.x);
        this.dsBox = { t0: t, y0: p.y, t1: t, y1: p.y };
        this.drawDope();
        return;
      }
      if (!hit.run) { this.seek(this.magnetT(tAt(p.x), cv.clientWidth, e)); this.drawBar(); return; }
      if (hit.row >= 0) {
        // Shift adds or drops a block; a plain click on a picked one keeps the pick
        const me = { r: hit.row, a: hit.run.a, b: hit.run.b }, has = this.dsBlocks.some((k) => k.r === me.r && Math.abs(k.a - me.a) < 1e-6);
        if (e.shiftKey) { this.dsBlocks = has ? this.dsBlocks.filter((k) => k.r !== me.r || Math.abs(k.a - me.a) >= 1e-6) : [...this.dsBlocks, me]; this.drawDope(); return; }
        if (!has) { this.dsBlocks = [me]; this.dsKeys = []; }
        // a picked block's body among other picks: everything picked slides together, as keys do
        else if (hit.mode === "body" && !e.altKey && (this.dsKeys.length || this.dsBlocks.length > 1)) { this.dsKeyDrag = { from: tAt(p.x), shift: 0, skip: this.dragKeys(this.selActor()) }; this.keyDrag = true; this.drawDope(); return; }
      }
      const SA = this.selActor(), { a: ra, b: rb } = hit.run, mode = hit.mode;
      // an end drag resizes the other picked blocks with it
      const skip = new Set(SA ? (e.altKey ? [{ r: hit.row, a: ra, b: rb }] : this.liveBlocks(SA)).flatMap((b) => this.blockKeys(SA, b, mode)) : []);
      this.dsDrag = { row: hit.row, run: { a: ra, b: rb }, mode, from: tAt(p.x), da: ra, db: rb, copy: e.altKey && hit.row >= 0, skip };
      this.keyDrag = true; // no undo / seek of its own while it drags
    }, sig);
    window.addEventListener("mousemove", (e) => {
      if (this.dsBox) { const p = at(e); this.dsBox = { ...this.dsBox, t1: tAt(p.x), y1: Math.max(0, Math.min(cv.clientHeight, p.y)) }; this.drawDope(); return; }
      const kd = this.dsKeyDrag, A = this.selActor();
      if (kd && A && kd.stretch) {
        // the dragged end lands where the cursor (and magnet) puts it, never at or past the other end
        const s = kd.stretch, side = Math.sign(s.end - s.pivot), t = tAt(at(e).x);
        const to = this.magnetT(s.end + t - kd.from, cv.clientWidth, e, false, kd.skip);
        s.f = Math.max(0.001, (to - s.pivot) * side) / Math.abs(s.end - s.pivot);
        this.drawDope();
        snapTip(at(e));
        return;
      }
      if (kd && A) {
        // no key or block before 0; the magnet catches the lead one's landing
        const first = Math.min(...this.dsKeys.map((p) => A.keys.find((k) => k.o === p.o)?.t ?? 0), ...this.liveBlocks(A).map((p) => p.a)), t = tAt(at(e).x);
        kd.shift = r3(Math.max(-first, this.magnetT(first + t - kd.from, cv.clientWidth, e, false, kd.skip) - first));
        this.drawDope();
        snapTip(at(e));
        return;
      }
      const d = this.dsDrag;
      if (!d) { return; }
      const dt = r3(tAt(at(e).x) - d.from), { a, b } = d.run;
      if (d.mode === "body") { const s = Math.max(-a, dt); d.da = r3(a + s); d.db = r3(b + s); }
      else if (d.mode === "a") d.da = r3(Math.max(0, Math.min(b - 0.01, a + dt)));
      else d.db = r3(Math.min(this.net.demo.dur, Math.max(a + 0.01, b + dt)));
      // Alt is spent on the copy, so a copy still snaps
      const me = d.copy ? { altKey: false } : e, w = cv.clientWidth;
      if (A && d.row >= 0 && d.mode === "body") {
        // a moved block keeps its length, snapped by its end nearer a target
        const sa = this.magnetT(d.da, w, me, true, d.skip) - d.da, la = this.snapped, sb = this.magnetT(d.db, w, me, true, d.skip) - d.db, lb = this.snapped;
        const useA = !!la && (!lb || Math.abs(sa) <= Math.abs(sb)), s = useA ? sa : lb ? sb : 0;
        this.snapped = useA ? la : lb;
        // unrounded, so the end sits on the target itself
        if (s && d.da + s >= 0) { d.da += s; d.db += s; }
      } else if (A && d.row >= 0) {
        const t = this.magnetT(d.mode === "a" ? d.da : d.db, w, me, true, d.skip);
        if (d.mode === "a" && t <= b - 0.01) d.da = t;
        if (d.mode === "b" && t >= a + 0.01) d.db = t;
      }
      this.drawDope();
      snapTip(at(e));
    }, sig);
    window.addEventListener("mouseup", () => {
      tip.style.display = "none";
      const box = this.dsBox, BA = this.selActor();
      if (box) {
        this.dsBox = null;
        // no drag: a click on empty space moves the playhead
        if (Math.abs(this.tlX(box.t1, cv.clientWidth) - this.tlX(box.t0, cv.clientWidth)) < 3 && Math.abs(box.y1 - box.y0) < 3) { this.seek(box.t0); this.drawBar(); this.drawDope(); return; }
        if (BA) {
          const a = Math.min(box.t0, box.t1) - 1e-6, b = Math.max(box.t0, box.t1) + 1e-6, keys = this.dopeKeys(BA), add: { r: number; o: number }[] = [];
          const r0 = Math.floor(Math.min(box.y0, box.y1) / this.rowH), r1 = Math.floor(Math.max(box.y0, box.y1) / this.rowH);
          for (const r of this.dsVis.slice(Math.max(0, r0), r1 + 1).flatMap((v) => (v >= 0 && v < KR ? membersOf(v) : [v]))) {
            const list = r >= KR ? keys[r - KR] : [];
            for (const k of list) if (k.t >= a && k.t <= b && !this.dsKeys.some((p) => p.r === r && p.o === k.o)) add.push({ r, o: k.o });
            if (r >= 0 && r < KR) for (const x of this.dopeRuns(BA)[r] ?? []) if (x.a <= b && x.b >= a && !this.dsBlocks.some((p) => p.r === r && Math.abs(p.a - x.a) < 1e-6)) this.dsBlocks.push({ r, a: x.a, b: x.b });
          }
          this.dsKeys = [...this.dsKeys, ...add];
        }
        this.drawDope();
        return;
      }
      const kd = this.dsKeyDrag;
      if (kd) {
        this.dsKeyDrag = null;
        this.snapped = null;
        this.keyDrag = false;
        const s = kd.stretch;
        if (s && Math.abs(s.f - 1) > 1e-6) this.moveDsKeys((t) => s.pivot + (t - s.pivot) * s.f, "Stretch keys");
        else if (!s && Math.abs(kd.shift) > 1e-4) this.moveDsKeys(kd.shift); else this.drawDope();
        return;
      }
      const d = this.dsDrag;
      if (!d) return;
      this.dsDrag = null;
      this.snapped = null;
      this.keyDrag = false;
      this.dsSig = "";
      this.commitBlock(d);
      this.drawDope();
    }, sig);
    cv.addEventListener("dblclick", (e) => {
      const p = at(e), hit = this.dopeHit(p.x, p.y, cv.clientWidth);
      if (hit.row >= KR && hit.ko === undefined) this.keyRow(hit.row - KR, r3(tAt(p.x)));
      else if (hit.row >= 0 && hit.row < KR && !hit.run) this.addBlock(hit.row, r3(tAt(p.x)), e);
    }, sig);
    cv.addEventListener("contextmenu", (e) => e.preventDefault(), sig);
    // zoom and pan as the timeline above it
    this.timeNav(cv);
    const tip = cv.parentElement!.querySelector<HTMLElement>(".dstip")!;
    const hideTip = () => { tip.style.display = "none"; if (this.dsHover) { this.dsHover = null; this.drawDope(); } };
    // what a drag caught, above the cursor's row (a marker's name is the user's own text, kept as typed)
    const snapTip = (p: { x: number; y: number }) => {
      const s = this.snapped;
      if (!s) { tip.style.display = "none"; return; }
      const text = `snapped to ${this.markers.some((m) => m.name === s) ? s : s.toLowerCase()}`;
      if (tip.dataset.v !== text) { tip.dataset.v = text; tip.textContent = text; }
      tip.style.display = "block";
      tip.style.transform = `translate(${Math.round(Math.max(0, Math.min(cv.clientWidth - tip.offsetWidth, p.x - tip.offsetWidth / 2)))}px, ${Math.floor(Math.max(0, p.y) / this.rowH) * this.rowH - tip.offsetHeight - 4}px)`;
    };
    cv.addEventListener("mouseleave", hideTip, sig);
    cv.addEventListener("mousedown", hideTip, sig);
    cv.addEventListener("mousemove", (e) => {
      if (this.dsDrag || this.dsKeyDrag || this.dsBox) return;
      const p = at(e), hit = this.dopeHit(p.x, p.y, cv.clientWidth), R = DOPE[hit.row];
      cv.style.cursor = hit.run && hit.mode !== "body" ? "ew-resize" : hit.run || hit.ko !== undefined ? "grab" : "pointer";
      const hov = hit.ko !== undefined ? { r: hit.row, o: hit.ko } : null;
      if (hov?.r !== this.dsHover?.r || hov?.o !== this.dsHover?.o) { this.dsHover = hov; this.drawDope(); }
      // what is under the cursor, as a tooltip that follows it (a title would wait and never change)
      const html = this.dopeTip(hit, cv.clientWidth);
      if (html) {
        if (tip.dataset.v !== html) { tip.dataset.v = html; tip.innerHTML = html; }
        tip.style.display = "block";
        const y = Math.max(0, this.dsVis.indexOf(lineOf(hit.row))) * this.rowH;
        tip.style.transform = `translate(${Math.round(Math.max(0, Math.min(cv.clientWidth - tip.offsetWidth, p.x - tip.offsetWidth / 2)))}px, ${y - tip.offsetHeight - 4}px)`;
        cv.title = "";
        return;
      }
      tip.style.display = "none";
      cv.title = (hit.row >= KR ? KEYROWS[hit.row - KR].tip : hit.row === -2 ? "Drag to pick keys and blocks, click to move the playhead, right-click to add an action here"
        : !R ? "" : hit.run ? `${R.label} ${fmt(hit.run.a)}–${fmt(hit.run.b)} · click / Shift + click picks, drag to move, its ends to retime, Alt + drag to copy, Delete removes the picked, right-click for ${R.c === "alive" ? "its animation or " : ""}delete`
        : R.make ? `Drag to pick keys and blocks, double-click to add ${R.noun} here; right-click for more` : "Drag to pick keys and blocks").toLowerCase();
    }, sig);
  }

  /** the tooltip for a diamond or block under the cursor: what it holds and when ("" for empty space) */
  private dopeTip(hit: ReturnType<Theater["dopeHit"]>, w: number): string {
    const A = this.selActor();
    if (!A) return "";
    const n2 = (v: number) => v.toFixed(2), deg = (r: number) => `${((r * 180) / Math.PI).toFixed(1)}°`;
    if (hit.ko !== undefined && hit.row >= KR) {
      const R = KEYROWS[hit.row - KR], k = A.keys.find((x) => x.o === hit.ko);
      if (!k) return "";
      const lines = [`<b>${R.noun}</b> <i>at ${fmt(k.t)}</i>`];
      if (R.chans.includes("x")) {
        lines.push(`${AXES.flatMap((c) => (k.v[c] !== undefined ? [`${c.toUpperCase()} ${n2(k.v[c]!)}`] : [])).join(" · ")} m`);
        if (k.v.vel) lines.push(`Speed ${Math.hypot(k.v.vel[0], k.v.vel[2]).toFixed(1)} m/s`);
      } else if (R.chans.includes("hp")) lines.push(`Health ${k.v.hp}`);
      else lines.push([k.v.yaw !== undefined ? `Yaw ${deg(k.v.yaw)}` : "", k.v.pitch !== undefined ? `Pitch ${deg(k.v.pitch)}` : ""].filter(Boolean).join(" · "));
      lines.push(`<i>Blend</i> ${IP_LABEL[ipOf(k, R.chans.find((c) => k.v[c] !== undefined) ?? R.chans[0])]}`);
      // the keys a click could have meant: too close to tell apart at this zoom
      const L = this.dopeKeys(A)[hit.row - KR], a = this.tlT(this.tlX(k.t, w) - 5, w), b = this.tlT(this.tlX(k.t, w) + 5, w);
      let n = 0;
      for (let i = keyFrom(L, a); i < L.length && L[i].t <= b; i++) n++;
      if (n > 1) lines.push(`<i>${n - 1} more within 5 px: zoom in to pick one</i>`);
      return lines.join("<br>").toLowerCase();
    }
    if (hit.run && hit.row >= 0) {
      const R = DOPE[hit.row], r = hit.run;
      // lowercase, but a weapon keeps its name's casing
      const row = R.label.toLowerCase(), what = R.c === "weaponId" ? String(this.net.scene.channelAt(A, "weapon", r.a + 1e-3) ?? "weapon") : R.c === "torsoAction" ? String(r.v) : row;
      const end = r.b >= this.net.demo.dur - 1e-6 ? "the end" : fmt(r.b);
      return `<b>${esc(what)}</b> <i>${row === what ? "" : `${row} · `}${fmt(r.a)} – ${end} (${(Math.min(r.b, this.net.demo.dur) - r.a).toFixed(2)} s)</i>`;
    }
    return "";
  }

  /** a block dropped: moved, resized or copied */
  private commitBlock(d: NonNullable<Theater["dsDrag"]>): void {
    const A = this.selActor();
    if (!A || (Math.abs(d.da - d.run.a) < 1e-4 && Math.abs(d.db - d.run.b) < 1e-4)) return;
    const id = A.id;
    const all = [d, ...this.alongside(A, d)], dt = d.mode === "b" ? d.db - d.run.b : d.da - d.run.a, clips: DeathMove[] = [];
    this.sceneEdit(all.length > 1 ? "Resize blocks" : "Move block", [id], () => {
      // the one growing toward the others first, so none lands on one still to change
      for (const x of [...all].sort((p, q) => (q.run.a - p.run.a) * Math.sign(dt))) clips.push(...this.placeBlock(A, x));
      if (!d.copy) this.dsBlocks = this.dsBlocks.map((p) => { const x = all.find((y) => y.row === p.r && Math.abs(y.run.a - p.a) < 1e-6); return x ? { r: p.r, a: x.da, b: x.db } : p; });
    });
    // after the keys moved, so it finds the death where it now starts (a resize of its start moves it too)
    this.moveClips(id, clips);
  }

  /** the other picked blocks under an end drag of a picked one: each end moves as far, never past its other end or the demo's */
  private alongside(A: SceneActor, d: NonNullable<Theater["dsDrag"]>): NonNullable<Theater["dsDrag"]>[] {
    if (d.mode === "body" || d.copy) return [];
    const dt = d.mode === "a" ? d.da - d.run.a : d.db - d.run.b;
    return this.liveBlocks(A).flatMap((p) => (p.r === d.row && Math.abs(p.a - d.run.a) < 1e-6 ? [] : [{
      ...d, row: p.r, run: { a: p.a, b: p.b },
      da: d.mode === "a" ? r3(Math.max(0, Math.min(p.b - 0.01, p.a + dt))) : p.a,
      db: d.mode === "b" ? r3(Math.min(this.net.demo.dur, Math.max(p.a + 0.01, p.b + dt))) : p.b,
    }]));
  }

  /** a block dropped where d puts it, inside a scene edit; returns the death clips to set back once the scene is rebuilt */
  private placeBlock(A: SceneActor, d: NonNullable<Theater["dsDrag"]>): DeathMove[] {
    const id = A.id, sc = this.net.scene;
    const R = DOPE[d.row], vals = this.groupAt(A, R, d.run.a + 1e-3), rest = this.restOf(A, R, d.run.a, vals, d.run.b), dt = d.da - d.run.a, body = d.mode === "body";
    // the last block runs to the end: moved by its body or start it still does
    const open = d.run.b >= this.net.demo.dur - 1e-6, to = open ? Infinity : d.run.b, nTo = open && d.mode !== "b" ? Infinity : d.db;
    const clips = R.c === "alive" && d.mode !== "b" && !d.copy ? this.deathClips(id, d.run.a - 1e-3, d.run.a + 0.2).map((c) => ({ ...c, at: c.t + dt })) : [];
    if (d.copy) sc.fill(id, d.da, d.db, vals);
    else sc.moveRun(id, vals, rest, d.run.a, to, d.da, nTo);
    if (R.c === "firing" && !d.copy) this.clearFire(id, d.run.a, to);
    // a death's start dragged takes its kill along too: apart, the kill would kill and the alive states stand the body back up
    if (d.copy || (!body && !(R.c === "alive" && d.mode === "a"))) return clips;
    // what the block did moves with it: a burst's hits and kill, a death's kill-feed line (the body lies where it falls: Scene.stateAt)
    const own = (r: DemoRecord) => R.c === "firing" ? (r.k === "hit" && r.e.attackerId === id) || (r.k === "kill" && r.e.killerId === id) || (r.k === "throw" && r.e.actorId === id && r.e.state === "throw") : R.c === "alive" && r.k === "kill" && r.e.victimId === id;
    // a death's kill: the one demoNet pairs with it (up to 1 s before), set back just ahead of it (a kill left apart only shows in the feed)
    const lo = R.c === "alive" ? d.run.a - 1 : d.run.a, hi = R.c === "alive" ? d.run.a + 0.25 : d.run.b + 0.15;
    const kt = (t: number) => (R.c === "alive" ? d.da - Math.min(Math.max(d.run.a - t, 0), 0.05) : t + dt);
    const moved = new Set(sc.events.flatMap((e) => (own(e.r) && e.r.t >= lo && e.r.t <= hi ? [e.r] : [])));
    for (const r of [...moved]) { const b = r.k === "throw" ? this.boomOf(r) : undefined; if (b) moved.add(b); }
    sc.events = sc.events.map((e) => (moved.has(e.r) ? { r: { ...e.r, t: r3(Math.max(0, kt(e.r.t))) }, o: e.o } : e)).sort((p, q) => p.r.t - q.r.t || p.o - q.o);
    sc.touchEvents();
    return clips;
  }

  /** `id`'s deaths starting in [from, to] and the clip each plays; the recorded pick is by the death's time, so a moved one carries it pinned */
  private deathClips(id: string, from: number, to: number): { t: number; clip: string | number }[] {
    return this.net.deathsOf(id).flatMap((d) => (d.t >= from - 1e-4 && d.t <= to + 1e-4 ? [{ t: d.t, clip: d.pick }] : []));
  }

  /** death clips onto the deaths that moved, once the scene is rebuilt with them: each to the first death at or after its new time */
  private moveClips(id: string, clips: readonly DeathMove[]): void {
    if (!clips.length) return;
    for (const c of clips) this.net.setDeathClip(`${id}@${c.t}`, null);
    const now = this.net.deathsOf(id);
    for (const c of clips) {
      const d = now.find((x) => x.t >= c.at - 0.05);
      if (d) this.net.setDeathClip(d.key, c.clip);
    }
    this.seek(this.time); // a death on screen replays with its clip
  }

  /** right-click on the dope sheet: a block's menu (a death's animation, delete), or what can be added there */
  private dopeMenu(e: MouseEvent, hit: ReturnType<Theater["dopeHit"]>, t: number): void {
    const A = this.selActor(), R = DOPE[hit.row];
    if (!A) return;
    if (hit.ko !== undefined) { this.keyMenu(e, hit.row, hit.ko); return; }
    // the weapon list loads with the Scene tab: opened from the dope sheet first, the menu waits for it
    if (!A.kind && (!this.weaponDb || !this.weaponList.length)) { void weaponChoices().then((w) => { this.weaponDb = w.db; this.weaponList = w.list; this.weaponNames = w.names; this.dopeMenu(e, hit, t); }).catch(() => this.toast("The weapon list did not load")); return; }
    if (!R || !hit.run) {
      // a right-click block only of the kind the weapon in hand has
      const rk = this.rightKind(A, t);
      // a prop's clips, each a block of its own length
      const clips = A.kind === "prop" ? this.objs.clipsOf(A.id).map((c) => ({ label: `Clip: ${c}`, run: () => this.sceneEdit("Clip", [A.id], () => this.net.scene.fill(A.id, t, r3(t + Math.max(0.05, this.objs.clipLength(A.id, c) ?? 2)), { clip: c })) })) : [];
      this.menu(e, [`Add at ${fmt(t)}`, { label: "Pose key (position, rotation)", run: () => { this.seek(t); this.insertKey(); } }, ...KEYROWS.flatMap((r, i) => (fits(r, A) ? [{ label: r.noun, run: () => this.keyRow(i, t) }] : [])), "-",
        ...DOPE.flatMap((r, i) => (r.make && fits(r, A) && (!r.right || r.right === rk) ? [{ label: i === 0 ? "Shot" : r.noun.replace(/^an? /, "").replace(/^./, (c) => c.toUpperCase()), run: () => this.addBlock(i, t, e) }] : [])), ...clips]);
      return;
    }
    const run = hit.run, items: MenuItem[] = [], to = run.b >= this.net.demo.dur - 1e-6 ? Infinity : run.b;
    // the block right-clicked is the one picked (a pick it is part of stays)
    if (!this.dsBlocks.some((p) => p.r === hit.row && Math.abs(p.a - run.a) < 1e-6)) { this.dsKeys = []; this.dsBlocks = [{ r: hit.row, a: run.a, b: run.b }]; this.drawDope(); }
    const set = (label: string, vals: KeyVals) => this.sceneEdit(label, [A.id], () => this.net.scene.fill(A.id, run.a, to, vals));
    if (R.c === "weaponId") {
      type W = Theater["weaponList"][number];
      const cur = this.net.scene.channelAt(A, "weaponId", run.a + 1e-3);
      // from `from` to the block's end: the whole block, or its rest from a split (a swap there)
      const gun = (from: number) => (w: W) => {
        this.sceneEdit(from > run.a ? "Swap weapon" : "Weapon", [A.id], () => this.net.scene.fill(A.id, from, to, { weaponId: w.itemId, weaponSlot: w.slot, weapon: this.weaponNames.get(w.itemId) ?? w.label }));
        this.preloadArms([w.itemId]);
      };
      // a recorded skin the list folds into its twin is found by name
      const held = [...new Set(this.net.weaponsOf(A.id).flatMap((h) => this.weaponList.find((w) => String(w.itemId) === h.key) ?? this.weaponList.find((w) => w.label === (this.weaponNames.get(+h.key) ?? h.name)) ?? []))];
      const guns = (pick: (w: W) => void): MenuItem[] => [...held.map((w) => ({ label: w.label, on: w.itemId === cur, run: () => pick(w) })),
        { label: "Other weapon…", run: () => this.weaponPicker(e, cur, held, pick) }];
      // a swap splits the block with another gun (the same one would be no block): the player's next, to change on the new block
      const at = this.magnetT(t, this.ds.clientWidth, e, false), next = held.find((w) => w.itemId !== cur) ?? this.weaponList.find((w) => w.itemId !== cur);
      this.snapped = null;
      const split = next && at > run.a + 0.05 && at < Math.min(run.b, this.net.demo.dur) - 0.05;
      this.menu(e, ["Weapon", ...guns(gun(run.a)), "-",
        ...(split ? [{ label: `Add swap at ${fmt(at)}`, run: () => gun(at)(next) }] : []),
        ...(run.a > 1e-3 ? [{ label: "Remove swap", run: () => this.removeSwap(run) }] : [])]);
      return;
    }
    if (R.c === "torsoAction") items.push("Action", ...ACTIONS.map(([v, label]) => ({ label, on: run.v === v, run: () => set("Action", { torsoAction: v }) })), "-");
    if (R.c === "clip") items.push("Clip", ...this.objs.clipsOf(A.id).map((c) => ({ label: c, on: run.v === c, run: () => set("Clip", { clip: c }) })), "-");
    // an Action block is whichever action it holds (zoom, plant, ...), not the row's noun
    const del = { label: `Delete ${R.c === "torsoAction" && typeof run.v === "string" ? ACTIONS.find(([v]) => v === run.v)?.[1].toLowerCase() ?? run.v : R.noun.replace(/^an? /, "")}`, run: () => this.deleteBlock(hit.row, run) };
    const death = R.c === "alive" ? this.net.deathAt(A.id, run.a + 1e-3) : null;
    // the clips are the character's; one not in the shot now lends its body from any other
    const own = this.host.game.remotes.get(A.id), cv = (own ?? this.host.game.remotes.values().next().value)?.charVisual;
    if (death && cv?.anim && cv.model) { this.deathMenu(e, A.id, death, cv.model, cv.anim, own?.charVisual === cv, del); return; }
    this.menu(e, [...items, del]);
  }

  /**
   * [RECRIADO] a death's animation: a tile per clip the body has, its fall ghosted (DeathPreview), the one under the pointer
   * playing large; Point Blank's own by stance and the side the shot came from, a mod's "<group>:death:<name>" under its group.
   * `mine`: the body is this player's own, so the clip it plays now is the hit's pick.
   */
  private deathMenu(e: At, id: string, death: { key: string; clip: string | number | null }, model: THREE.Object3D, anim: NonNullable<CharVisual["anim"]>, mine: boolean, del: { label: string; run: () => void }): void {
    const names = anim.deathClips(), cur = typeof death.clip === "string" ? death.clip : null;
    const set = (clip: string | null) => this.sceneEdit("Death animation", [id], () => this.net.setDeathClip(death.key, clip));
    const items: MenuItem[] = [{ label: "By the hit's direction", on: !cur, run: () => set(null) }, del];
    const label = (c: string): [string, string] => {
      const p = deathParts(c), g = c.indexOf(":death:");
      return p ? [`${p.kind}${p.take ? ` ${p.take}` : ""}`, `${p.sit ? "Crouching" : "Standing"}, shot from the ${p.dir.toLowerCase()}`] : g > 0 ? [c.slice(g + 7), c.slice(0, g)] : [c.replace(/_/g, " "), "Other"];
    };
    const tile = (c: string): string => {
      items.push({ label: c, on: c === cur, run: () => set(c) });
      return `<button data-cm="${items.length - 1}" data-clip="${esc(c)}" class="dt${c === cur ? " on" : ""}" title="${esc(c)}"><canvas></canvas><span>${esc(label(c)[0])}</span></button>`;
    };
    const pb = names.filter((c) => deathParts(c)), rest = names.filter((c) => !deathParts(c));
    const pane = (sit: boolean) => `<div class="dpane" data-st="${+sit}"${sit === (deathParts(cur ?? "")?.sit ?? false) ? "" : " hidden"}>${["Front", "Back", "Left", "Right"].map((d) => {
      const cs = pb.filter((c) => deathParts(c)!.sit === sit && deathParts(c)!.dir === d);
      return cs.length ? `<div class="drow"><b>${d}</b><div>${cs.map(tile).join("")}</div></div>` : "";
    }).join("")}</div>`;
    const groups = new Map<string, string[]>();
    for (const c of rest) groups.set(label(c)[1], [...(groups.get(label(c)[1]) ?? []), c]);
    const sit = deathParts(cur ?? "")?.sit ?? false;
    const html = `<div class="dpick"><div class="dhead"><div class="dlive"></div><div class="dinfo"><b></b><span></span>
      <button data-cm="0" class="dauto${cur ? "" : " on"}">By the hit's direction</button></div></div>
      ${pb.length ? `<div class="dtabs">${["Standing", "Crouching"].map((t, i) => `<button data-st="${i}" class="${+sit === i ? "on" : ""}">${t}</button>`).join("")}</div>${pane(false)}${pane(true)}` : ""}
      ${[...groups].map(([g, cs]) => `<h6>${esc(g)}</h6><div class="drow"><div>${cs.map(tile).join("")}</div></div>`).join("")}
      <hr><button data-cm="1" class="ddel">${esc(del.label)}</button></div>`;
    this.menu(e, items, html);
    const el = this.root.querySelector<HTMLElement>(".cmenu .dpick")!;
    let pv: DeathPreview | null = null;
    try { pv = deathPreview(model, new Map(names.flatMap((n) => { const c = anim.clip(n); return c ? [[n, c] as const] : []; })), 216); }
    catch (err) { console.warn("[theater] death picker previews unavailable, names only", err); }
    if (pv) {
      const p = pv;
      el.querySelector(".dlive")!.append(p.canvas);
      this.menuOff = () => p.stop();
      const k = Math.min(window.devicePixelRatio || 1, 2);
      for (const b of el.querySelectorAll<HTMLElement>(".dt")) {
        const c = b.querySelector("canvas")!;
        c.width = Math.round(84 * k); c.height = Math.round((84 / DEATH_ASPECT) * k);
        p.thumb(b.dataset.clip!, c);
      }
    }
    // the hit's pick: the clip this body plays now, when it is this player's and the playhead is in this death
    const picked = !cur && mine && this.net.deathAt(id, this.time)?.key === death.key ? anim.deathClip : null;
    // c: the clip under the pointer, "" the hit's-direction button, null nothing (the death's own)
    const info = (c: string | null) => {
      const auto = c === "" || (c === null && !cur), shown = auto ? picked : c ?? cur;
      const [name, line] = auto ? ["By the hit's direction", picked ? `Now: ${label(picked)[0].toLowerCase()}, ${label(picked)[1].toLowerCase()}` : "Falls away from where the shot hit, as in the game"] : label(shown!);
      el.querySelector(".dinfo b")!.textContent = name;
      el.querySelector(".dinfo span")!.textContent = line;
      pv?.show(shown);
    };
    info(null);
    el.addEventListener("pointerover", (ev) => { const b = (ev.target as HTMLElement).closest<HTMLElement>(".dt, .dauto"); if (b) info(b.dataset.clip ?? ""); });
    el.addEventListener("pointerleave", () => info(null));
    el.querySelector(".dtabs")?.addEventListener("click", (ev) => {
      const st = (ev.target as HTMLElement).closest<HTMLElement>("[data-st]")?.dataset.st;
      if (st === undefined) return;
      for (const x of el.querySelectorAll<HTMLElement>(".dtabs button")) x.classList.toggle("on", x.dataset.st === st);
      for (const x of el.querySelectorAll<HTMLElement>(".dpane")) x.hidden = x.dataset.st !== st;
    });
  }

  /** right-click on a key row's diamond: its row's blend or delete; on a picked one, for all picked */
  private keyMenu(e: MouseEvent, row: number, o: number): void {
    const A = this.selActor();
    if (!A) return;
    if (!this.dsKeys.some((k) => k.r === row && k.o === o)) { this.dsKeys = [{ r: row, o }]; this.drawDope(); }
    const idx = [...new Set(this.dsKeys.map((p) => A.keys.findIndex((k) => k.o === p.o)).filter((i) => i >= 0))], k0 = A.keys[idx[0]];
    const n = this.dsKeys.length, cur = k0 ? ipOf(k0, KEYROWS[row - KR].chans.find((c) => k0.v[c] !== undefined) ?? KEYROWS[row - KR].chans[0]) : "bezier";
    this.menu(e, [n > 1 ? `${n} keys` : `Key at ${fmt(k0?.t ?? 0)}`,
      ...IPS.map((ip) => ({ label: IP_LABEL[ip], on: ip === cur, run: () => this.setBlend(ip) })), "-",
      { label: n > 1 ? "Delete keys" : "Delete key", run: () => this.deleteDsKeys() }]);
  }

  /** the picked diamonds moved by dt, each taking only its row's channels along; a plain shift takes the picked blocks too */
  private moveDsKeys(dt: number | ((t: number) => number), what = "Move keys"): void {
    const A = this.selActor();
    if (!A) return;
    const s = typeof dt === "number" ? dt : 0, blocks = s ? this.liveBlocks(A) : [], clips: DeathMove[] = [];
    this.sceneEdit(blocks.length && what === "Move keys" ? "Move" : what, [A.id], () => {
      const sc = this.net.scene;
      // the leading block first, so none lands on one still to move
      for (const p of [...blocks].sort((x, y) => (y.a - x.a) * Math.sign(s))) clips.push(...this.placeBlock(A, { row: p.r, run: p, mode: "body", from: 0, da: r3(p.a + s), db: r3(p.b + s), copy: false }));
      this.dsBlocks = blocks.map((p) => ({ r: p.r, a: r3(p.a + s), b: r3(p.b + s) }));
      this.dsKeys = KEYROWS.flatMap((R, i) => {
        const os = this.dsKeys.filter((p) => p.r === KR + i).map((p) => p.o);
        return os.length ? sc.moveChans(A.id, os, R.chans, dt).map((o) => ({ r: KR + i, o })) : [];
      });
    });
    this.moveClips(A.id, clips);
  }

  /** the picked diamonds' channels taken out of their keys (Delete / Backspace) */
  private deleteDsKeys(): void {
    const A = this.selActor(), picks = this.dsKeys, blocks = A ? this.liveBlocks(A) : [];
    if (!A || !(picks.length || blocks.length)) return;
    // the picks go inside the edit: its undo step keeps them, so undo brings the keys back picked
    this.sceneEdit(blocks.length ? "Delete" : picks.length > 1 ? "Delete keys" : "Delete key", [A.id], () => {
      this.dsKeys = []; this.dsBlocks = [];
      // the later ones first: a block taken out reaches back to the one before it
      for (const k of [...blocks].sort((p, q) => q.a - p.a)) this.dropBlock(A, k.r, k);
      for (const p of picks) { const k = A.keys.find((x) => x.o === p.o); if (k) this.net.scene.unsetKey(A.id, k.t, KEYROWS[p.r - KR].chans); }
    });
  }

  /** a key on key row i at t, from where the player is there */
  private keyRow(i: number, t: number): void {
    const A = this.selActor(), R = KEYROWS[i];
    if (!A || !R) return;
    const st = this.net.scene.stateAt(A, t);
    this.sceneEdit("Key", [A.id], () => this.net.scene.setKey(A.id, t, Object.fromEntries(R.key.flatMap((c) => { const v = chanOf(st, c); return v === undefined ? [] : [[c, structuredClone(v)]]; })) as KeyVals));
  }

  /** a menu of `items` at the pointer; `body`, given, is its markup instead (its [data-cm] buttons run items by index) */
  private menu(e: At, items: MenuItem[], body?: string): void {
    const el = this.root.querySelector<HTMLElement>(".cmenu")!, z = this.uiZoom;
    this.menuOff?.();
    this.menuOff = null;
    this.menuItems = items;
    el.style.minWidth = "";
    el.innerHTML = body ?? items.map((it, i) => (typeof it !== "string" ? `<button data-cm="${i}" class="${it.on ? "on" : ""}">${esc(it.label)}</button>` : it === "-" ? "<hr>" : `<h6>${esc(it)}</h6>`)).join("");
    el.hidden = false;
    // its left / top are zoomed with it; kept inside the window
    el.style.left = `${Math.max(0, Math.min(e.clientX, window.innerWidth - el.offsetWidth * z)) / z}px`;
    el.style.top = `${Math.max(0, Math.min(e.clientY, window.innerHeight - el.offsetHeight * z)) / z}px`;
  }
  private closeMenu(): void { this.root.querySelector<HTMLElement>(".cmenu")!.hidden = true; this.menuItems = []; this.menuSel = null; this.menuOff?.(); this.menuOff = null; }
  /** what the open menu holds that needs letting go (the death picker's renderer) */
  private menuOff: (() => void) | null = null;
  /** the select whose options the menu shows */
  private menuSel: HTMLSelectElement | null = null;

  /** a select's options as the theater menu under it; a pick sets it and fires its change, as the browser's popup would */
  private selectMenu(sel: HTMLSelectElement): void {
    const r = sel.getBoundingClientRect(), z = this.uiZoom;
    // a redraw while the menu is open (the slate, the side panel) swaps the select: the pick goes to the one there now
    const like = `select${sel.getAttributeNames().filter((n) => n === "name" || n === "class" || n.startsWith("data-")).map((n) => `[${n}="${window.CSS.escape(sel.getAttribute(n)!)}"]`).join("")}`;
    this.menu({ clientX: r.left, clientY: r.bottom + 2 }, [...sel.options].filter((o) => !o.disabled).map((o) => ({ label: o.text, on: o.selected, run: () => {
      const live = sel.isConnected ? sel : this.root.querySelector<HTMLSelectElement>(like);
      if (!live || live.value === o.value) return;
      live.value = o.value;
      live.dispatchEvent(new Event("input", { bubbles: true }));
      live.dispatchEvent(new Event("change", { bubbles: true }));
    } })));
    this.menuSel = sel;
    const el = this.root.querySelector<HTMLElement>(".cmenu")!;
    el.style.minWidth = `${r.width / z}px`;
    el.querySelector<HTMLElement>("button.on")?.scrollIntoView({ block: "nearest" });
  }

  private deleteBlock(row: number, run: { a: number; b: number }): void {
    const A = this.selActor();
    if (A && DOPE[row]) this.sceneEdit("Delete block", [A.id], () => this.dropBlock(A, row, run));
  }

  /** a block taken out: what was before it holds on over it (a weapon block: its swap undone) */
  private dropBlock(A: SceneActor, row: number, run: { a: number; b: number }): void {
    const R = DOPE[row], to = run.b >= this.net.demo.dur - 1e-6 ? Infinity : run.b;
    if (R.c === "weaponId") { if (run.a > 1e-3) this.net.scene.fill(A.id, run.a, to, this.groupAt(A, R, run.a - 1e-3)); return; }
    if (R.c === "firing") {
      const sc = this.net.scene, gone = new Set<DemoRecord>(sc.events.flatMap((e) => (e.r.k === "throw" && e.r.e.actorId === A.id && e.r.e.state === "throw" && e.r.t >= run.a - 0.05 && e.r.t <= run.b + 0.15 ? [e.r] : [])));
      for (const r of [...gone]) { const b = this.boomOf(r); if (b) gone.add(b); }
      if (gone.size) { sc.events = sc.events.filter((e) => !gone.has(e.r)); sc.touchEvents(); }
    }
    const vals = this.groupAt(A, R, run.a + 1e-3);
    this.net.scene.moveRun(A.id, vals, this.restOf(A, R, run.a, vals), run.a, to, run.a, run.a);
    if (R.c === "firing") this.clearFire(A.id, run.a, to);
  }

  /** back to the torsoAction before it, so a zoom or reload the shot sat in stays */
  private clearFire(id: string, a: number, b: number): void {
    this.net.scene.unsetRange(id, a, b - 1e-3, ["torsoAction"], (v) => v === "fire");
  }

  /** what the held weapon's right click does at t */
  private rightKind(A: SceneActor, t: number): RightClick | undefined {
    return this.rightOf(this.net.scene.channelAt(A, "weaponId", t) as number | undefined)?.kind;
  }

  /** else a zoom: every other gun zooms or scopes (WeaponSystem.pressZoom) */
  private rightOf(wid: number | undefined): { kind: RightClick; name?: string } | undefined {
    const d = wid ? this.weaponDb?.def(wid) : undefined;
    if (!d) return undefined;
    const x: string | undefined = d.params.ext?.type ?? d.pb?.extType;
    if (d.family === "KNIFE" || x === "DirectMelee") return { kind: "heavy", name: "Heavy attack" };
    const ext = ({ Silencer: "Silencer", CrossFire: "Crossed pistols", GrenadeLauncher: "Launcher", DualMag: "Magazine flip" } as Record<string, string>)[x ?? ""];
    return ext ? { kind: "ext", name: ext } : { kind: "scope" };
  }

  /** "Other weapon…": a searchable list, the player's own weapons first */
  private weaponPicker(e: At, cur: unknown, held: readonly Theater["weaponList"][number][], pick: (w: Theater["weaponList"][number]) => void): void {
    const L = this.weaponList, cap = (g: string) => g.charAt(0).toUpperCase() + g.slice(1);
    const rows = (ws: readonly (typeof L)[number][]): PickRow[] => ws.map((w) => ({ label: w.label, on: w.itemId === cur, icon: w.itemId, tag: this.rightOf(w.itemId)?.name, run: () => pick(w) }));
    this.picker(e, "weapons", [{ key: "held", title: "This player", rows: rows(held) },
      ...[...new Set(L.map((w) => w.group))].map((g) => ({ key: g, title: cap(g), rows: rows(L.filter((w) => w.group === g)), chip: true }))], [60, 20]);
  }

  /** the selected player's model or hat picker, under its side-panel button */
  private lookPicker(what: "pickChara" | "pickHat", b: HTMLElement): void {
    const id = this.actorSel, a = this.selActor();
    if (!id || !a) return;
    const r = b.getBoundingClientRect(), at = { clientX: r.left, clientY: r.bottom + 2 };
    if (what === "pickChara") {
      const ch = this.net.charaOf(id), rec = ch.edited ? undefined : this.charas.find((c) => c.itemId === ch.chara)?.label;
      const set = (v: number | null) => {
        this.sceneEdit("Model", [], () => {
          this.net.setChara(id, v);
          if (this.wearsHats(this.modelOf(a)) === false) this.net.setHat(id, null); // no hat fits: a hat edit would only hide there
        });
        this.preloadArms(this.net.weaponsOf(id).map((h) => h.key)); // a female model takes the other skeleton's clips
      };
      this.picker(at, "models", [{ key: "", title: "", rows: [{ label: a.made ? "Team default" : `Recorded${rec ? `: ${rec}` : ""}`, on: !ch.edited, run: () => set(null) }] },
        ...modelSections(this.charas, this.hatFam, (c) => {
          const hats = this.wearsHats(c.name);
          return { label: c.label, on: ch.edited && c.itemId === ch.chara, icon: c.itemId, tag: hats === false ? "No hats" : undefined, title: hats === undefined ? undefined : hats ? "Can wear a hat" : "No hat in the game is made for this model's head", run: () => set(c.itemId) };
        })], CHARA_ICON);
      return;
    }
    const hat = this.net.hatOf(id), worn = actorEquip(id), on = hat && (hat.head || hat.beret), wears = this.hatWears[this.modelOf(a) ?? ""];
    const rec = hat ? undefined : this.hats.find((h) => h.itemId === (worn?.head || worn?.beret))?.label;
    const set = (v: { head: number; beret: number } | null) => this.sceneEdit("Hat", [], () => this.net.setHat(id, v));
    const rows = (slot: HatChoice["slot"]): PickRow[] => this.hats.filter((h) => h.slot === slot && (!wears || wears.has(h.itemId)))
      .map((h) => ({ label: h.label, on: on === h.itemId, icon: h.itemId, run: () => set({ head: slot === "head" ? h.itemId : 0, beret: slot === "beret" ? h.itemId : 0 }) }));
    this.picker(at, "hats", [{ key: "", title: "", rows: [{ label: rec ? `Recorded: ${rec}` : a.made ? "Default helmet" : "Recorded", on: !hat, run: () => set(null) },
      { label: "No hat", on: !!hat && !on, run: () => set({ head: 0, beret: 0 }) }] },
      { key: "head", title: "Hats and helmets", rows: rows("head"), chip: true }, { key: "beret", title: "Berets", rows: rows("beret"), chip: true }], [36, 21]);
  }

  /** the chars/index.json name of the model `a` is drawn with: its picked or recorded one, else its team default (resolveChara);
   *  from the edits, not the drawn body, which swaps in only once its model loads. undefined until the models load */
  private modelOf(a: SceneActor): string | undefined {
    return this.charas.length ? charaNameFor(this.net.charaOf(a.id).chara, a.team) ?? undefined : undefined;
  }

  /** some hat in the list has a GLB for that model's head; undefined until the hat list loads */
  private wearsHats(name: string | undefined): boolean | undefined {
    if (!this.hats.length) return undefined;
    return !!name && !!this.hatWears[name]?.size;
  }

  /** a searchable list as the menu (pickerHtml / wirePicker); `icon` = the box (px) the rows' item icons are drawn in */
  private picker(at: At, noun: string, sections: PickSection[], icon?: [number, number]): void {
    const { items, html } = pickerHtml(noun, sections, icon);
    this.menu(at, items, html);
    wirePicker(this.root.querySelector<HTMLElement>(".cmenu .wpick")!, () => this.closeMenu(), icon);
  }

  /** a recorded throw's end: the next record of the same grenade (its owner and slot) after it */
  private boomOf(r: DemoRecord): DemoRecord | undefined {
    if (r.k !== "throw") return undefined;
    return this.net.scene.events.find((e) => e.r.k === "throw" && e.r.e.actorId === r.e.actorId && e.r.e.idx === r.e.idx && e.r.e.state !== "throw" && e.r.t > r.t)?.r;
  }

  private addBlock(row: number, t: number, e: { altKey: boolean }): void {
    const A = this.selActor(), R = DOPE[row];
    if (!A || !R?.make) return;
    if (R.right && this.weaponDb && R.right !== this.rightKind(A, t)) { this.toast(`The weapon in hand has no ${R.noun.replace(/^an? /, "")}`, 1200); return; }
    const w = this.ds.clientWidth, a = this.magnetT(t, w, e, false), b = this.magnetT(r3(a + R.add), w, e, false), end = b > a ? b : a + R.add;
    this.snapped = null;
    this.sceneEdit("Add block", [A.id], () => {
      this.net.scene.fill(A.id, a, end, structuredClone(R.make!));
    });
  }

  /** a weapon block's swap undone: the weapon before holds on over it */
  private removeSwap(run: { a: number; b: number }): void {
    const A = this.selActor(), row = DOPE.findIndex((r) => r.c === "weaponId");
    if (A) this.sceneEdit("Remove swap", [A.id], () => this.dropBlock(A, row, run));
  }

  /** the tooltip over the timeline: the time under the cursor and what is there */
  private drawTip(p: { x: number; y: number } | null): void {
    const tip = this.root.querySelector<HTMLElement>(".tltip")!, hov = this.root.querySelector<HTMLElement>(".tlhov")!;
    if (!p) { tip.style.display = hov.style.display = "none"; return; }
    const w = this.tl.clientWidth, left = this.tl.offsetLeft, hit = this.tlHit(p.x, p.y, w, this.tl.clientHeight), t = Math.max(0, Math.min(this.net.demo.dur, this.tlT(p.x, w)));
    const team = this.teamOf(), name = (id: string | null) => (id ? `<b style="color:${TEAM_CSS[team.get(id) ?? 2]}">${esc(this.nameOf(id))}</b>` : "<b>World</b>");
    const lines = [fmt(t)];
    if (this.snapped) lines.push(`<b>Snapped to ${esc(this.snapped)}</b> · hold Alt to move freely`);
    else if (hit.key >= 0) { const k = this.path.keys[hit.key]; lines.push(`Node ${hit.key + 1} · ${fmt(k.t)} · ${k.fov.toFixed(0)}°`); }
    else if (hit.edge) lines.push(`${hit.edge === "in" ? "In" : "Out"} point · drag to move it`);
    for (const k of hit.kills.slice(0, 3)) lines.push(`${fmt(k.t)} ${name(k.e.killerId)} ▸ ${name(k.e.victimId)} · ${esc(k.e.weapon)}${k.e.headshot ? " · Headshot" : ""}`);
    const html = lines.join("<br>");
    tip.style.display = "block";
    // its width comes from the resize observer: reading it here would force a layout of the page every frame the text changes
    if (tip.dataset.v !== html) { tip.dataset.v = html; tip.innerHTML = html; }
    this.tipAt = { x: p.x, w, left };
    this.placeTip(tip);
    // a div, not a canvas line: following the cursor would cost a full timeline redraw per mouse move
    hov.style.display = "block"; hov.style.transform = `translateX(${Math.max(0, Math.min(w - 1, Math.round(p.x)))}px)`;
  }

  /** a transform on its own layer, not left: a left write relayouts the page every frame the cursor moves */
  private placeTip(tip: HTMLElement): void {
    const a = this.tipAt, tw = this.tipW;
    if (a) tip.style.transform = `translateX(${Math.round(Math.max(0, Math.min(a.w - tw, a.x - tw / 2)) + a.left)}px)`;
  }

  /** each actor's team (0 red, 1 blue) */
  private teamOf(): Map<string, number> { return new Map(this.net.roster().map((a) => [a.id, a.team])); }
  private nameOf(id: string): string { return this.net.roster().find((a) => a.id === id)?.name ?? this.net.scene.actors.get(id)?.name ?? id; }

  // ---- UI ----
  private drawBar(): void {
    const q = (s: string) => { let el = this.barEls.get(s); if (!el) this.barEls.set(s, el = this.root.querySelector<HTMLElement>(s)!); return el; };
    const play = q('[data-a="play"]'), ic = this.playing ? "pause" : "play";
    if (play.dataset.ic !== ic) { play.dataset.ic = ic; play.innerHTML = icon(ic, 16); }
    q('[data-a="loop"]').classList.toggle("on", this.loop);
    q('[data-a="magnet"]').classList.toggle("on", this.magnet);
    // nothing to graph without a player's keys
    const gb = q('[data-a="graph"]') as HTMLButtonElement, gOk = !!this.selActor()?.keys.length;
    gb.classList.toggle("on", this.graphOn && gOk);
    if (gb.disabled === gOk) gb.disabled = !gOk;
    // written only on a change: the frame loop calls this every 50 ms, and each write invalidates the footer's layout
    const txt = (s: string, v: string) => { const el = q(s); if (el.textContent !== v) el.textContent = v; };
    txt(".tc", fmt(this.time));
    const speed = `${SPEEDS[this.speedIdx]}×`, pop = q(".spop"), slider = q('[name="speed"]') as HTMLInputElement;
    txt(".speed", speed); txt(".sval", speed);
    q(".speed").classList.toggle("on", !pop.hidden);
    if (+slider.value !== this.speedIdx) slider.value = String(this.speedIdx);
    const range = `${this.lockButton()}<span>In <b>${fmt(this.inPt)}</b></span><span>Out <b>${fmt(this.outPt)}</b></span>`, rEl = q(".range");
    if (rEl.dataset.v !== range) { rEl.dataset.v = range; rEl.innerHTML = range; rEl.classList.toggle("locked", this.locked()); }
    txt(".nk", String(this.path.keys.length));
    this.drawSlate();
    const cv = this.tl, size = this.tlSize ??= { w: cv.clientWidth, h: cv.clientHeight }, w = size.w, h = size.h, dpr = window.devicePixelRatio || 1, dur = this.net.demo.dur;
    // the playhead playing across the right edge of a zoomed view: its next page (a view panned elsewhere stays)
    const span = this.view.b - this.view.a, crossed = this.playing && span < dur && this.barT <= this.view.b && this.time > this.view.b;
    this.barT = this.time;
    if (crossed) { this.setView(span, this.time, 0.05); return; }
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    // repainted only when what it shows changes (a resize changes w / h / dpr, so the cleared canvas is always redrawn)
    const team = this.teamOf(), me = this.host.game.observedId;
    const bar = `${w}|${h}|${dpr}|${this.view.a}|${this.view.b}|${this.time}|${this.inPt}|${this.outPt}|${this.lockRange}|${this.sel}|${me}|${[...team.values()].join()}|${JSON.stringify(this.path.keys)}|${this.sceneVer}|${JSON.stringify(this.markers)}|${this.actorSel}|${this.camBox ? `${this.camBox.t0},${this.camBox.t1}` : ""}|${[...this.camPicks].map((k) => this.path.keys.indexOf(k)).join()}`;
    this.drawDope();
    this.drawGraph();
    if (bar === this.barSig) return;
    this.barSig = bar;
    // the campath lane under the ruler (kills, markers)
    const g = cv.getContext("2d")!, X = (t: number) => this.tlX(t, w), R = TL_RULER, k1 = h;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    this.drawRuler(g, w);
    for (const m of this.markers) {
      if (m.t < this.view.a - 1 || m.t > this.view.b + 1) continue;
      const x = Math.round(X(m.t));
      g.fillStyle = "#c070e0"; g.beginPath(); g.moveTo(x - 4, 0); g.lineTo(x + 4, 0); g.lineTo(x, 6); g.fill();
      g.fillRect(x, 0, 1, h);
      g.font = "10px system-ui, sans-serif"; g.textBaseline = "top"; g.fillText(m.name, x + 5, TL_RULER - 11);
    }
    // outside the in / out range dimmed, inside lifted: the whole demo in range shows lifted
    const ix = Math.round(X(this.inPt)), ox = Math.round(X(this.outPt));
    g.fillStyle = "rgba(0,0,0,.6)"; g.fillRect(0, R, ix, h - R); g.fillRect(ox, R, w - ox, h - R);
    g.fillStyle = "rgba(255,255,255,.04)"; g.fillRect(ix, R, ox - ix, h - R);
    // locked to the campath: the handles greyed, with no grips, as they cannot be dragged
    const lockd = this.locked(), hc = lockd ? "#5c616b" : "#f0a830";
    g.fillStyle = lockd ? "rgba(140,146,156,.4)" : "rgba(240,168,48,.45)"; g.fillRect(ix, R, ox - ix, 1); g.fillRect(ix, h - 1, ox - ix, 1);
    const cy = (R + h) / 2;
    for (const [x, d] of [[ix, -1], [ox, 1]] as const) { // a trim handle just outside each edge, so the box holds the whole range, with a grip in its middle
      const hx = d < 0 ? x - 5 : x;
      g.fillStyle = hc; g.beginPath(); g.roundRect(hx, R + 1, 5, h - R - 2, d < 0 ? [3, 0, 0, 3] : [0, 3, 3, 0]); g.fill();
      g.fillStyle = "rgba(0,0,0,.45)"; if (!lockd) for (const o of [-4, 0, 4]) g.fillRect(hx + 1, cy + o - 0.5, 3, 1);
      if (x >= 0 && x <= w) continue;
      // the point and its handle are past the canvas: an arrow at that edge points to it
      const left = x < 0, ex = left ? 0 : w, s = left ? 1 : -1;
      g.fillStyle = "rgba(0,0,0,.55)"; g.beginPath(); g.roundRect(left ? 0 : w - 12, cy - 9, 12, 18, left ? [0, 4, 4, 0] : [4, 0, 0, 4]); g.fill();
      g.fillStyle = hc; g.beginPath(); g.moveTo(ex + s * 3, cy); g.lineTo(ex + s * 9, cy - 5); g.lineTo(ex + s * 9, cy + 5); g.fill();
    }
    // no player picked: everyone's keys as notches along the Camera lane's foot (a line where they crowd: zoom in, or pick a player for its rows)
    if (!this.actorSel) {
      g.fillStyle = "rgba(255,255,255,.3)";
      let last = -Infinity;
      for (const t of this.keyTimes) {
        if (t < this.view.a - 1) continue;
        if (t > this.view.b + 1) break;
        const x = Math.round(X(t));
        if (x - last >= 3) g.fillRect(x, h - 5, 1, 4); else if (x > last) g.fillRect(last, h - 2, x - last + 1, 1);
        last = x;
      }
    }
    // kills: the killer's team colour, taller for the watched player's, a dot for a headshot, a mark over his deaths
    for (const k of this.killRecs) {
      if (k.t < this.view.a - 1 || k.t > this.view.b + 1) continue;
      const x = X(k.t), mine = !!me && k.e.killerId === me, tall = mine ? TL_MARK + 4 : TL_MARK;
      g.fillStyle = k.e.killerId ? TEAM_CSS[team.get(k.e.killerId) ?? 2] : TEAM_CSS[2];
      g.globalAlpha = me && !mine && k.e.victimId !== me ? 0.6 : 1;
      g.fillRect(x - 1, R - tall, 2, tall);
      if (k.e.headshot) { g.fillStyle = "#ffd75a"; g.beginPath(); g.arc(x, R - 2 - tall, 1.8, 0, Math.PI * 2); g.fill(); }
      if (me && k.e.victimId === me) { g.fillStyle = "#fff"; g.beginPath(); g.moveTo(x - 3.5, R - 7 - tall); g.lineTo(x + 3.5, R - 7 - tall); g.lineTo(x, R - 2 - tall); g.fill(); }
      g.globalAlpha = 1;
    }
    if (this.path.keys.length > 1) {
      g.fillStyle = "rgba(90,160,255,.35)"; g.fillRect(X(this.path.start), R + 3, X(this.path.end) - X(this.path.start), 3);
      this.drawSpeed(g, w, h, X);
    }
    const P = this.camSet();
    if (this.camBox) { const b = this.camBox, x0 = X(Math.min(b.t0, b.t1)); selBox(g, x0, R, X(Math.max(b.t0, b.t1)) - x0, h - R); }
    this.path.keys.forEach((k, i) => {
      const x = X(k.t), y = (R + k1) / 2;
      g.fillStyle = P.has(k) ? "#fff" : "#5aa0ff";
      g.beginPath(); g.moveTo(x, y - 6); g.lineTo(x + 5, y); g.lineTo(x, y + 6); g.lineTo(x - 5, y); g.fill();
    });
    const px = X(this.time);
    g.fillStyle = "#f0a830"; g.fillRect(px - 1, 0, 2, h);
    g.beginPath(); g.moveTo(px - 5, 0); g.lineTo(px + 5, 0); g.lineTo(px, 6); g.fill(); // the playhead's head, in the ruler
  }

  /** labelled time marks at least TL_LABEL px apart; the strip under them = where the zoomed view sits in the demo */
  private drawRuler(g: CanvasRenderingContext2D, w: number): void {
    const { a, b } = this.view, aw = w - 2 * TL_PAD, pps = aw / (b - a), dur = this.net.demo.dur;
    const step = RULER_STEPS.find((s) => s * pps >= TL_LABEL) ?? RULER_STEPS[RULER_STEPS.length - 1];
    const minor = step / (step * pps >= 5 * 8 ? 5 : 2);
    g.fillStyle = "#14171a"; g.fillRect(0, 0, w, TL_RULER);
    if (b - a < dur) { g.fillStyle = "rgba(240,168,48,.5)"; g.fillRect(TL_PAD + (a / dur) * aw, TL_RULER - 2, Math.max(2, ((b - a) / dur) * aw), 2); }
    g.font = "10px Bahnschrift,Segoe UI,sans-serif"; g.textBaseline = "top";
    for (let i = Math.ceil(a / minor - 1e-9); i * minor <= b + 1e-9; i++) {
      const t = i * minor, x = Math.round(TL_PAD + (t - a) * pps) + 0.5, major = Math.abs(t / step - Math.round(t / step)) < 1e-6;
      g.fillStyle = "#4a5058"; g.fillRect(x, major ? 2 : TL_RULER - 6, 1, major ? TL_RULER - 4 : 3);
      if (major) { g.fillStyle = "#8a929c"; g.fillText(rulerLabel(t, step), x + 4, 4); }
    }
  }

  private drawSpeed(g: CanvasRenderingContext2D, w: number, h: number, X: (t: number) => number): void {
    const a = Math.max(this.path.start, this.view.a), b = Math.min(this.path.end, this.view.b);
    if (b <= a) return;
    const x0 = Math.floor(X(a)), x1 = Math.ceil(X(b)), sig = `${w}|${this.view.a}|${this.view.b}|${JSON.stringify(this.path.keys)}`;
    if (sig !== this.speedSig) {
      this.speedSig = sig;
      this.speedPts = [];
      for (let x = x0; x <= x1; x++) this.speedPts.push(this.path.speed(Math.min(b, Math.max(a, this.tlT(x, w)))));
      this.speedMax = Math.max(...this.speedPts);
    }
    if (this.speedMax <= 1e-6) return;
    const top = TL_RULER + 6, bot = h - 1, y = (v: number) => bot - (v / this.speedMax) * (bot - top);
    g.beginPath(); g.moveTo(x0, bot);
    this.speedPts.forEach((v, i) => g.lineTo(x0 + i, y(v)));
    g.lineTo(x0 + this.speedPts.length - 1, bot);
    g.fillStyle = "rgba(90,160,255,.16)"; g.fill();
    g.beginPath(); this.speedPts.forEach((v, i) => (i ? g.lineTo(x0 + i, y(v)) : g.moveTo(x0, y(v))));
    g.strokeStyle = "rgba(120,180,255,.8)"; g.lineWidth = 1; g.stroke();
  }

  private drawSide(): void {
    this.previewLabel();
    for (const b of this.root.querySelectorAll<HTMLElement>("[data-tab]")) b.classList.toggle("on", b.dataset.tab === this.tab);
    this.root.querySelector(".ttl")!.textContent = TABS[this.tab as keyof typeof TABS];
    const body = this.root.querySelector(".body")!, foot = this.root.querySelector(".foot")!;
    // a redraw of the same tab (a click in it) keeps its scroll; another tab starts at the top
    const scroll = this.drawnTab === this.tab ? body.scrollTop : 0;
    this.drawnTab = this.tab;
    foot.innerHTML = ""; // the render tab's, kept in view under its scrolling body
    const o = this.renderOpts;
    const btn = (a: string, t: string, on = false) => `<button data-a="${a}" class="${on ? "on" : ""}">${t}</button>`;
    const head = (t: string) => `<div class="hd">${t}</div>`;
    if (this.tab === "scene") {
      this.sceneSig = this.sceneSigNow();
      const sc = this.net.scene, roster = this.net.roster(), a = this.selActor();
      if (!this.weaponList.length) void weaponChoices().then((w) => { this.weaponList = w.list; this.weaponNames = w.names; if (w.list.length && this.tab === "scene") this.drawSide(); }).catch(() => {});
      const objs = [...sc.actors.values()].filter((x) => x.kind).map((x) => {
        const n = x.keys.length, K = KIND[x.kind!];
        return `<div class="item ${x.id === this.actorSel || this.actorMulti.includes(x.id) ? "on" : ""}" data-sa="${esc(x.id)}"><span class="dot" style="background:${K.color}"></span><span class="who">${esc(x.name)}</span><span class="kc">${this.actorStatus(x)}${x.kind === "light" ? (x.obj?.light === "spot" ? "spot" : "point") : K.label.toLowerCase()} · ${n} key${n === 1 ? "" : "s"}</span><button class="eye" data-dupa="${esc(x.id)}" title="Duplicate (the whole selection, when it is in it)">${icon("copy")}</button><button class="eye" data-dela="${esc(x.id)}" title="Delete (the whole selection, when it is in it)">✕</button></div>`;
      }).join("");
      const outl = roster.map((r) => {
        const x = sc.actors.get(r.id), n = x?.keys.length ?? 0;
        return `<div class="item ${r.id === this.actorSel || this.actorMulti.includes(r.id) ? "on" : ""}" data-sa="${esc(r.id)}"><span class="dot" style="background:${TEAM[r.team ? 1 : 0].color}"></span><span class="who">${esc(r.name)}</span><span class="kc">${x ? this.actorStatus(x) : ""}${x?.made ? "added" : "recorded"} · ${n} key${n === 1 ? "" : "s"}</span>${x ? `<button class="eye" data-dupa="${esc(r.id)}" title="Duplicate (the whole selection, when it is in it)">${icon("copy")}</button><button class="eye" data-dela="${esc(r.id)}" title="Delete (the whole selection, when it is in it)">✕</button>` : ""}</div>`;
      }).join("");
      body.innerHTML = `<div class="row"><label>Length</label><input name="sc-len" type="number" min="1" step="1" value="${Math.round(sc.len || this.net.demo.dur)}" style="width:70px"><span class="hint">s</span></div>
        <div class="row">${btn("addRed", "+ Red player")}${btn("addBlue", "+ Blue player")}</div>
        <div class="list">${outl || `<div class="hint">An empty scene. Fly the free camera (WASD, right mouse) to a spot and add a player there.</div>`}</div>
        <div class="row" title="Props, lights and effects, keyed as players are. A prop is any map object, or a model a mod adds to objects/index.json">${btn("addProp", "+ Prop")}${btn("addLight", "+ Light")}${btn("addFx", "+ FX")}</div>
        ${objs ? `<div class="list">${objs}</div>` : ""}
        ${a ? (a.kind ? this.objectPanel(a) : this.actorPanel(a)) : `<div class="hint">Click a player or object here or in the viewport to animate it.</div>`}`;
    } else if (this.tab === "camera") {
      const k = this.path.keys[this.sel];
      body.innerHTML = `<div class="row" title="The first-person view's field of view; empty: the game's own"><label>POV FOV</label><input name="povfov" type="number" min="5" max="140" step="1" placeholder="game" value="${this.povFov ?? ""}" style="width:60px"></div>
        <div class="hint">Free camera: hold right mouse to look, WASD / Q E to move, wheel = FOV, Alt + wheel = roll.</div>
        ${head("Campath")}
        <div class="row">${btn("add", "Add (K)")}${btn("dolly", "Play (J)")}${btn("clear", "Clear (L)")}</div>
        <div class="row" title="Blender's Track To: the dolly camera keeps this player in the middle of the frame"><label>Track</label><select name="camtrack" style="flex:1;min-width:0"><option value="">Nodes' own angles</option>${this.net.roster().map((a) => `<option value="${esc(a.id)}" ${a.id === this.camTrack ? "selected" : ""}>Aim at ${esc(a.name)}</option>`).join("")}</select></div>
        <div class="list">${this.path.keys.map((key, i) => `<div class="item ${i === this.sel ? "on" : ""}" data-key="${i}"><span style="flex:1">#${i + 1} · ${fmt(key.t)} · ${key.fov.toFixed(0)}°</span><button data-del="${i}">✕</button></div>`).join("") || `<div class="hint">No nodes. Move the free camera (F) and press K.</div>`}</div>
        ${k ? `<div class="row"><label>FOV</label><input name="kfov" type="number" min="5" max="140" step="1" value="${k.fov.toFixed(1)}"></div>
        <div class="row"><label>Roll °</label><input name="kroll" type="number" step="1" value="${(k.roll * 180 / Math.PI).toFixed(1)}"></div>` : ""}
        <div class="hint">Drag a node on the timeline to retime it, right-click to delete it. The blue graph under the path is the camera's speed. Ctrl+Z / Ctrl+Shift+Z undo / redo.</div>`;
    } else if (this.tab === "visuals") {
      if (!this.lookNames) void this.fetchLooks();
      const l = this.looks.current, d = this.dof, row = (label: string, html: string) => `<div class="row"><label>${label}</label>${html}</div>`;
      const color = (k: keyof Look) => `<input type="color" data-look="${k}" value="${l[k]}">`;
      const slider = (k: keyof Look | keyof Dof, min: number, max: number, step: number, set = "look") => {
        const v = set === "dof" ? this.dof[k as keyof Dof] : l[k as keyof Look];
        return `<input type="range" data-${set}="${k}" min="${min}" max="${Math.max(max, +v)}" step="${step}" value="${v}" style="flex:1;min-width:0"><span class="hint" style="width:34px;text-align:right">${v}</span>`;
      };
      const dslider = (k: keyof Dof, step: number) => slider(k, ...DOF_RANGE[k], step, "dof");
      const num = (k: keyof Look, step: number, min: number | null = 0) => `<input type="number" data-look="${k}" ${min === null ? "" : `min="${min}"`} step="${step}" value="${l[k]}" style="width:70px">`;
      const toggle = (k: keyof Look) => `<input type="checkbox" data-look="${k}" ${l[k] ? "checked" : ""}>`;
      const opts = (k: keyof Look, list: [string | number, string][]) => `<select data-look="${k}" style="flex:1;min-width:0">${list.map(([v, t]) => `<option value="${v}" ${v === l[k] ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
      body.innerHTML = `<div class="row"><select name="looksel" style="flex:1;min-width:0">${(this.lookNames ?? []).map((n) => `<option ${n === this.lookName ? "selected" : ""}>${esc(n)}</option>`).join("") || "<option value=\"\">No saved looks</option>"}</select>${btn("lookLoad", "Load")}${btn("lookDel", "✕")}</div>
        <div class="row"><input name="lookname" placeholder="Look name" value="${esc(this.lookName)}" style="flex:1;min-width:0">${btn("lookSave", "Save")}${btn("lookReset", "Reset all")}</div>
        ${head("Camera clipping")}${row("Near", slider("camNear", ...CAM_RANGE.camNear, 0.01))}
        ${row("Far", slider("camFar", ...CAM_RANGE.camFar, 10))}
        <div class="hint">Lower Near if close objects get cut off.</div>
        ${head("World")}${row("Lit areas", color("worldLitColor") + slider("worldLit", 0, 3, 0.05))}
        ${row("Shade", color("worldShadeColor") + slider("worldShade", 0, 3, 0.05))}
        ${row("Baked light", slider("bakedLight", 0, 1, 0.05))}
        <div class="hint">Baked light under 1: the Sun and its Tint (sky light) below light the world too, so moving the sun moves its light and shadows. Lit areas and Shade tint only the baked part.</div>
        ${head("Sun")}${row("Sun", color("sunColor") + slider("sunStrength", 0, 3, 0.05))}
        ${row("Azimuth", slider("sunAzimuth", -180, 180, 1))}
        ${row("Elevation", slider("sunElevation", -90, 90, 1))}
        ${row("Tint", color("ambientColor") + slider("ambientStrength", 0, 3, 0.05))}
        ${head("Shadows")}${row("World casts", toggle("worldShadows"))}
        ${row("Range", slider("shadowRange", 10, 300, 1))}
        ${row("Softness", slider("shadowSoft", 0, 6, 0.25))}
        <div class="hint">World casts: walls and props cast real-time shadows from the sun. Range: the width in metres of the shadowed area around the camera; wider is blurrier.</div>
        ${head("Fog")}${row("Mode", opts("fogMode", [[0, "Off"], [3, "Linear"], [1, "Exponential"], [2, "Exponential²"]]))}
        ${row("Colour", color("fogColor"))}
        ${l.fogMode === 3 ? row("Near / far", num("fogNear", 1) + num("fogFar", 1)) : ""}
        ${l.fogMode === 1 || l.fogMode === 2 ? row("Density", num("fogDensity", 0.0005)) : ""}
        ${row("On players", toggle("fogPlayers"))}
        ${row("Height", toggle("fogHeightOn"))}
        ${l.fogHeightOn ? row("Top / fade", num("fogHeight", 0.5, null) + num("fogFade", 0.5)) + `<div class="hint">Fog up to Top (map height in metres), thinning out over Fade above it, sky included.</div>` : ""}
        ${head("Sky")}${row("Sky", opts("sky", [["", "Map's own"], ["none", "None"], ...this.skyNames.map((n): [string, string] => [n, n])]))}
        ${row("Tint", color("skyColor") + slider("skyStrength", 0, 3, 0.05))}
        ${row("Background", color("background"))}
        ${head("Materials")}${row("Surfaces", opts("matMode", MAT_MODES.map((n, i): [number, string] => [i, n])))}
        ${l.matMode === 1 || l.matMode === 2 ? row("Colour", color("matColor")) : ""}
        ${l.matMode ? `<div class="hint">${["", "Clay: one colour for every surface, under the map's own lighting and shadows.", "Matcap: one colour lit by a studio light that turns with the camera.", "Unlit: the textures alone, without lighting."][l.matMode]}</div>` : ""}
        ${head("Effects")}${row("Occlusion", slider("aoStrength", 0, 1, 0.05))}
        ${row("AO radius", slider("aoRadius", 0.1, 3, 0.05))}
        ${row("AO smooth", slider("aoSmooth", 0, AO_SMOOTH_MAX, 1))}
        ${head("Depth of field")}${row("Focus", `<select data-dof="mode" style="flex:1;min-width:0">${([[0, "Off"], [1, "Manual"], [2, "Mouse"], [3, "Player"], [4, "Nearest player"]] as const).map(([v, t]) => `<option value="${v}" ${v === d.mode ? "selected" : ""}>${t}</option>`).join("")}</select>`)}
        ${d.mode === 1 ? row("Distance", dslider("focus", 0.1)) : ""}
        ${d.mode === 2 ? row("Speed", dslider("speed", 0.5)) + `<div class="hint">Focuses on what is under the cursor. Speed: how fast it follows.</div>` : ""}
        ${d.mode === 4 ? `<div class="hint">Focuses on the closest player in the frame, bodies included.</div>` : ""}
        ${d.mode === 3 ? row("Player", `<select name="dofactor" style="flex:1;min-width:0">${this.net.roster().map((a) => `<option value="${esc(a.id)}" ${a.id === this.dofTarget() ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select>`) : ""}
        ${d.mode ? row("In focus", dslider("inFocus", 0.05))
          + row("Near blur", dslider("near", 0.05)) + row("Far blur", dslider("far", 0.05)) + row("Max blur", dslider("maxBlur", 0.05))
          + row("Direction", dslider("angle", 1)) + row("Stretch", dslider("stretch", 0.05))
          + `<div class="hint">In focus: how many metres stay sharp when focused ${DOF_REF} m away; smaller blurs more. The blur looks the same at any focus distance. Direction turns the blur and Stretch widens it that way (1 is round; more is the anamorphic look).</div>` : ""}`;
    } else if (this.tab === "render") {
      const alpha = this.alphaFormat(), on = this.recorded(), name = this.movieName(), files = on.length + (o.camera ? 1 : 0);
      const span = Math.max(0, this.outPt - this.inPt), frames = Math.round(span * o.fps);
      const pass = (p: PassName, i: number) => {
        const info = PASS_INFO[p], head = this.layersOf(p)[0], joined = head !== p, rec = on.includes(this.passOf(p)), eye = this.preview === p;
        const na = povOnly(head) && this.mode !== "pov", below = LAYERS[LAYERS.indexOf(p as never) - 1];
        // between two layers: join this one into the pass under it, or split it off into its own file
        const link = below ? `<button class="link${joined ? " on" : ""}" data-join="${p}" title="${joined ? `In the ${this.passLabel(head)} file · click to split it off` : `Own file · click to join it into ${this.passLabel(below)}`}">${LINK}</button>` : "";
        const what = this.passOf(p) === "default" ? `Every layer in one file: ${PASS_INFO.default.note(alpha).toLowerCase()}` : this.layersOf(p).length > 1 ? `${this.passLabel(head)} in one file` : info.note(alpha);
        return `<div class="pass${rec ? " rec" : ""}${na ? " na" : ""}${joined ? " joined" : ""}" ${na ? "" : `data-pass="${head}"`} title="${na ? "First person (POV) only" : `${what} · ${rec ? "recorded, click to leave it out" : "click to record it"}`}">
            ${link}<span class="recdot"></span>${((s) => (s.startsWith("<") ? `<span class="sw">${s}</span>` : `<span class="sw" style="background:${s}"></span>`))(info.swatch(alpha))}
            <span class="nm"><b>${info.label}</b></span>
            <button class="eye${eye ? " on" : ""}" ${na ? "disabled" : `data-eye="${p}"`} title="${eye ? "Back to the default view" : `Preview ${info.label} alone in the viewport`} (${i + 1})">${EYE}<kbd>${i + 1}</kbd></button></div>`
          + (p === "depth" && (rec || eye) ? `<div class="pass-opt${rec ? " rec" : ""}">Black at <input name="depthrange" type="number" min="1" step="1" value="${o.depthRange}"> m</div>` : "")
          + (p === "hud" && (rec || eye) ? `<div class="pass-opt${rec ? " rec" : ""}" title="100% draws it as the game would at this resolution">Scale <input name="hudscale" type="number" min="25" max="400" step="5" value="${o.hudScale}"> %</div>` : "");
      };
      body.innerHTML = `<div class="row"><label>Resolution</label><input name="w" type="number" min="16" max="7680" step="2" value="${o.w}" style="flex:1;min-width:0"> ×
          <input name="h" type="number" min="16" max="4320" step="2" value="${o.h}" style="flex:1;min-width:0"></div>
        <div class="row"><label>FPS</label><select name="fps">${FRAMERATES.map((f) => `<option ${f === o.fps ? "selected" : ""}>${f}</option>`).join("")}</select></div>
        <div class="row"><label>Format</label><select name="codec" style="flex:1;min-width:0">${CODECS.map(([v, l]) => `<option value="${v}" ${v === o.codec ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        <div class="row"><label>File</label><input name="name" placeholder="${esc(this.net.demo.name.replace(/\.pbdemo$/, ""))}" value="${esc(o.name)}" style="flex:1;min-width:0"></div>
        <div class="sect" title="Every pass comes from the same frames, so the files line up exactly">Passes<span class="hint">${files} recorded</span>${btn("passesDefault", "Default only")}${btn("passesAll", "All")}</div>
        <div class="passes">${PASSES.map(pass).join("")}
          <div class="pass${o.camera ? " rec" : ""}" data-cam="1" title="A script that adds this 3D camera, keyed every frame, to the open After Effects comp (File > Scripts > Run Script File) · ${o.camera ? "recorded, click to leave it out" : "click to record it"}">
            <span class="recdot"></span><span class="sw">${CAMERA_SWATCH}</span><span class="nm"><b>Camera</b></span><span class="hint" style="padding-right:8px">After Effects</span></div>
          ${o.camera ? `<div class="pass-opt rec" title="Map: the camera where it is in the map, the map's origin at the comp's centre. Shot start: the camera starts at the comp's centre and moves from there">Position <select name="camorigin">${([["map", "Map"], ["start", "Shot start"]] as const).map(([v, l]) => `<option value="${v}" ${v === o.camOrigin ? "selected" : ""}>${l}</option>`).join("")}</select></div>` : ""}</div>
        <div class="hint">Click a pass to record it. The eye or 1 – ${PASSES.length} shows it.</div>`;
      const lk = this.locked() ? ` disabled title="Locked to the campath · unlock to set"` : "";
      foot.innerHTML = `<div class="sect" style="margin-top:0">Range${this.locked() ? `<span class="lkd">${lockIcon(true)}Campath</span>` : ""}<span class="hint">${fmt(this.inPt)} – ${fmt(this.outPt)} · ${frames} frames</span></div>
        <div class="row rng"><button data-a="setIn"${lk}>Set in (B)</button><button data-a="setOut"${lk}>Set out (N)</button>
          <span class="fitlk"><button data-a="pathRange"${lk || ` title="Set in / out to the campath's first and last node"`}>Fit to campath</button>${this.lockButton()}</span></div>
        ${files ? `<div class="files" title="Saved to point-blank-webport/mvm/movies; # is the first free number"><div>${esc(name)}#</div><span>${on.map((p) => `<i>${p === "default" ? "" : `_${this.layersOf(p).join("-")}`}.mov</i>`).join("")}${o.camera ? "<i>_camera.jsx</i>" : ""}</span></div>` : ""}
        <button data-a="render" class="go" title="Game time, not real time: 1 s of demo is 1 s of video at any speed" ${files && frames ? "" : "disabled"}>${files ? `${icon("render", 14)}Render ${files} file${files > 1 ? "s" : ""}` : "Pick a pass to render"}</button>`;
    } else {
      // grouped as the work goes: watch, frame the shot, build the scene, render ("" heads a group)
      const rows: [string, string][] = [
        ["", "Playback"],
        ["Space", "Play / pause"], ["↑ / ↓", "Faster / slower"], ["← / →", `Skip ${SKIP} s back / forward, stopping at deaths, dolly nodes and in / out points`],
        ["Ctrl + ← / →", "Pause and step to the next key (the selected player's, else anyone's; hold to keep stepping)"], ["B / N", "Set in / out point"], ["O", "Loop the in / out range"],
        ["Wheel / middle drag", "Over the timeline, dope sheet or graph: zoom (Shift + wheel pans) / pan"], ["Timeline Shift + drag", "Set the in / out range (or drag its brackets)"],
        ["Kill (on the ruler)", "Click to jump to it, hover for who and how, right-click to remove the kill"],
        ["Ruler", "Drag to scrub the playhead"], ["Camera lane", "Click a dolly node to pick it, Shift + click for more, drag over empty space to box-pick; drag to retime them all, right-click deletes one"],
        ["M", "Marker at the playhead: click it on the ruler to go there, double-click to rename, right-click to delete"],
        ["", "Camera"],
        ["F", "Free camera"], ["F2 / F3", "First / third person"], ["[ / ]", "Previous / next player"], ["W A S D", "Move (free camera)"], ["Q / E", "Down / up"],
        ["Shift / Ctrl", "Faster / slower move"], ["Right mouse", "Look (free camera)"], ["Wheel", "FOV (free, third)"], ["Alt + wheel", "Roll"], ["Middle mouse", "Reset angle / FOV"],
        [".", "Frame the selected player from 4 m (free camera)"],
        ["K / L / J", "Add a dolly node / clear the nodes / play the dolly path"], ["Click node", "Select it (Shift + click: more); drag its handles to edit, and every picked node moves and turns with it"],
        ["", "Players (Scene tab)"],
        ["Click player", "Select it, in the viewport or the list (a hidden one where it stands)"], ["Shift + click", "Add it to the selection or drop it"], ["Drag in the viewport", "Box-select the players and dolly nodes in it (Shift adds)"],
        ["Esc", "Back to the first selected player"], ["R", "Move / rotate handles (the whole selection moves and turns together)"],
        ["Place stops", "Walk to: click the floor for each stop of a made player (Esc ends)"],
        ["Drag a number field", "Scrub the value sideways (Shift fine, Ctrl coarse); a click types in it"],
        ["", "Keys"],
        ["I / Alt + I", "Key the selection's pose / delete the key at the playhead"], ["Double-click a Position / Rotation row", "Key the player's position / rotation there"],
        ["Position / Rotation / Health rows", "The selected player's keys, shaped by blend (diamond Linear, square Constant, hourglass Ease, circle Bezier): hover one for what it holds, click / Shift + click to pick, drag in empty space to box-pick keys and blocks (on any rows), drag to move, right-click for blend or delete. With no player selected, the timeline shows everyone's keys as notches"],
        ["Alt + ← / →", "Nudge the picked keys a frame at the render fps (Shift: ten)"], ["Alt + drag the first / last picked key", "Stretch the picked keys about the other end"], ["Ctrl + C / V", "Copy the picked keys / paste them at the playhead"],
        ["T", "Picked keys (or the one at the playhead) to the next blend: Bezier, Ease in / out, Linear, Constant"],
        ["F9", "Picked keys (or the one at the playhead) to Ease in / out (Easy Ease)"], ["Right-click a panel key button", "That row's blend at the playhead"],
        ["Delete / Backspace", "Remove the picked keys and blocks, or the picked dolly nodes"], ["On a picked key", "With the playhead on a picked key, a handle drag or scrubbed number changes every picked key on its row by as much; a typed number sets them all to it (After Effects)"],
        ["Action rows", "Drag a block (shot, reload, weapon, crouch, jump, hidden, death) to move it, its ends to retime it, Alt + drag to copy; double-click a row to add one. Only the rows the player uses show, and the Weapon row always"],
        ["Right-click a block", "Delete it; on a death, pick its animation (a moved death keeps it)"],
        ["Right-click empty rows", "Add a position or aim key, shots, a reload, a crouch, a jump, a hidden stretch or a death there"],
        ["G / Graph", "Graph editor: drag a key to change and retime it (Shift: one direction only); Shift + click picks more, on any curves (a drag moves them all); drag over empty space to box-pick (Shift adds); click empty space to let go; double-click keys, right-click deletes"],
        ["Ctrl + Z / Ctrl + Shift + Z", "Undo / redo (it says what it took back)"],
        ["", "Render"],
        [`1 – ${PASSES.length}`, "Preview a render pass (again: back to the default view)"], ["Esc", "Cancel a render"], ["H", "Hide this UI"]];
      body.innerHTML = `<table class="keys">${rows.map(([k, t]) => (k ? `<tr><td>${k}</td><td>${t}</td></tr>` : `<tr class="kh"><td colspan="2">${t}</td></tr>`)).join("")}</table>`;
    }
    body.scrollTop = scroll;
  }

  /** [RECRIADO] after Blender's properties: the Scene panel's keyed values, diamonds and time at the playhead, set in place */
  private liveSide(): void {
    const a = this.selActor();
    if (!a) return;
    const sc = this.net.scene, t = this.kt(), s = sc.stateAt(a, this.time), k = a.keys[sc.keyAt(a, t)], side = this.root.querySelector(".side")!;
    const o = s as unknown as Record<string, number>, deg = (c: string) => () => (o[c] * 180) / Math.PI;
    const of: Record<string, () => number> = { x: () => +s.pos[0].toFixed(2), y: () => +s.pos[1].toFixed(2), z: () => +s.pos[2].toFixed(2), yaw: deg("yaw"), pitch: deg("pitch"), hp: () => s.hp,
      roll: deg("roll"), cone: deg("cone"), scale: () => o.scale, power: () => o.power, range: () => o.range, blur: () => o.blur };
    for (const el of side.querySelectorAll<HTMLInputElement>("input[data-ch]")) {
      if (el.type === "color") { const h = rgbHex((s as unknown as { color: Vec3 }).color ?? [1, 1, 1]); if (el.value !== h) el.value = h; continue; }
      const v = of[el.dataset.ch!]?.();
      if (v !== undefined && el.value !== String(+v.toFixed(3))) el.value = String(+v.toFixed(3));
    }
    for (const b of side.querySelectorAll<HTMLElement>("[data-kd]")) {
      const { ip, cls } = kdState(a, k, b.dataset.kd as Chan, sc);
      if (b.className !== cls || b.dataset.ip !== (ip ?? "")) { b.className = cls; b.dataset.ip = ip ?? ""; b.innerHTML = kdMark(ip); }
    }
    const kt = side.querySelector(".kt");
    if (kt && kt.textContent !== fmt(t)) kt.textContent = fmt(t);
  }

  /** the Scene panel's keyed rows: a value's fields and its key row's button (none: `c` null) */
  private keyKit(a: SceneActor) {
    const sc = this.net.scene, k = a.keys[sc.keyAt(a, this.kt())];
    const dia = (c: Chan) => {
      const { ip, cls } = kdState(a, k, c, sc);
      return `<button class="${cls}" data-kd="${c}" data-ip="${ip ?? ""}" title="${ip ? `${IP_LABEL[ip]} key here: click to delete it, right-click for its blend` : "Key it here"}">${kdMark(ip)}</button>`;
    };
    return {
      dia,
      row: (label: string, c: Chan | null, ctl: string) => `<div class="chr"><label>${label}</label><div class="v">${ctl}</div>${c ? dia(c) : "<span></span>"}</div>`,
      num: (c: Chan, v: number, step: number) => `<input type="number" data-ch="${c}" step="${step}" value="${+v.toFixed(3)}">`,
      btn: (act: string, label: string, title = "") => `<button data-a="${act}"${title ? ` title="${title}"` : ""}>${label}</button>`,
    };
  }

  /** the Clip picked on the Scene tab when this prop's model has it, else its first clip */
  private clipChoice(id: string): string {
    const clips = this.objs.clipsOf(id), c = this.choice["sc-clip"];
    return clips.includes(c) ? c : clips[0] ?? "";
  }

  /** [RECRIADO] a prop's, light's or FX spawner's panel: what it is, then its keyed values at the playhead */
  private objectPanel(a: SceneActor): string {
    const sc = this.net.scene, s = sc.objAt(a, this.time), o = a.obj ?? {}, { row, num, btn } = this.keyKit(a), K = KIND[a.kind!];
    const deg = (r: number) => (r * 180) / Math.PI, choice = this.choice, spot = o.light === "spot";
    const opt = (v: string, label: string, on: boolean) => `<option value="${esc(v)}" ${on ? "selected" : ""}>${esc(label)}</option>`;
    let what = "";
    if (a.kind === "prop") {
      const clips = this.objs.clipsOf(a.id);
      what = `<div class="row"><label>Model</label><button class="pick" data-a="pickProp"><span class="wn">${esc(o.model ?? "Pick a model")}</span></button></div>
        ${clips.length ? `<div class="row" title="The model's own animations: a Clip block plays one from its start"><label>Clip</label><select name="sc-clip" style="flex:1;min-width:0">${clips.map((c) => opt(c, c, c === this.clipChoice(a.id))).join("")}</select>${btn("clipHere", "Play here", "A Clip block of its length at the playhead")}</div>` : ""}
        <div class="row" title="Drops it from where it is at the playhead onto the map, thrown along the camera's view at Throw m/s, and keys the fall (Rapier, baked once: edit the keys after)"><label>Physics s, m/s</label><input name="sc-pdur" type="number" min="0.5" max="20" step="0.5" value="${esc(choice["sc-pdur"])}" style="flex:1;min-width:0" title="Seconds of fall to key"><input name="sc-ptoss" type="number" min="0" max="60" step="1" value="${esc(choice["sc-ptoss"])}" style="flex:1;min-width:0" title="Throw speed (m/s)">${btn("physDrop", "Drop")}</div>`;
    } else if (a.kind === "light") {
      what = `<div class="row"><label>Type</label><select name="sc-ltype" style="flex:1">${opt("point", "Point", !spot)}${opt("spot", "Spot", spot)}</select><span title="${spot ? "A shadow map through its cone" : "Six shadow maps, one a side: heavier"}"><input type="checkbox" name="sc-lshadow" ${o.shadow ? "checked" : ""}> Shadows</span></div>`;
    } else {
      what = `<div class="row"><label>Effect</label><button class="pick" data-a="pickFx"><span class="wn">${esc(o.fx ?? "Pick an effect")}</span></button></div>
        <div class="row" title="An Emit block fires at its start, then again every this many seconds while it lasts (0: once)"><label>Repeat</label><input name="sc-every" type="number" min="0" max="60" step="0.05" value="${o.every ?? 0}" style="width:70px"><span class="hint">s</span>${btn("fireHere", "Fire here", "An Emit block at the playhead")}</div>`;
    }
    return `<div class="hd" style="display:flex;gap:6px;align-items:center"><span class="dot" style="background:${K.color}"></span><span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis">${esc(a.name)}${this.actorMulti.length ? `<span class="hint" style="font-weight:400"> + ${this.actorMulti.length}</span>` : ""}</span><span class="hint">${K.label}</span></div>
      <div class="row"><label>Name</label><input name="sc-aname" maxlength="32" value="${esc(a.name)}" style="flex:1;min-width:0"></div>
      ${what}
      <div class="sect">Keys<span class="hint kt">${fmt(this.kt())}</span></div>
      ${row("Position m", "x", AXES.map((c, i) => num(c, +s.pos[i].toFixed(2), 0.05).replace("<input", `<input title="${c.toUpperCase()}"`)).join(""))}
      ${row("Yaw, pitch, roll °", "yaw", num("yaw", deg(s.yaw), 1).replace("<input", '<input title="Yaw"') + num("pitch", deg(s.pitch), 1).replace("<input", '<input title="Pitch"') + num("roll", deg(s.roll), 1).replace("<input", '<input title="Roll"'))}
      ${a.kind !== "light" ? row("Scale", "scale", num("scale", s.scale, 0.05).replace("<input", '<input min="0.01"')) : ""}
      ${a.kind === "light" ? row("Colour", "color", `<input type="color" data-ch="color" value="${rgbHex(s.color)}">`)
        + row("Power", null, num("power", s.power, 0.25).replace("<input", '<input min="0"')) + row("Range m", null, num("range", s.range, 0.25).replace("<input", '<input min="0.1"'))
        + (spot ? row("Cone, edge", null, num("cone", deg(s.cone), 1).replace("<input", '<input title="Half angle °" min="1" max="89"') + num("blur", s.blur, 0.05).replace("<input", '<input title="Soft edge (0 – 1)" min="0" max="1"')) : "") : ""}
      <div class="hint">${a.kind === "fx" ? "Right-click the dope sheet's Emit row to add bursts; " : a.kind === "prop" ? "R cycles move, turn and size handles; " : "Aim a spot with its turn handles (R); "}a Hidden block takes it out of the shot.</div>
      <div class="sect">${this.dsKeys.length ? `Picked keys<span class="hint">${new Set(this.dsKeys.map((p) => p.o)).size}</span>` : `In / out range<span class="hint">${fmt(this.inPt)} – ${fmt(this.outPt)}</span>`}</div>
      <div class="row">${btn("simplify", "Decimate", "Thin the picked keys (none picked: the in / out range): the fewest position and rotation keys within 10 cm and 1°")}</div>`;
  }

  private actorPanel(a: SceneActor): string {
    const sc = this.net.scene, t = this.kt(), s = sc.stateAt(a, this.time), id = a.id, d = this.net.demo;
    const { btn, row, num } = this.keyKit(a);
    const opt = (v: string | number, label: string, on: boolean) => `<option value="${v}" ${on ? "selected" : ""}>${esc(label)}</option>`;
    const deg = (r: number) => (r * 180) / Math.PI;
    const victims = this.net.roster().filter((r) => r.id !== id), choice = this.choice;
    const team = TEAM[a.team ? 1 : 0];
    if (!this.charas.length) void charaChoices().then((c) => { this.charas = c; if (c.length && this.tab === "scene") this.drawSide(); });
    if (!this.hats.length) void hatChoices().then((h) => { this.hats = h.hats; this.hatFam = h.familyOf; this.hatWears = h.wears; if (h.hats.length && this.tab === "scene") this.drawSide(); });
    // the look: the whole demo's (the game sets it once a match), so no keys
    const nm = this.net.nameOf(id), ch = this.net.charaOf(id), hat = this.net.hatOf(id), worn = actorEquip(id);
    const modelName = this.charas.find((c) => c.itemId === ch.chara)?.label ?? (a.made ? "Team default" : "Recorded"), wears = this.wearsHats(this.modelOf(a));
    const model = `<button class="pick" data-a="pickChara"${wears === undefined ? "" : ` title="${wears ? "Can wear a hat" : "No hat fits this model"}"`}><span class="wn">${esc(modelName)}</span>${wears ? "<em>Hats</em>" : ""}</button>`;
    const onHat = hat && (hat.head || hat.beret), hatName = hat ? (onHat ? this.hats.find((h) => h.itemId === onHat)?.label ?? "Hat" : "No hat") : this.hats.find((h) => h.itemId === (worn?.head || worn?.beret))?.label ?? (a.made ? "Default helmet" : "Recorded");
    // picking a model no hat fits drops the hat edit (lookPicker), so there is nothing to clear here
    const hats = wears === false ? `<button class="pick" disabled title="No hat in the game is made for this model's head"><span class="wn">No hat fits this model</span></button>` : `<button class="pick" data-a="pickHat"><span class="wn">${esc(hatName)}</span></button>`;
    const looks = [d.names, d.charas, d.hats].some((m) => m?.[id] !== undefined);
    const name = a.made ? a.name : nm.name === nm.recorded ? "" : nm.name;
    const focus = this.dofActor === id && this.dof.mode === 3;
    return `<div class="hd" style="display:flex;gap:6px;align-items:center"><span class="dot" style="background:${team.color}"></span><span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis">${esc(this.nameOf(id))}${this.actorMulti.length ? `<span class="hint" style="font-weight:400"> + ${this.actorMulti.length}</span>` : ""}</span><button class="ic ${focus ? "on" : ""}" data-a="focusActor" title="Keep in focus (depth of field)">${icon("focus")}</button></div>
      <div class="row"><label>Name</label><input name="sc-aname" maxlength="32" placeholder="${esc(nm.recorded)}" value="${esc(name)}" style="flex:1;min-width:0"></div>
      ${a.made ? `<div class="row"><label>Team</label><select name="sc-team" style="flex:1"><option value="0" ${a.team ? "" : "selected"}>Red</option><option value="1" ${a.team ? "selected" : ""}>Blue</option></select></div>` : ""}
      <div class="row"><label>Model</label>${model}</div>
      <div class="row"><label>Hat</label>${hats}</div>
      ${looks ? `<div class="row"><label></label>${btn("resetActor", "Reset look")}</div>` : ""}
      <div class="sect">Keys<span class="hint kt">${fmt(t)}</span></div>
      ${row("Position m", "x", AXES.map((c, i) => num(c, +s.pos[i].toFixed(2), 0.05).replace("<input", `<input title="${c.toUpperCase()}"`)).join(""))}
      ${row("Yaw, pitch °", "yaw", num("yaw", deg(s.yaw), 1).replace("<input", '<input title="Yaw"') + num("pitch", deg(s.pitch), 1).replace("<input", '<input title="Pitch" min="-89" max="89"'))}
      ${row("Health", "hp", num("hp", s.hp, 1).replace("<input", '<input min="0" max="100"'))}
      ${a.made ? "" : `<div class="row" title="A move at the playhead bends the recorded motion this far either side, fading out (proportional editing)"><label>Falloff</label><input name="sc-falloff" type="number" min="0" max="30" step="0.25" value="${this.falloff}" style="width:70px"><span class="hint">s</span></div>`}
      <div class="sect">Movement</div>
      <div class="row"><label>Walk to</label><select name="sc-pace" style="flex:1;min-width:0">${opt("walk", "Walk", this.walkPace === "walk")}${opt("run", "Run", this.walkPace === "run")}${opt("crouch", "Crouch walk", this.walkPace === "crouch")}</select><button data-a="walkTo" class="${this.walkTo ? "on" : ""}" title="Click the floor for each stop; Esc ends">${this.walkTo ? "Done" : "Place stops"}</button></div>
      ${victims.length ? `<div class="row"><label>Aim at</label><select name="sc-aim" style="flex:1;min-width:0">${victims.map((r) => opt(esc(r.id), r.name, r.id === choice["sc-aim"])).join("")}</select>${btn("aimAt", "Aim")}${btn("trackAim", "Track", "Keep aiming at them from the in to the out point")}</div>` : ""}
      ${victims.length ? `<div class="sect">Combat</div>
      <div class="row"><label>Target</label><select name="sc-victim" style="flex:1;min-width:0">${victims.map((r) => opt(esc(r.id), r.name, r.id === choice["sc-victim"])).join("")}</select><select name="sc-zone" style="width:72px">${[["head", "Head"], ["torso", "Body"], ["limb", "Limb"]].map(([v, l]) => opt(v, l, v === choice["sc-zone"])).join("")}</select></div>
      <div class="row"><label></label>${btn("addHit", "Hit")}${btn("addKill", "Kill")}<span><input type="checkbox" name="sc-hs" ${choice["sc-hs"] === "true" ? "checked" : ""}> Headshot</span></div>
      <div class="row"><label>Burst</label><input name="sc-burst" type="number" min="1" max="60" value="${this.burstN}" style="width:52px"><span><input type="checkbox" name="sc-bkill" ${this.burstKill ? "checked" : ""}> kills</span>${btn("burst", "Fire", "Shots at the weapon's fire rate from the playhead, each a hit on the target")}</div>
` : ""}
      <div class="sect">${this.dsKeys.length ? `Picked keys<span class="hint">${new Set(this.dsKeys.map((p) => p.o)).size}</span>` : `In / out range<span class="hint">${fmt(this.inPt)} – ${fmt(this.outPt)}</span>`}</div>
      <div class="row">${btn("simplify", "Decimate", "Thin the picked keys (none picked: the in / out range), each key row on its own: the fewest position and rotation keys within 10 cm and 1°, a health key only where it changes")}${btn("dropFloor", "To floor", "Put the picked position keys (none picked: every one in the in / out range) on the ground, and the path between them")}</div>`;
  }

  /** the bar over the viewport: camera mode, the watched player, the output size it frames */
  private drawSlate(): void {
    for (const b of this.root.querySelectorAll<HTMLElement>(".seg [data-a]")) b.classList.toggle("on", b.dataset.a === this.mode);
    const sel = this.root.querySelector<HTMLSelectElement>('[name="watch"]')!, roster = this.net.roster(), cur = this.host.game.observedId ?? "";
    const names = roster.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("");
    // rebuilt only when a name changes: a rebuild would close it open
    if (sel.dataset.v !== names) { sel.dataset.v = names; sel.innerHTML = names; }
    if (sel.value !== cur && roster.some((a) => a.id === cur)) sel.value = cur;
    const o = this.renderOpts, spec = `<span>${o.w} × ${o.h}</span><span>${o.fps} fps</span>`, el = this.root.querySelector<HTMLElement>(".spec")!;
    if (el.dataset.v !== spec) { el.dataset.v = spec; el.innerHTML = spec; }
  }

  // ---- demo editor ----
  /** [RECRIADO] the player under the cursor (nearest body the view ray hits); the watched one is skipped in first person */
  private actorAt(x: number, y: number): string | null {
    const g = this.host.game, r = this.host.renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), this.host.camera);
    let best: string | null = null, dist = Infinity;
    for (const [id, a] of g.remotes) {
      if (this.mode === "pov" && id === g.observedId) continue;
      const hit = ray.intersectObject(a.charVisual.root, true)[0];
      if (hit && hit.distance < dist) { dist = hit.distance; best = id; }
    }
    const ob = this.pathViz.visible ? this.objs.pick(ray) : null;
    if (ob && ob.d < dist) best = ob.id;
    if (best || this.tab !== "scene") return best;
    // a player with no body on screen (hidden there, or before it comes in): within 0.4 m of where it stands, feet to head
    const sc = this.net.scene, foot = new THREE.Vector3(), head = new THREE.Vector3(), on = new THREE.Vector3();
    let gap = 0.4 * 0.4;
    for (const a of sc.actors.values()) {
      if (g.remotes.has(a.id) || !a.keys.length || a.kind) continue;
      const p = sc.stateAt(a, this.time).pos;
      foot.set(p[0], p[1], p[2]); head.set(p[0], p[1] + 1.7, p[2]);
      const d = ray.ray.distanceSqToSegment(foot, head, undefined, on);
      if (d < gap) { gap = d; best = a.id; }
    }
    return best;
  }

  /** outline copies of the selected body's meshes, children of each one (same transform, same skeleton) */
  private setOutline(id: string | null): void {
    for (const o of this.outline) o.removeFromParent();
    this.outline = [];
    const root = this.bodyOf(id);
    const meshes: THREE.Mesh[] = [];
    // the group selected with it outlined too
    this.outlineRoots = [root, ...(id === this.actorSel ? this.actorMulti.map((x) => this.bodyOf(x)) : [])];
    for (const r of this.outlineRoots)
      r?.traverse((m) => { if (m instanceof THREE.Mesh) meshes.push(m); }); // collected first: adding children mid-traverse would visit them
    for (const m of meshes) {
      const o = m instanceof THREE.SkinnedMesh ? new THREE.SkinnedMesh(m.geometry, OUTLINE_MAT) : new THREE.Mesh(m.geometry, OUTLINE_MAT);
      if (o instanceof THREE.SkinnedMesh) o.bind((m as THREE.SkinnedMesh).skeleton, (m as THREE.SkinnedMesh).bindMatrix);
      o.frustumCulled = false; // a death clip carries the body out of the bind-pose bounds
      m.add(o);
      this.outline.push(o);
    }
  }

  // ---- looks ----
  /** the frame, through the depth of field when it is on; the first-person gun and the campath stay sharp on top */
  private draw(dt: number): void {
    const scene = this.host.game.scene;
    withMatricesDone(scene, renderPbShadows(this.host.renderer, scene, this.host.camera), () => this.drawViews(dt));
  }

  private drawViews(dt: number): void {
    const p = this.rendering ? "default" : this.preview;
    // a pass shows its file (the layers joined into it), the whole frame for the default one; a joined layer, itself alone
    const frame = p === "default" || (this.heads(p) && this.passOf(p) === "default");
    // the page's HUD always in the plain view; in a previewed file only where it holds the HUD. The passes composite their own (previewHud)
    const hudEl = document.getElementById("pbhud");
    if (hudEl && !this.rendering) hudEl.style.opacity = p === "default" || (frame && this.layersOf(p).includes("hud")) ? "" : "0";
    if (frame) { this.drawFrame(dt); return; }
    const f = this.passFrame();
    (this.passes ??= new Passes(this.host.renderer)).show(p, this.heads(p) ? f : { ...f, joined: [] }, () => this.drawFrame(dt));
    renderOnTop(this.host.renderer, [this.pathViz].filter((o) => o.visible), this.host.camera); // the campath stays editable over the preview
  }

  /** the default pass: the frame, through the depth of field when it is on (which also moves the focus) */
  private drawFrame(dt: number): void {
    const d = this.dof, l = this.looks.current, fx = aoOn(l);
    if (!d.mode && !fx) { this.host.render(); return; }
    this.post ??= new Post(this.host.renderer);
    // held while the player is gone
    if (d.mode === 3 || d.mode === 4) this.dofZ = (d.mode === 3 ? this.actorDepth(this.dofTarget()) : this.nearestDepth()) ?? this.dofZ;
    this.post.render(this.host.game.scene, this.host.camera, d.mode ? this.dofParams(dt) : null, [...this.host.camera.children, this.pathViz], fx ? l : null);
  }

  private focusUv(): THREE.Vector2 {
    const m = this.mouseXY;
    if (!m) return this.mouseUv;
    const r = this.host.renderer.domElement.getBoundingClientRect();
    return this.mouseUv.set(THREE.MathUtils.clamp((m.x - r.left) / r.width, 0, 1), THREE.MathUtils.clamp(1 - (m.y - r.top) / r.height, 0, 1));
  }

  private dofParams(dt: number): DofParams {
    const d = this.dof;
    return {
      focus: d.mode === 1 ? d.focus : this.dofZ, focusUv: d.mode === 2 ? this.focusUv() : null, focusLerp: 1 - Math.exp(-d.speed * dt),
      inFocus: d.inFocus, maxBlur: d.maxBlur / 100, near: d.near, far: d.far, angle: THREE.MathUtils.degToRad(d.angle), stretch: d.stretch,
    };
  }

  /** an arrow skip: SKIP s, stopping at the first death, dolly node or in / out point on the way */
  private skip(dir: 1 | -1): void {
    const t = this.time;
    // seek lands exactly on a stop, so a tiny eps steps off it; playing back, a stop passed in the last half second (real time) is
    // the one just landed on, and would catch every press
    const eps = this.playing && dir < 0 ? 0.5 * SPEEDS[this.speedIdx] : 1e-6;
    this.seek(this.nearestStop(dir, t, t + dir * SKIP, eps));
  }

  /** the first kill, node or in / out point after `t` in `dir`, before `to`; else `to` */
  private nearestStop(dir: 1 | -1, t: number, to: number, eps: number): number {
    for (const s of [...this.kills, ...this.path.keys.map((k) => k.t), this.inPt, this.outPt]) {
      if (dir > 0 ? s > t + eps && s < to : s < t - eps && s > to) to = s;
    }
    return to;
  }

  /** held steps are rough (an exact seek costs ~75 ms); endHold lands the last one exactly, as a timeline drag */
  private step(dir: 1 | -1, exact = true): void {
    this.playing = false;
    const t = this.time, eps = 1e-6;
    let to = dir > 0 ? this.net.demo.dur : 0;
    const sel = this.selActor(), keys = sel ? sel.keys.map((k) => k.t) : this.keyTimes;
    for (const x of keys) {
      if (dir > 0 && x > t + eps) { to = x; break; }
      if (dir < 0) { if (x < t - eps) to = x; else break; }
    }
    to = this.nearestStop(dir, t, to, eps); // a kill, node or in / out point between two keys is a step of its own
    if (to === t) return;
    if (exact) this.seek(to);
    else if (to > t && to - t <= WARM) this.replay(to); // playing on keeps the arms' clips running while held
    else this.seek(to, false);
  }

  /** a Ctrl + arrow press: one step now, more from frame() at STEP_RATE while it is held */
  private holdStep(dir: 1 | -1): void {
    this.endHold();
    this.step(dir);
    this.stepHold = { dir, next: performance.now() + STEP_DELAY, rough: false };
  }

  private endHold(): void {
    if (this.stepHold?.rough) this.seek(this.time);
    this.stepHold = null;
  }

  private stepHeld(): void {
    const s = this.stepHold!, h = this.held;
    if (!h.has(s.dir > 0 ? "ArrowRight" : "ArrowLeft") || !(h.has("ControlLeft") || h.has("ControlRight"))) { this.endHold(); return; }
    const now = performance.now();
    s.next = Math.max(s.next, now - 100); // a stalled frame does not owe a burst of steps
    for (; s.next <= now; s.next += 1000 / STEP_RATE) {
      this.step(s.dir, false);
      s.rough = true;
    }
  }

  /** this frame, split for the passes */
  /** `hud`: this frame's HUD capture; none given = the last one for the preview, when it shows the HUD */
  private passFrame(hud: THREE.Texture | null = this.previewHud()): PassFrame {
    const cam = this.host.camera;
    const dof: PassFrame["dof"] = this.dof.mode ? (color, depth, target, matte) => this.post?.blur(color, depth, cam, this.dofParams(0), target, matte) : null;
    // the edit outline writes depth: it would show in the depth and normals
    return { scene: this.host.game.scene, camera: cam, players: this.players(), viewmodel: cam.children, editor: [this.pathViz, ...this.outline], depthRange: this.renderOpts.depthRange, alpha: this.alphaFormat(), joined: this.renderOpts.joined, dof, hud: this.mode === "pov" ? hud : null, hudKey: hudKeyNow() };
  }

  private previewHud(): THREE.Texture | null {
    const root = document.getElementById("pbhud");
    if (!root || this.mode !== "pov" || !(this.heads(this.preview) ? this.layersOf(this.preview) : [this.preview]).includes("hud")) return null;
    const size = this.host.renderer.getDrawingBufferSize(new THREE.Vector2());
    return this.hudCap.latest(root, size.x, size.y);
  }

  /** the ProRes 4444 profiles carry an alpha plane */
  private alphaFormat(): boolean {
    return this.renderOpts.codec.startsWith("prores4444");
  }

  /** the player models in the scene (alive or ragdolled) */
  private players(): THREE.Object3D[] {
    return [...this.host.game.actors()].flatMap((a) => (a.visualRoot?.parent ? [a.visualRoot] : []));
  }

  /** the focused player: the one picked, else the watched one */
  private dofTarget(): string | null {
    return this.dofActor ?? this.host.game.observedId;
  }

  /** [RECRIADO] view depth of the closest player's chest, in frame or not (picked by distance); not the one the first-person view looks through */
  private nearestDepth(): number | null {
    const g = this.host.game, cam = this.host.camera.getWorldPosition(new THREE.Vector3()), p = new THREE.Vector3();
    let best: string | null = null, bestD = Infinity;
    for (const [id, r] of g.remotes) {
      const v = r.charVisual;
      if (!v || (this.mode === "pov" && id === g.observedId) || !r.visualRoot.parent || !r.visualRoot.visible) continue;
      const d = (v.boneWorld("Spine3", p) ?? v.root.getWorldPosition(p).add(new THREE.Vector3(0, 1.2, 0))).distanceTo(cam);
      if (d < bestD) { bestD = d; best = id; }
    }
    return this.actorDepth(best);
  }

  /** view distance to a player's chest (Spine3), alive or ragdolled */
  private actorDepth(id: string | null): number | null {
    const v = id ? this.host.game.remotes.get(id)?.charVisual : null;
    if (!v) return null;
    const p = v.boneWorld("Spine3", new THREE.Vector3()) ?? v.root.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 1.2, 0));
    this.host.camera.updateMatrixWorld(); // this frame's pose, not the last render's
    return Math.max(0.05, -p.applyMatrix4(this.host.camera.matrixWorldInverse).z);
  }

  private async fetchLooks(): Promise<void> {
    this.lookNames = []; // one fetch at a time
    [this.lookNames, this.skyNames] = await Promise.all([listLooks().catch(() => []), listSkies()]);
    if (this.tab === "visuals") this.drawSide();
  }

  private pickedLook(): string {
    return this.root.querySelector<HTMLSelectElement>('[name="looksel"]')?.value ?? "";
  }

  private async loadLook(): Promise<void> {
    const n = this.pickedLook();
    if (!n) return;
    try {
      const { look, dof } = await readLook(n, this.looks.current, this.dof);
      this.looks.set(look);
      this.dof = dof;
      this.lookName = n;
      this.drawSide();
      this.toast(`Look "${n}" loaded`);
    } catch (e) {
      this.toast(`Could not load: ${String(e)}`, 5000);
    }
  }

  private async saveLook(): Promise<void> {
    // the dev server takes one plain file name
    const n = this.lookName.trim().replace(/[^\w.-]/g, "_").replace(/^[.-]+/, "").slice(0, 100);
    if (!n) { this.toast("Name the look first"); return; }
    if (this.lookNames?.includes(n) && !window.confirm(`Replace the look "${n}"?`)) return;
    try {
      await writeLook(n, this.looks.current, this.dof);
      this.lookName = n;
      this.lookNames = null;
      this.drawSide();
      this.toast(`Look "${n}" saved`);
    } catch (e) {
      this.toast(`Could not save: ${String(e)}`, 5000);
    }
  }

  private async deleteLook(): Promise<void> {
    const n = this.pickedLook();
    if (!n || !window.confirm(`Delete the look "${n}"?`)) return;
    if (!(await deleteLook(n))) { this.toast("Could not delete"); return; }
    if (this.lookName === n) this.lookName = "";
    this.lookNames = null;
    this.drawSide();
  }

  private setDirty(v: boolean): void {
    this.dirty = v;
    this.showSave();
    if (this.tab === "scene") this.drawSide(); // the list's edit markers
  }

  /** scene or player edits, or camera work, not in the file yet */
  private unsaved(): boolean { return this.dirty || JSON.stringify(this.stage()) !== this.openState; }
  /** what leaving the theater throws away: unsaved changes, or a campath (it is never saved) */
  private losing(): boolean { return this.unsaved() || this.path.keys.length > 0; }
  private showSave(): void {
    const v = this.unsaved();
    for (const a of ["save", "discard"]) { const el = this.root.querySelector<HTMLElement>(`[data-a="${a}"]`); if (el) el.style.display = v ? "" : "none"; }
  }

  /** back to the edits last saved, as one undo step: each edit set back through DemoNet, then the seek replays the bodies with them */
  private discard(): void {
    const d = this.net.demo, sc = this.net.scene;
    // every actor on either side: those only the save has come back from nothing on undo
    const s = { ...this.snapNow([...sc.actors.keys()], "Discard"), stage: JSON.stringify(this.stage()) };
    this.setEdits(this.savedEdits);
    // the scene as the file holds it (the demo's records are the last save's)
    sc.load(d.recs, d.actors, this.savedLen);
    for (const id of sc.actors.keys()) if (!s.actors.some(([x]) => x === id)) s.actors.push([id, null]);
    ({ track: this.camTrack, markers: this.markers } = JSON.parse(this.openState) as { track: string | null; markers: Marker[] });
    this.undoStack.push(s);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    // the picks first, so the redraws draw none that is gone (a key's order number is reused by the file's)
    this.actorMulti = this.actorMulti.filter((x) => sc.actors.has(x));
    this.keySel = []; this.dsKeys = []; this.dsBlocks = [];
    if (this.actorSel && !sc.actors.has(this.actorSel)) { this.actorSel = null; this.setOutline(null); }
    this.sceneChanged();
    this.setDirty(false);
    this.toast("Changes discarded (Ctrl+Z brings them back)");
  }

  /** the dock pulled up by `pull` px and the side panel `side` px wide, kept inside the window (the viewport keeps a third of it) */
  private sizePanels(pull: number, side: number): void {
    const z = this.uiZoom || 1, H = innerHeight / z, W = innerWidth / z;
    this.dockPull = Math.round(Math.max(0, Math.min(pull, H * 0.5)));
    this.sideW = Math.round(Math.max(240, Math.min(side, W * 0.45)));
    this.root.style.setProperty("--side-w", `${this.sideW}px`);
    this.ge.style.height = `${150 + this.dockPull}px`;
    this.dsSig = ""; this.gSig = "";
    this.drawDope(); this.drawGraph();
    try { localStorage.setItem(SIZE_KEY, JSON.stringify({ pull: this.dockPull, side: this.sideW })); } catch { /* private mode: this session only */ }
  }

  /** the dock's top edge and the side panel's left edge drag (Blender's area edges); a double-click puts one back */
  private wireGrips(): void {
    const sig = { signal: this.ac.signal };
    for (const el of this.root.querySelectorAll<HTMLElement>(".grip")) {
      const dock = el.classList.contains("h");
      el.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const z = this.uiZoom || 1, x0 = e.clientX, y0 = e.clientY, pull0 = this.dockPull, side0 = this.sideW;
        el.classList.add("on");
        const move = (m: MouseEvent) => (dock ? this.sizePanels(pull0 + (y0 - m.clientY) / z, side0) : this.sizePanels(pull0, side0 + (x0 - m.clientX) / z));
        const up = () => { el.classList.remove("on"); removeEventListener("mousemove", move); removeEventListener("mouseup", up); };
        addEventListener("mousemove", move, sig);
        addEventListener("mouseup", up, sig);
      }, sig);
      el.addEventListener("dblclick", () => (dock ? this.sizePanels(0, this.sideW) : this.sizePanels(this.dockPull, SIDE_W)), sig);
    }
  }

  private setZoom(z: number): void {
    this.uiZoom = z;
    this.root.style.setProperty("--ui-zoom", String(z));
    this.root.querySelector('[data-a="zoomReset"]')!.textContent = `${Math.round(z * 100)}%`;
    try { localStorage.setItem(ZOOM_KEY, String(z)); } catch { /* private mode: this session only */ }
  }

  private async save(): Promise<void> {
    try {
      // everything this save writes, taken now: the demo itself takes it only once the file is written (Discard goes back to the last file)
      const d = this.net.demo, file = this.net.snapshot(), stage = JSON.stringify(this.stage()), ver = this.sceneVer, len = this.net.scene.len;
      const st = this.camTrack || this.markers.length ? { ...(this.camTrack ? { track: this.camTrack } : {}), ...(this.markers.length ? { markers: this.markers } : {}) } : undefined;
      const out: Demo = { ...d, ...file, stage: st };
      const edits = demoEdits(out); // what this save writes, not an edit made while it runs
      await saveDemo(out);
      Object.assign(d, file, { stage: st });
      this.savedEdits = edits;
      this.savedLen = len;
      this.openState = stage;
      this.saves++;
      this.setDirty(demoEdits(d) !== edits || this.sceneVer !== ver);
      this.toast("Demo saved");
    } catch (e) {
      this.toast(`Could not save: ${String(e)}`, 5000);
    }
  }

  private toastT = 0;
  private toast(text: string, ms = 1500): void {
    let el = this.root.querySelector<HTMLElement>(".mvm-toast");
    if (!el) { el = document.createElement("div"); el.className = "p mvm-toast"; this.root.appendChild(el); }
    el.textContent = text;
    el.style.display = "";
    clearTimeout(this.toastT);
    if (ms) this.toastT = window.setTimeout(() => { el!.style.display = "none"; }, ms);
  }

  dispose(): void {
    this.setOutline(null);
    this.objs.dispose();
    this.looks.dispose();
    this.post?.dispose();
    this.passes?.dispose();
    this.hudCap.dispose();
    this.closeMenu();
    disposeDeathPreview();
    for (const k of ["opacity", "inset", "width", "height", "transform-origin", "transform"]) document.getElementById("pbhud")?.style.removeProperty(k);
    this.cancelRender = true;
    this.ac.abort();
    this.slotSeen.disconnect();
    this.root.remove();
    document.body.classList.remove("mvm-on");
    if (this.appStyle === null) this.app.removeAttribute("style"); else this.app.setAttribute("style", this.appStyle);
    this.pathViz.removeFromParent();
    // r169 TransformControls.dispose() calls this.traverse, which a Controls lacks: unhook it and free the helper here
    this.gizmo.disconnect();
    this.gizmo.getHelper().removeFromParent();
    this.gizmo.getHelper().traverse((o) => { (o as THREE.Mesh).geometry?.dispose(); ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose(); });
    disposeViz(this.pathViz);
    for (const m of this.labelMats.values()) { m.map?.dispose(); m.dispose(); }
  }
}

/** the theater's searchable list (weapons, models, hats) as menu markup: titled sections, a filter button per `chip` section;
 * its [data-cm] buttons run `items` by index. `icon` = the box (px) the rows' item icons are drawn in */
function pickerHtml(noun: string, sections: PickSection[], icon?: [number, number]): { items: MenuItem[]; html: string } {
  const items: MenuItem[] = [], chips = sections.filter((x) => x.chip);
  const row = (r: PickRow, g: string): string => {
    items.push({ label: r.label, run: r.run });
    const box = icon ? `<span class="wbox" style="width:${icon[0]}px;height:${icon[1]}px">${r.icon ? `<i data-id="${r.icon}"></i>` : ""}</span>` : "";
    return `<button data-cm="${items.length - 1}" data-g="${esc(g)}" data-n="${esc(`${r.label} ${r.tag ?? ""}`.toLowerCase())}"${r.badge ? ` data-anim="1"` : ""} class="${r.on ? "on" : ""}"${r.title ? ` title="${esc(r.title)}"` : ""}>${box}<span class="wn">${esc(r.label)}</span>${r.badge ? `<b class="wbadge">${esc(r.badge)}</b>` : ""}${r.tag ? `<em>${esc(r.tag)}</em>` : ""}</button>`;
  };
  const list = sections.map((x) => (x.rows.length ? `${x.title ? `<h6 data-h="${esc(x.key)}">${esc(x.title)}</h6>` : ""}${x.rows.map((r) => row(r, x.key)).join("")}` : "")).join("");
  return { items, html: `<div class="wpick"><input class="wq" type="search" placeholder="Search ${chips.reduce((n, x) => n + x.rows.length, 0)} ${noun}" spellcheck="false" autocomplete="off">` +
    (chips.length > 1 ? `<div class="wcat"><button data-wg="" class="on">All</button>${chips.filter((x) => x.rows.length).map((x) => `<button data-wg="${esc(x.key)}">${esc(x.title)}</button>`).join("")}</div>` : "") +
    `<div class="wlist">${list}</div></div>` };
}

/** a pickerHtml list once shown (`el` = its .wpick): search, filter chips, arrow keys and Enter, Escape = `close`; icons painted once the atlas loads */
function wirePicker(el: HTMLElement, close: () => void, icon?: [number, number]): void {
  const q = el.querySelector<HTMLInputElement>(".wq")!;
  const rows = [...el.querySelectorAll<HTMLElement>("[data-cm]")], heads = [...el.querySelectorAll<HTMLElement>("h6[data-h]")];
  let g = "", act = -1;
  const shown = () => rows.filter((r) => !r.hidden);
  const mark = (i: number) => {
    const s = shown();
    for (const r of rows) r.classList.remove("act");
    act = Math.max(0, Math.min(i, s.length - 1));
    s[act]?.classList.add("act"); s[act]?.scrollIntoView({ block: "nearest" });
  };
  const filter = () => {
    const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    const anim = (r: HTMLElement, w: string) => !!r.dataset.anim && w.length >= 4 && "animated".startsWith(w); // "anim" lists badged rows
    for (const r of rows) r.hidden = (!!g && r.dataset.g !== g) || !words.every((w) => r.dataset.n!.includes(w) || anim(r, w));
    for (const h of heads) h.hidden = !rows.some((r) => !r.hidden && r.dataset.g === h.dataset.h);
    mark(0);
  };
  q.addEventListener("input", filter);
  q.addEventListener("keydown", (k) => {
    if (k.key === "ArrowDown" || k.key === "ArrowUp") { k.preventDefault(); mark(act + (k.key === "ArrowDown" ? 1 : -1)); }
    else if (k.key === "Enter") { k.preventDefault(); shown()[Math.max(0, act)]?.click(); }
    else if (k.key === "Escape") close();
  });
  el.querySelector(".wcat")?.addEventListener("click", (c) => {
    const b = (c.target as HTMLElement).closest<HTMLElement>("[data-wg]");
    if (!b) return;
    g = b.dataset.wg!;
    for (const x of el.querySelectorAll(".wcat button")) x.classList.toggle("on", x === b);
    filter(); q.focus();
  });
  q.focus();
  el.querySelector<HTMLElement>(".wlist button.on")?.scrollIntoView({ block: "center" });
  if (icon) void loadCrossIcons().then(() => { for (const i of el.querySelectorAll<HTMLElement>("i[data-id]")) { const r = iconOf(+i.dataset.id!); if (r) paintRect(i, r, icon[0], icon[1]); } });
}

const SORT_KEY = "mvm.demoSort";
const DEMO_SORTS = [["new", "Date modified"], ["played", "Recently played"], ["name", "Name"], ["map", "Map"], ["size", "Size"]] as const;
/** when each demo was last opened in the theater (this browser's own record): name -> ms */
const PLAYED_KEY = "mvm.demoPlayed";
function playedTimes(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(PLAYED_KEY) ?? "{}") as Record<string, number>; } catch { return {}; }
}
function setPlayed(edit: (m: Record<string, number>) => void): void {
  const m = playedTimes();
  edit(m);
  try { localStorage.setItem(PLAYED_KEY, JSON.stringify(m)); } catch { /* private mode: not kept */ }
}

/** the first life's weapon per slot; index = weapons.json slot - 1 (WeaponChoices slot) */
const LOADOUT_SLOTS = [["primary", "Primary"], ["secondary", "Secondary"], ["melee", "Melee"], ["grenade", "Grenade"], ["special", "Special"]] as const;
export type LoadoutSlot = (typeof LOADOUT_SLOTS)[number][0];

/** [RECRIADO] an offline match with bots started from the demo browser: played, recorded as a demo like any match, then back to the
 * browser. `allies` / `enemies`: bots on the player's team / the other. `loadout`: the slots picked; the others keep the match default. `chara`: the model played (itemId), else the match default */
export interface BotMatch { map: string; allies: number; enemies: number; botSkill: number; loadout: Partial<Record<LoadoutSlot, number>>; chara?: number }
/** this page's last bot match: the menu opens on it again */
let lastBotMatch: BotMatch | null = null;

/** cross-hud/index.json Tab minimaps, keyed by stage name */
type Minimaps = Record<string, { png?: string; w: number; content?: { x: number; y: number; w: number; h: number } } | undefined>;
const minimaps = (): Promise<Minimaps> => jsonOnce<{ minimaps?: Minimaps }>("/assets/ui/cross-hud/index.json").then((j) => j.minimaps ?? {}, () => ({}));

/** a MAP_SHAPE-sized picture of a map as CSS: its lobby art (Stage.pef _UIShapeIndex), else its Tab minimap fitted in (a mod's
 * map has no lobby art), else none */
function mapPicture(id: string, mm: Minimaps): string {
  const pack = (mapIndexEntry(id)?.pack ?? id).toLowerCase(), shape = STAGE_SHAPE[pack];
  if (shape !== undefined) {
    const { tex, u, v } = mapShapeCell(shape);
    return `background:url(${assetUrl(`/assets/ui/cross/atlas/${MAP_SHAPE.atlas(tex)}.png`)}) -${u}px -${v}px`;
  }
  const m = mm[Object.keys(mm).find((k) => k.toLowerCase() === pack) ?? ""], c = m?.content;
  if (!m?.png || !c) return "";
  const k = Math.min(MAP_SHAPE.w / c.w, MAP_SHAPE.h / c.h);
  return `background:url(${assetUrl(`/assets/ui/cross-hud/${m.png}`)}) ${(MAP_SHAPE.w - c.w * k) / 2 - c.x * k}px ${(MAP_SHAPE.h - c.h * k) / 2 - c.y * k}px / ${m.w * k}px auto no-repeat`;
}

/** the theater's menu: resolves with the picked demo or a bot match */
export function pickDemo(): Promise<string | BotMatch> {
  return new Promise((done) => {
    ensureCss();
    const root = document.createElement("div");
    root.id = "mvm";
    root.innerHTML = `<div class="p" style="position:absolute;left:50%;top:8%;transform:translateX(-50%);width:min(760px,94vw);max-height:84%;display:flex;flex-direction:column">
      <div class="row" style="padding:10px 12px;border-bottom:1px solid #333"><b style="flex:1;font-size:14px">Theater · demos</b><button data-a="bots" title="Play an offline match with bots, mods included. It is recorded as a demo">Bot match</button><button data-a="new" class="on" title="An empty scene on a map, to animate from scratch">New scene</button><button data-a="settings">Settings</button><button data-a="mods" title="Pick the mods the theater loads over Point Blank Cross">Mods</button></div>
      <div class="row dl" style="padding:8px 12px 0"><input class="search" placeholder="Search by name, map or player" style="flex:1"><select class="sort" title="Sort the demos">${DEMO_SORTS.map(([k, label]) => `<option value="${k}">${label}</option>`).join("")}</select></div>
      <div class="body list"><div class="hint">Loading…</div></div>
      <div class="hint dl" style="padding:0 12px 8px">Right-click a demo to rename or delete it.</div></div>
      <div class="p cmenu" hidden></div>
      <div class="p menu" style="position:fixed;display:none;flex-direction:column;padding:3px;min-width:110px">
        <button data-a="rename" style="border:0;text-align:left">Rename</button><button data-a="delete" style="border:0;text-align:left">Delete</button></div>`;
    document.body.appendChild(root);
    const list = root.querySelector(".body")!, search = root.querySelector<HTMLInputElement>(".search")!, menu = root.querySelector<HTMLElement>(".menu")!;
    const sort = root.querySelector<HTMLSelectElement>(".sort")!;
    try { const v = localStorage.getItem(SORT_KEY); if (v && DEMO_SORTS.some(([k]) => k === v)) sort.value = v; } catch { /* no storage: newest first */ }
    let demos: DemoListing[] = [], target = "", mm: Minimaps = {}, bot: BotMatch | null = null, wc: WeaponChoices | null = null;
    let charas: CharaChoice[] = [], familyOf: HatChoices["familyOf"] = {};
    // the open view (demo list, bot match, new scene): an async view checks it after its await, so a later click wins
    let view = 0;
    const infos = new Map<string, DemoInfo | null>();
    // the loadout picker: the theater's weapon list (pickerHtml) in this page's own menu
    const cm = root.querySelector<HTMLElement>(".cmenu")!;
    let cmItems: MenuItem[] = [];
    const closeCm = () => { cm.hidden = true; cmItems = []; };
    cm.addEventListener("click", (e) => {
      const it = cmItems[+((e.target as HTMLElement).closest<HTMLElement>("[data-cm]")?.dataset.cm ?? -1)];
      if (typeof it === "object") { closeCm(); it.run(); }
    });
    cm.addEventListener("keydown", (k) => k.stopPropagation());
    // a rebuild between a press and its release swallows the click: a reorder waits for the release
    let held = false, stale = false;
    const up = () => { held = false; if (stale) { stale = false; setTimeout(() => { if (!root.classList.contains("form")) draw(); }); } }; // after the click lands; not over a form
    document.addEventListener("pointerup", up);
    const finish = (v: string | BotMatch) => {
      if (typeof v === "string") setPlayed((m) => { m[v] = Date.now(); });
      document.removeEventListener("pointerup", up);
      root.remove();
      done(v);
    };
    const mapLabel = (id: string) => mapIndexEntry(id)?.name ?? id;
    const mapOptions = () => [...AVAILABLE_MAPS].sort((x, y) => mapLabel(x).localeCompare(mapLabel(y)))
      .map((m) => `<option value="${esc(m)}">${esc(mapLabel(m))}</option>`).join("");
    const draw = () => {
      view++;
      root.classList.remove("form");
      bot = null;
      const q = search.value.trim().toLowerCase();
      const shown = demos.filter((d) => {
        const i = infos.get(d.name);
        return [d.name, i && mapLabel(i.map), i?.map, ...(i?.players.map((p) => p.name) ?? [])].some((s) => s?.toLowerCase().includes(q));
      });
      // a demo never opened goes after the played ones, and one not read yet after the others on its map; ties newest first
      const by = sort.value, played = by === "played" ? playedTimes() : {}, map = (d: DemoListing) => { const i = infos.get(d.name); return i ? mapLabel(i.map) : "\uffff"; };
      shown.sort((a, b) => (by === "played" ? (played[b.name] ?? 0) - (played[a.name] ?? 0) : by === "name" ? a.name.localeCompare(b.name, undefined, { numeric: true })
        : by === "map" ? map(a).localeCompare(map(b)) : by === "size" ? b.size - a.size : 0) || b.mtime - a.mtime);
      list.innerHTML = shown.length
        ? shown.map((d) => demoRow(d, infos.get(d.name), mapLabel, mm)).join("")
        : `<div class="hint">${demos.length ? "No demo matches." : "No demos yet. Every match you play is recorded to point-blank-webport/mvm/demos."}</div>`;
    };
    // the rows show at once; each fills in as the dev server reads its file, a few at a time
    const fill = async (names: string[]) => {
      const next = async (): Promise<void> => {
        const n = names.shift();
        if (n === undefined || !root.isConnected) return;
        infos.set(n, await demoInfo(n).catch(() => null));
        // only the arriving row: rebuilding the list between a press and its release swallows the click
        const row = list.querySelector(`[data-demo="${window.CSS.escape(n)}"]`);
        if (root.classList.contains("form")) { /* a form is open: the list redraws when it comes back */ }
        else if (search.value.trim() || sort.value === "map") { if (held) stale = true; else draw(); } // the row may move
        else if (row) row.outerHTML = demoRow(demos.find((d) => d.name === n)!, infos.get(n), mapLabel, mm);
        return next();
      };
      await Promise.all([next(), next(), next()]);
    };
    const load = () => Promise.all([listDemos(), minimaps()]).then(([ds, m]) => {
      demos = ds;
      mm = m;
      draw();
      void fill(ds.map((d) => d.name).filter((n) => !infos.has(n)));
    }).catch((e) => { list.innerHTML = `<div class="hint">Could not list demos: ${esc(String(e))}</div>`; });
    list.addEventListener("pointerdown", () => { held = true; });
    list.addEventListener("dblclick", (e) => { if (bot && (e.target as HTMLElement).closest("[data-map]")) playBots(); });
    search.addEventListener("input", draw);
    sort.addEventListener("change", () => {
      try { localStorage.setItem(SORT_KEY, sort.value); } catch { /* private mode: this session only */ }
      draw();
    });
    for (const el of [search, sort]) el.addEventListener("keydown", (e) => e.stopPropagation()); // the page's own keys stay out of the search
    const playBots = () => {
      if (!bot) return;
      bot.allies = botStep("ballies", 0);
      bot.enemies = botStep("benemies", 0);
      bot.botSkill = +list.querySelector<HTMLInputElement>('[name="bskill"]')!.value;
      lastBotMatch = structuredClone(bot);
      finish(bot);
    };
    /** a bot count input's value moved by `d`, kept in its min / max, and written back */
    const botStep = (name: string, d: number) => {
      const n = list.querySelector<HTMLInputElement>(`[name="${name}"]`)!, v = Math.max(+n.min, Math.min(+n.max, (Math.round(+n.value) || 0) + d));
      n.value = String(v);
      return v;
    };
    const paintBot = () => {
      if (!bot || !wc) return;
      for (const t of list.querySelectorAll<HTMLElement>("[data-map]")) t.classList.toggle("on", t.dataset.map === bot.map);
      list.querySelector(".bmsel")!.textContent = mapLabel(bot.map);
      list.querySelector(".bmsk")!.textContent = `${Math.round(bot.botSkill * 100)}%`;
      const cb = list.querySelector<HTMLElement>("[data-chara]")!, c = charas.find((x) => x.itemId === bot!.chara);
      cb.classList.toggle("set", !!c);
      cb.querySelector(".wn")!.textContent = c?.label ?? "Match default";
      const ci = cb.querySelector<HTMLElement>("i")!;
      ci.removeAttribute("style");
      if (c) void loadCrossIcons().then(() => { const r = iconOf(c.itemId); if (r && bot?.chara === c.itemId) paintRect(ci, r, ...CHARA_ICON); });
      for (const b of list.querySelectorAll<HTMLElement>("[data-slot]")) {
        const id = bot.loadout[b.dataset.slot as LoadoutSlot], i = b.querySelector<HTMLElement>("i")!;
        b.classList.toggle("set", id !== undefined);
        b.querySelector(".wn")!.textContent = id === undefined ? "Match default" : wc.names.get(id) ?? String(id);
        i.removeAttribute("style");
        if (id !== undefined) void loadCrossIcons().then(() => { const r = iconOf(id); if (r && bot?.loadout[b.dataset.slot as LoadoutSlot] === id) paintRect(i, r, 60, 20); });
      }
    };
    const showBots = async () => {
      const v = ++view;
      root.classList.add("form");
      bot = null;
      list.innerHTML = `<div class="hint">Loading the weapon and model lists…</div>`;
      let lists: [WeaponChoices, CharaChoice[], Awaited<ReturnType<typeof hatChoices>>];
      try { lists = await Promise.all([weaponChoices(), charaChoices(), hatChoices()]); }
      catch { if (v === view) list.innerHTML = `<div class="hint">The weapon or model list did not load. Check the dev server, then try again.</div>`; return; }
      if (v !== view || !root.isConnected) return; // another view was opened, or the browser closed, while the lists loaded
      [wc, charas, { familyOf }] = lists;
      const maps = [...AVAILABLE_MAPS].sort((x, y) => mapLabel(x).localeCompare(mapLabel(y)));
      bot = lastBotMatch ? structuredClone(lastBotMatch) : { map: maps[0], allies: 1, enemies: 4, botSkill: 0.1, loadout: {} };
      if (!maps.includes(bot.map)) bot.map = maps[0];
      // a pick of an earlier menu that this page's lists no longer have (a mod removed since) goes back to the match default
      if (bot.chara !== undefined && !charas.some((c) => c.itemId === bot!.chara)) delete bot.chara;
      for (const [k, id] of Object.entries(bot.loadout) as [LoadoutSlot, number][]) if (!wc.names.has(id)) delete bot.loadout[k];
      list.innerHTML = `<div class="bm">
        <div class="bmhead"><b>Bot match</b><span class="hint">${maps.length} maps</span><span class="grow"></span><input class="bmq" type="search" placeholder="Search maps" spellcheck="false" autocomplete="off"></div>
        <div class="bmgrid">${maps.map((id) => `<button class="bmt" data-map="${esc(id)}" title="${esc(mapLabel(id))}"><i style="${mapPicture(id, mm)}"></i><span>${esc(mapLabel(id))}</span></button>`).join("")}</div>
        <div class="bmload"><button class="bms" data-chara title="Character: the model you play as"><small>Character</small><span class="wbox" style="width:${CHARA_ICON[0]}px;height:${CHARA_ICON[1]}px"><i></i></span><span class="wn"></span></button>${LOADOUT_SLOTS.map(([k, t]) => `<button class="bms" data-slot="${k}" title="${t}: pick the weapon you spawn with"><small>${t}</small><span class="wbox"><i></i></span><span class="wn"></span></button>`).join("")}</div>
        <div class="bmbar"><b class="bmsel"></b><span class="grow"></span>
          ${([["ballies", "Allies", "allied bots", 0, MAX_BOT_ALLIES, bot.allies], ["benemies", "Enemies", "enemy bots", 0, MAX_BOT_ENEMIES, bot.enemies]] as const).map(([n, t, what, lo, hi, v]) =>
            `<label for="bm-${n}" title="Bots on ${n === "ballies" ? "your" : "the other"} team">${t}</label><span class="bmstep"><button data-a="botsDec" data-n="${n}" aria-label="Fewer ${what}">−</button><input id="bm-${n}" name="${n}" type="number" min="${lo}" max="${hi}" value="${v}"><button data-a="botsInc" data-n="${n}" aria-label="More ${what}">+</button></span>`).join("")}
          <label for="bm-k">Skill</label><input id="bm-k" name="bskill" type="range" min="0.1" max="1" step="0.05" value="${bot.botSkill}"><output class="bmsk"></output>
          <button data-a="cancelNew">Cancel</button><button data-a="playBots" class="on">Play</button></div>
        <div class="hint">The match is saved as a demo; leave it to come back here.</div></div>`;
      for (const el of list.querySelectorAll("input")) el.addEventListener("keydown", (k) => k.stopPropagation());
      const q = list.querySelector<HTMLInputElement>(".bmq")!;
      q.addEventListener("input", () => {
        const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
        for (const t of list.querySelectorAll<HTMLElement>("[data-map]")) t.hidden = !words.every((w) => `${t.dataset.map} ${t.title}`.toLowerCase().includes(w));
      });
      list.querySelector('[name="bskill"]')!.addEventListener("input", (e) => { bot!.botSkill = +(e.target as HTMLInputElement).value; paintBot(); });
      paintBot();
      list.querySelector<HTMLElement>(".bmt.on")?.scrollIntoView({ block: "nearest" });
      q.focus();
    };
    /** the theater's weapon picker for one loadout slot, under its button */
    const pickSlot = (b: HTMLElement) => {
      if (!bot || !wc) return;
      const k = b.dataset.slot as LoadoutSlot, i = LOADOUT_SLOTS.findIndex(([s]) => s === k), cur = bot.loadout[k], set = (id: number | undefined) => {
        if (!bot) return;
        if (id === undefined) delete bot.loadout[k]; else bot.loadout[k] = id;
        paintBot();
      };
      const groups = new Map<string, PickRow[]>();
      for (const w of wc.list.filter((x) => x.slot === i)) {
        const g = wc.db.def(w.itemId)?.className ?? "Other";
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g)!.push({ label: w.label, on: w.itemId === cur, icon: w.itemId, run: () => set(w.itemId) });
      }
      openCm(b, `${LOADOUT_SLOTS[i][1].toLowerCase()} weapons`, [{ key: "", title: "", rows: [{ label: "Match default", on: cur === undefined, run: () => set(undefined) }] },
        ...[...groups].sort(([x], [y]) => x.localeCompare(y)).map(([g, rows]) => ({ key: g, title: g, rows, chip: true }))], [60, 20]);
    };
    /** the theater's model picker for the played character, under its button */
    const pickChara = (b: HTMLElement) => {
      if (!bot) return;
      const cur = bot.chara, set = (id: number | undefined) => { if (bot) { bot.chara = id; paintBot(); } };
      openCm(b, "models", [{ key: "", title: "", rows: [{ label: "Match default", on: cur === undefined, run: () => set(undefined) }] },
        ...modelSections(charas, familyOf, (c) => ({ label: c.label, on: c.itemId === cur, icon: c.itemId, run: () => set(c.itemId) }))], CHARA_ICON);
    };
    /** a picker (pickerHtml) in this page's menu, above `b`: the loadout row sits low in the dialog */
    const openCm = (b: HTMLElement, noun: string, sections: PickSection[], icon?: [number, number]) => {
      const { items, html } = pickerHtml(noun, sections, icon);
      cmItems = items;
      cm.innerHTML = html;
      cm.hidden = false;
      const r = b.getBoundingClientRect();
      cm.style.left = `${Math.max(0, Math.min(r.left, window.innerWidth - cm.offsetWidth))}px`;
      cm.style.top = `${Math.max(0, r.top - cm.offsetHeight - 4)}px`;
      wirePicker(cm.querySelector<HTMLElement>(".wpick")!, closeCm, icon);
    };
    root.addEventListener("contextmenu", (e) => {
      const it = (e.target as HTMLElement).closest<HTMLElement>("[data-demo]");
      e.preventDefault();
      if (!it) return;
      target = it.dataset.demo!;
      Object.assign(menu.style, { display: "flex", left: `${e.clientX}px`, top: `${e.clientY}px` });
    });
    root.addEventListener("click", async (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>("[data-a],[data-demo],[data-map],[data-slot],[data-chara]");
      menu.style.display = "none";
      if (!cm.contains(e.target as Node)) closeCm();
      if (b?.dataset.demo) finish(b.dataset.demo);
      else if (b?.dataset.map && bot) {
        if (b.dataset.map === bot.map && e.detail === 0) { playBots(); return; } // Enter on the picked map plays
        bot.map = b.dataset.map;
        paintBot();
      } else if (b?.dataset.slot) pickSlot(b);
      else if (b?.dataset.chara !== undefined) pickChara(b);
      else if (b?.dataset.a === "botsDec" || b?.dataset.a === "botsInc") botStep(b.dataset.n!, b.dataset.a === "botsInc" ? 1 : -1);
      else if (b?.dataset.a === "settings") {
        view++;
        root.classList.add("form");
        bot = null;
        showSettings(list);
      } else if (b?.dataset.a === "mods") void openModsPanel(root);
      else if (b?.dataset.a === "bots") void showBots();
      else if (b?.dataset.a === "playBots") playBots();
      else if (b?.dataset.a === "new") {
        view++;
        root.classList.add("form");
        bot = null;
        list.innerHTML = `<div class="hd" style="margin:0;border:0;padding-top:0">New scene</div>
          <div class="row"><label>Map</label><select name="nmap" style="flex:1">${mapOptions()}</select></div>
          <div class="row"><label>Name</label><input name="nname" placeholder="my_scene" style="flex:1"></div>
          <div class="row"><label>Length</label><input name="nlen" type="number" min="1" max="3600" value="30" style="width:70px"><span class="hint">s</span></div>
          <div class="row"><span class="grow"></span><button data-a="cancelNew">Cancel</button><button data-a="create" class="on">Create</button></div>`;
        for (const el of list.querySelectorAll("input,select")) el.addEventListener("keydown", (k) => k.stopPropagation());
        list.querySelector<HTMLInputElement>('[name="nname"]')!.focus();
      } else if (b?.dataset.a === "cancelNew") draw();
      else if (b?.dataset.a === "create") {
        const val = (n: string) => list.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${n}"]`)!.value;
        const map = val("nmap"), base = val("nname").trim().replace(/\.pbdemo$/, "").replace(/[^\w.-]/g, "_") || `scene_${map}`;
        const len = Math.max(1, Math.min(3600, Math.round(+val("nlen")) || 30));
        let name = `${base}.pbdemo`;
        for (let n = 2; demos.some((d) => d.name === name); n++) name = `${base}_${n}.pbdemo`;
        try {
          await saveDemo({ v: 2, map, mode: "Scene", date: new Date().toISOString(), pov: "", name, dur: len, len, recs: [] });
          finish(name);
        } catch (err) { window.alert(`Could not create the scene: ${String(err)}`); }
      }
      else if (b?.dataset.a === "rename") {
        const to = window.prompt("Rename demo", target.replace(/\.pbdemo$/, ""))?.trim().replace(/\.pbdemo$/, "").replace(/[^\w.-]/g, "_");
        if (!to || `${to}.pbdemo` === target) return;
        const err = await renameDemo(target, `${to}.pbdemo`);
        if (err) window.alert(`Could not rename: ${err}`);
        else setPlayed((m) => { if (m[target]) m[`${to}.pbdemo`] = m[target]; delete m[target]; });
        void load();
      } else if (b?.dataset.a === "delete") {
        if (!window.confirm(`Delete ${target}? This cannot be undone.`)) return;
        if (!(await deleteDemo(target))) window.alert("Could not delete the demo.");
        else setPlayed((m) => { delete m[target]; });
        void load();
      }
    });
    void load();
    search.focus();
  });
}

function demoRow(d: DemoListing, i: DemoInfo | null | undefined, mapLabel: (id: string) => string, mm: Minimaps): string {
  const pic = i ? mapPicture(i.map, mm) : "";
  const thumb = pic ? `<div style="width:${MAP_SHAPE.w}px;height:${MAP_SHAPE.h}px;transform:scale(.6);transform-origin:0 0;${pic}"></div>` : "";
  const players = i ? i.players.map((p) => `<span style="color:${p.team ? "#6a9cf0" : "#e06a5c"};${p.id === i.pov ? "font-weight:bold;text-decoration:underline" : ""}">${esc(p.name)}</span>`).join(", ") : "";
  const meta = i ? `${esc(mapLabel(i.map))} · ${esc(i.mode)} · ${fmt(i.dur).replace(/\.\d+$/, "")} · ${new Date(i.date).toLocaleString()}` : i === null ? "Could not read this demo" : "Reading…";
  return `<div class="item" data-demo="${esc(d.name)}" style="align-items:flex-start;gap:10px;padding:6px 8px">
    <div style="flex:none;width:${Math.round(MAP_SHAPE.w * 0.6)}px;height:${Math.round(MAP_SHAPE.h * 0.6)}px;overflow:hidden;border-radius:3px;background:#1a1c20">${thumb}</div>
    <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:2px">
      <div style="display:flex;gap:8px"><b style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(d.name.replace(/\.pbdemo$/, ""))}</b><span class="hint">${(d.size / 1e6).toFixed(1)} MB</span></div>
      <div class="hint">${meta}</div>
      <div style="font-size:11px;line-height:1.35">${players}</div></div></div>`;
}

/** a key's channels alone (a recorded key's values are a whole state: its id, name, clock...) */
const pick = (v: KeyVals): KeyVals => Object.fromEntries(Object.entries(v).filter(([c]) => (CHANNELS as readonly string[]).includes(c))) as KeyVals;

/** v within a number field's own min and max */
const inRange = (el: HTMLInputElement, v: number): number => Math.min(el.max === "" ? Infinity : +el.max, Math.max(el.min === "" ? -Infinity : +el.min, v));

/** one channel's value as key values */
const one = (c: Chan, v: unknown): KeyVals => ({ [c]: v }) as KeyVals;

function fmt(t: number): string {
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, "0")}`;
}

function ensureCss(): void {
  if (document.getElementById("mvm-css")) return;
  const st = document.createElement("style");
  st.id = "mvm-css";
  st.textContent = CSS;
  document.head.appendChild(st);
}

/** runs fn with one-shot sounds silenced: an exact seek replays seconds of shots and steps in a few ms */
function silently(fn: () => void): void {
  const p = AudioScheduledSourceNode.prototype, start = p.start;
  // started at its own end, a one-shot plays nothing yet ends like any sound (three's Audio clears isPlaying, a voice can
  // be stopped); a loop (ambient) wraps the offset and keeps playing as it would after a real seek
  p.start = function (this: AudioScheduledSourceNode, ...a: number[]) {
    if (this instanceof AudioBufferSourceNode && this.buffer && !this.loop) (start as AudioBufferSourceNode["start"]).call(this, 0, this.buffer.duration);
    else start.apply(this, a as [number?]);
  };
  try { fn(); } finally { p.start = start; }
}

/** a ruler label: m:ss, with the fraction a step under a second needs */
function rulerLabel(t: number, step: number): string {
  const m = Math.floor(t / 60 + 1e-9), sec = t - m * 60, d = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return `${m}:${sec.toFixed(d).padStart(d ? 3 + d : 2, "0")}`;
}

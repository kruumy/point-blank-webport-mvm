// The app: mods and game data in, then the theater menu (mvm/theater.ts pickDemo) -> a demo or a bot match -> the menu again.
import { enableMods, runGameHooks } from "./mods"; // first: its overlay has to be on before another module fetches
import * as THREE from "three";
import RAPIER from "@dimforge/rapier3d-compat";
import { AssetPaths, CurrentMap, MAP_LABELS, loadMapIndex, setCurrentMap } from "./config";
import { Game } from "./game/game";
import { Input } from "./game/input";
import { PB_KEYS } from "./game/keymap";
import { preloadMatch } from "./game/matchPreload";
import { loadGameData } from "./gameData";
import { brightnessFactor, getSettings, onSettings, pixelRatioFor, setSettingsOverride, type GameSettings } from "./gameplay/settings";
import { lockPointer } from "./lockPointer";
import { DemoRecorder, loadDemo } from "./mvm/demo";
import { DemoNet } from "./mvm/demoNet";
import { installFullscreen } from "./mvm/fullscreen";
import { THEATER_GRAPHICS, Theater, pickDemo, type BotMatch } from "./mvm/theater";
import { buildRealLevel } from "./realLevel";
import { setCompressedTextureSupport } from "./render/compressedTex";
import { FX_LAYER } from "./render/layers";
import { renderWithViewmodel } from "./render/onTop";
import { clearPbPointLights, configurePbRenderer, pbLighting } from "./render/pbLighting";
import { disposePbShadows, renderPbShadows, withMatricesDone } from "./render/pbShadow";
import { acquireRenderer, releaseMatch } from "./render/sharedRenderer";
import { warmScene } from "./render/warmup";
import { loadStrings } from "./ui/i18n";
import { showLoading, type Loading } from "./ui/loading";

type Play = { kind: "demo"; map: string; net: DemoNet } | { kind: "bots"; map: string; match: BotMatch };

const MATCH_STEPS = {
  physics: "Physics engine",
  level: "Map geometry, collision and sky",
  assets: "Weapons, characters and sounds",
  shaders: "Compiling shaders, uploading textures",
  game: "Players, bots and weapons",
  warm: "Final warm-up",
};
type MatchStep = keyof typeof MATCH_STEPS;

const app = document.getElementById("app")!;
const blocker = document.getElementById("blocker")!;

/** NOT ORIGINAL: the "Render scale" setting (settings.ts pixelRatioFor), clamped to the GL's max renderbuffer */
const renderRatio = (r: THREE.WebGLRenderer, s: GameSettings): number => {
  const gl = r.getContext();
  return pixelRatioFor(s, window.devicePixelRatio, Math.max(window.innerWidth, window.innerHeight), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number);
};

/** [RECRIADO] "Dynamic resolution": fractions of the chosen render ratio (the last = the ceiling) and the refresh rates (Hz, ascending) the period is snapped to */
const DYN_STEPS = [0.7, 0.8, 0.9, 1];
const DYN_REFRESH = [30, 48, 60, 75, 90, 120, 144, 165, 240];

/** renderer, physics world, level, the match's assets and the shader warm-up */
async function prepare(play: Play, ld: Loading<MatchStep>) {
  setCurrentMap(play.map);
  await ld.track("physics", RAPIER.init());

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x111318); // [INFERIDO] DX clear colour; behind the sky (realLevel loadSky), and all there is on indoor maps
  const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.05, 500);
  camera.layers.enable(FX_LAYER);

  const renderer = acquireRenderer(); // one renderer / GL context for the session: the level's GPU data survives the next match on it
  renderer.setPixelRatio(renderRatio(renderer, getSettings()));
  setCompressedTextureSupport(renderer);
  renderer.setSize(window.innerWidth, window.innerHeight);
  // DX9 pipeline: no tone mapping, gamma-space maths. The PB ShaderMaterials (src/render/pbLighting.ts) read their
  // textures raw and write raw values, so the sRGB output setting only affects the three.js materials left unported.
  // PB's shadow map (EnvSet Shadow_Quality_Type) is the port's own pass (render/pbShadow.ts), not three.js shadows.
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const level = await ld.track("level", buildRealLevel(world, RAPIER)).catch((e: unknown) => { world.free(); throw e; }); // run() frees it from here on
  level.visualGroup.matrixAutoUpdate = false; // static: nothing moves/rotates/scales the group (children keep their own updates)
  level.visualGroup.updateMatrix();
  scene.add(level.visualGroup);
  configurePbRenderer(renderer, scene); // fog of the i3World (lighting.json), after buildRealLevel loaded it
  const camFar = pbLighting()?.camFar;
  if (camFar) {
    camera.far = camFar; // Stage.pef CamFar
    camera.updateProjectionMatrix();
  }

  // the match's sounds / models / textures, then every program the map and the match need, before the first frame
  const warm = await ld.optional("assets", preloadMatch(play.kind === "bots" ? play.match : { loadout: null }), null);
  await ld.optional("shaders", warmScene(renderer, scene, camera, warm?.objects), undefined);
  warm?.dispose();
  return { renderer, scene, camera, world, level };
}

/** Every ~1 s: mean frame time vs the monitor's refresh period (estimated from the best window seen, snapped to common rates);
 *  over by 15% = one step down, under by 5% for `hold` windows = one step up (hold doubles when a step up is undone within 10 s).
 *  No step down when CPU-bound: JS (update + world.step + render submit) >= 70% of the frame means a lower resolution won't gain FPS */
function dynamicResolution(apply: (s: GameSettings, step: number) => void) {
  let level = DYN_STEPS.length - 1, n = 0, sum = 0, cpuSum = 0, good = 0, hold = 5, lastUp = 0, floorMs = Infinity;
  const set = (s: GameSettings) => {
    if (!s.dynamicRes) level = DYN_STEPS.length - 1;
    apply(s, DYN_STEPS[level]);
  };
  const tick = (raw: number, cpu: number): void => {
    const s = getSettings();
    if (!s.dynamicRes || document.hidden || raw > 0.25) { n = sum = cpuSum = 0; return; } // hitch (tab switch, load): not a measure
    n++; sum += raw * 1000; cpuSum += cpu;
    if (sum < 1000) return;
    const avg = sum / n, cpuAvg = cpuSum / n;
    n = sum = cpuSum = 0;
    floorMs = Math.min(floorMs, avg);
    const target = 1000 / (DYN_REFRESH.find((hz) => 1000 / hz <= floorMs * 1.05) ?? 240);
    if (avg > target * 1.15) {
      good = 0;
      if (level > 0 && cpuAvg < avg * 0.7) {
        if (performance.now() - lastUp < 10000) hold = Math.min(hold * 2, 60);
        level--; set(s);
      }
    } else if (avg < target * 1.05 && level < DYN_STEPS.length - 1 && ++good >= hold) {
      good = 0; level++; lastUp = performance.now(); set(s);
    }
  };
  return { set, tick };
}

/** the panel over a bot match while the mouse is free: the keys, a click to play, the way out */
function pausePanel(map: string): string {
  const row = (k: string, t: string) => `<div class="ov-row"><span class="ov-key">${k}</span><span>${t}</span></div>`;
  const kn = (a: keyof typeof PB_KEYS) => PB_KEYS[a][0].replace(/^(Key|Digit)/, "").replace(/(Left|Right)$/, "").replace("Control", "Ctrl");
  return `<div class="ov-panel"><div class="ov-meta">${MAP_LABELS[map] ?? map}</div>
    <button class="ov-play" type="button">Click to play</button><div class="ov-controls">
    <div class="ov-group"><h3>Movement</h3>${row("WASD", "Move")}${row(kn("walk"), "Walk (silent)")}${row(kn("crouch"), "Crouch")}${row(kn("jump"), "Jump")}</div>
    <div class="ov-group"><h3>Combat</h3>${row("L. mouse", "Fire")}${row("R. mouse", "Aim")}${row(kn("reload"), "Reload")}${row(kn("drop"), "Drop weapon")}</div>
    <div class="ov-group"><h3>Weapons</h3>${row("1-5", "Select")}${row("Wheel", "Switch")}${row(kn("lastWeapon"), "Last weapon")}${row(kn("extension"), "Extension (laser)")}</div>
    <div class="ov-group"><h3>Interface</h3>${row("Tab", "Scoreboard")}${row("Esc", "Pause panel")}${row("Alt+Enter", "Fullscreen")}</div></div>
    <button id="pbleave" class="ov-leave" type="button">Leave match</button></div>`;
}

/** Plays a demo or a bot match; resolves once it was left and its demo is stored. */
async function run(play: Play): Promise<void> {
  blocker.classList.remove("hidden");
  const ld = showLoading(blocker, `Loading ${MAP_LABELS[play.map] ?? play.map}…`, MATCH_STEPS);
  if (play.kind === "demo") setSettingsOverride(THEATER_GRAPHICS); // before prepare's renderer: its antialias is read at creation
  const { renderer, scene, camera, world, level } = await prepare(play, ld).catch((e: unknown) => { ld.close(); throw e; });
  const ac = new AbortController(), { signal } = ac, offs: (() => void)[] = [];
  let leave!: () => void;
  const left = new Promise<void>((ok) => { leave = ok; });
  let game: Game | null = null, theater: Theater | null = null, recorder: DemoRecorder | undefined, raf = 0;
  try {
    app.appendChild(renderer.domElement);
    const fit = () => {
      if (theater) return; // it fits the canvas to its viewport (theater.ts layout)
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    };
    fit(); // the window may have changed while it loaded
    window.addEventListener("resize", fit, { signal });
    const dyn = dynamicResolution((s, step) => {
      renderer.setPixelRatio(renderRatio(renderer, s) * step);
      renderer.setSize(app.clientWidth, app.clientHeight); // the window, or the theater's viewport
    });
    offs.push(onSettings(dyn.set), onSettings((s) => { renderer.domElement.style.filter = s.brightness === 50 ? "" : `brightness(${brightnessFactor(s)})`; }));

    const shared = { scene, camera, world, R: RAPIER, input: new Input(document.body), levelName: MAP_LABELS[CurrentMap] ?? CurrentMap, levelSpawn: level.spawn, collisionJsonUrl: AssetPaths.collisionJson };
    if (play.kind === "bots") recorder = new DemoRecorder({ map: play.map, mode: "DM", pov: "local" });
    const g = game = await ld.track("game", Game.create(play.kind === "demo"
      // the theater's clock is the demo's: no kill / time limit ends it, and no countdown
      ? { ...shared, net: play.net, match: { killLimit: 0, timeLimit: 1e9, countdown: 0 } }
      : { ...shared, firstLoadout: play.match.loadout, localChara: play.match.chara, botAllies: play.match.allies, botEnemies: play.match.enemies, botSkill: play.match.botSkill, recorder, onLeave: leave }));
    runGameHooks(g); // [RECRIADO] theater mods (src/mods.ts)
    // what Game.create added (viewmodel, bots, shadow, drops) mounts from the preloaded caches within a task: compile it now too
    // and upload its new textures before the first frame instead of in it
    await ld.optional("warm", new Promise((r) => setTimeout(r, 0)).then(() => warmScene(renderer, scene, camera)), undefined);
    ld.close();

    if (play.kind === "demo") {
      blocker.classList.add("hidden");
      theater = new Theater(play.net, {
        game: g, renderer, camera,
        simulate(dt) {
          world.timestep = dt;
          g.update(dt, dt);
          if (dt > 0) world.step(); // paused: ragdolls hold their pose
        },
        render: () => renderWithViewmodel(renderer, scene, camera),
        exit: leave,
      });
    } else {
      blocker.innerHTML = pausePanel(play.map);
      blocker.addEventListener("click", (e) => {
        if ((e.target as HTMLElement).id === "pbleave") leave();
        else lockPointer().catch(() => {}); // refused right after an Escape: the panel stays for the next click
      }, { signal });
      document.addEventListener("pointerlockchange", () => blocker.classList.toggle("hidden", !!document.pointerLockElement), { signal });
      // fullscreen holds Escape (mvm/fullscreen.ts), so the browser does not free the mouse by itself there
      window.addEventListener("keydown", (e) => { if (e.code === "Escape") document.exitPointerLock(); }, { signal });
    }

    const clock = new THREE.Clock();
    let cpu = 0; // ms of JS in the last frame (update + step + render submit)
    const animate = () => {
      raf = requestAnimationFrame(animate);
      const raw = clock.getDelta();
      if (theater) { theater.frame(raw); return; }
      const dt = Math.min(raw, 0.05);
      dyn.tick(raw, cpu);
      const t0 = performance.now();
      world.timestep = dt;
      g.update(dt, raw);
      world.step();
      withMatricesDone(scene, renderPbShadows(renderer, scene, camera), () => renderWithViewmodel(renderer, scene, camera));
      cpu = performance.now() - t0;
    };
    (window as unknown as { __pb?: Game }).__pb = g; // debug/test handle
    animate();
    await left;
  } finally {
    ld.close(); // a failed load: its last state stays under the alert
    cancelAnimationFrame(raf);
    theater?.dispose();
    for (const off of offs) off();
    ac.abort();
    if (document.pointerLockElement) document.exitPointerLock();
    // the renderer stays for the next match (render/sharedRenderer.ts): the match's own GPU resources go now, the level cache's stay.
    // Before game.dispose, which detaches the actors from the scene
    releaseMatch(renderer, [scene, camera]);
    disposePbShadows();
    clearPbPointLights();
    game?.dispose();
    delete (window as unknown as { __pb?: Game }).__pb;
    world.free();
    await recorder?.save(); // before the menu lists the demos
  }
}

/** Gui/3dgarro.cur (PointBlank.exe). Exports older than 2026-12-15 lack it: the page keeps the system cursor. */
async function loadCursor(): Promise<void> {
  const url = "/assets/ui/cross/brand/cursor.cur";
  const r = await fetch(url).catch(() => null);
  if (!r?.ok) return console.warn(`[assets] no ${url}: using the system cursor (npm run extract adds it)`);
  const style = document.createElement("style");
  style.textContent = `*, *::before, *::after { cursor: url(${url}) 0 0, default !important; }`;
  document.head.append(style);
}

installFullscreen();
const boot = showLoading(blocker, "Starting the theater…", {
  mods: "Theater mods",
  data: "Game tables",
  maps: "Map list",
  strings: "Text strings",
  cursor: "Cursor",
});
try {
  await boot.track("mods", enableMods()); // first: everything below is fetched through the mod overlay
  await Promise.all([boot.track("cursor", loadCursor()), boot.track("data", loadGameData()), boot.track("maps", loadMapIndex()), boot.track("strings", loadStrings())]);
} catch (e) {
  boot.fail(`The game assets did not load (${String(e)}). Run npm run extract, then reload.`);
  throw e;
} finally {
  boot.close();
}
for (;;) {
  blocker.classList.add("hidden");
  const pick = await pickDemo();
  try {
    if (typeof pick === "string") {
      const demo = await loadDemo(pick);
      await run({ kind: "demo", map: demo.map, net: new DemoNet(demo) });
    } else await run({ kind: "bots", map: pick.map, match: pick });
  } catch (e) {
    console.error("[theater]", e);
    window.alert(`It stopped: ${String(e)}`);
  } finally {
    setSettingsOverride(null);
  }
}

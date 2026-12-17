// One WebGLRenderer (and its canvas / GL context) for every match of the session. A rematch on the
// same map no longer recreates the context nor re-sends the level's textures / geometry: those live in levelCache and stay
// uploaded. What a match created is disposed at its end (releaseMatch), everything else stays.
import * as THREE from "three";
import { getSettings } from "../gameplay/settings";
import { levelCacheOwned, texturesOfMaterial } from "../levelCache";

/** The renderer is rebuilt after this many matches: a safety valve for a per-match resource nobody disposes (see releaseMatch). */
const RENDERER_MAX_REUSE = 12;

let shared: THREE.WebGLRenderer | null = null;
let uses = 0;
let sharedAA = true;

/** The session's renderer: created on the first match, kept afterwards. A lost context or too many reuses make a new one. */
export function acquireRenderer(): THREE.WebGLRenderer {
  if (shared && (uses >= RENDERER_MAX_REUSE || shared.getContext().isContextLost() || sharedAA !== getSettings().antialias)) dropRenderer();
  if (!shared) {
    shared = new THREE.WebGLRenderer({ antialias: (sharedAA = getSettings().antialias), powerPreference: "high-performance" });
    uses = 0;
  }
  uses++;
  return shared;
}

/** Frees the GL context for good (dispose() alone keeps it alive: Chrome caps ~16). The next acquireRenderer makes a new one. */
function dropRenderer(): void {
  const r = shared;
  if (!r) return;
  shared = null;
  r.domElement.remove();
  r.dispose();
  r.forceContextLoss();
}

/**
 * Disposes what a match's scene graph holds on the GPU: geometries, materials, textures (own maps + shader uniforms), instance
 * buffers and bone textures, skipping what `owned` has (the level cache). Objects detached from the graph before this are the
 * owner's to dispose (RemoteActor, Bot, drops, effect pools do). Disposing a resource still in a module cache (weapon / chara
 * models) is safe: three re-uploads it when it is drawn again.
 */
function disposeSceneResources(roots: THREE.Object3D[], owned: { has(o: object): boolean }): void {
  const geos = new Set<THREE.BufferGeometry>(), mats = new Set<THREE.Material>(), texs = new Set<THREE.Texture>();
  const visit = (o: THREE.Object3D) => {
    const m = o as THREE.Mesh & THREE.InstancedMesh & THREE.SkinnedMesh;
    if (m.geometry && !owned.has(m.geometry)) geos.add(m.geometry);
    if (m.material) for (const x of Array.isArray(m.material) ? m.material : [m.material]) {
      if (owned.has(x)) continue;
      mats.add(x);
      for (const t of texturesOfMaterial(x)) if (!owned.has(t)) texs.add(t);
    }
    if (m.isInstancedMesh) m.dispose();
    m.skeleton?.dispose();
  };
  for (const r of roots) r.traverse(visit);
  for (const g of geos) g.dispose();
  for (const x of mats) x.dispose();
  for (const t of texs) t.dispose();
}

/**
 * Match end: frees what the match put on the GPU (everything in `roots` that the level cache does not own), takes the canvas out
 * of the page and leaves the renderer ready for the next acquireRenderer. Call it BEFORE the Game's dispose, which detaches its
 * actors from the scene.
 */
export function releaseMatch(r: THREE.WebGLRenderer, roots: THREE.Object3D[]): void {
  disposeSceneResources(roots, levelCacheOwned());
  r.setRenderTarget(null);
  r.domElement.remove();
  r.domElement.style.filter = ""; // the next match applies the Brilho setting again (main.ts)
  r.info.reset();
}

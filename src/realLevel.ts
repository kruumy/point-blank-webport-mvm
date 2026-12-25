import * as THREE from "three";
import { registerCompressedTextures } from "./render/compressedTex";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type RAPIER from "@dimforge/rapier3d-compat";
import { AssetPaths, CurrentMap, MovementConfig } from "./config";
import { cachedOnce, cloneGltf, levelCacheScope, loadGltfShared } from "./levelCache";
import { mergeWorldMeshes } from "./render/mapMerge";
import { FOG_KEEP, addPbFog, applyPbBlend, createPbFallbackLights, loadPbLighting, pbUniforms, pbWorldMaterial } from "./render/pbLighting";
import { loadMapProps } from "./game/mapProps";
import { clearColliderShapes, loadSurfaceTable, registerColliderShape, registerColliderTriangles } from "./weapons/effects";
import { buildStaticColliders, type StaticShape } from "./mapCollision";
import { jsonOnce } from "./jsonOnce";

export interface LevelBuildResult {
  visualGroup: THREE.Group;
  spawn: THREE.Vector3;
}

export interface CollisionJson {
  spawnSuggestion?: [number, number, number] | { x: number; y: number; z: number };
  bounds?: unknown;
}

function toVector3(
  spawn: CollisionJson["spawnSuggestion"] | undefined,
  fallback: THREE.Vector3
): THREE.Vector3 {
  if (!spawn) return fallback;
  if (Array.isArray(spawn)) return new THREE.Vector3(spawn[0], spawn[1], spawn[2]);
  return new THREE.Vector3(spawn.x, spawn.y, spawn.z);
}

// The exporter writes the i3 lightmap (i3LuxMapBindAttr) as occlusionTexture (uv1) + extras.lightMap. PB draws those
// meshes with Phong_DLX_Dir_: rgb = 2 * D * L * (1 + 0.3 * (L + D)), in DX9 gamma space.
function applyBakedLightmaps(root: THREE.Object3D): void {
  const converted = new Map<THREE.Material, THREE.Material>();
  const blended: { mesh: THREE.Mesh; rank: number }[] = [];
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const src = obj.material as THREE.MeshStandardMaterial;
    if (src.userData) applyPbBlend(src);
    if (src.transparent) blended.push({ mesh: obj, rank: /glass|window/i.test(src.name) ? 2 : src.alphaTest > 1 / 255 ? 0 : 1 });
    // the rest of the world root (wires, plain meshes) keeps three's material, under the world fog all the same
    if (!src.userData?.lightMap || !src.aoMap) { for (const m of [obj.material].flat()) { addPbFog(m); m.userData.pbWorld = true; } return; } // pbWorld: a theater look's world caster (render/pbShadow.ts)
    let dst = converted.get(src);
    if (!dst) {
      dst = pbWorldMaterial(src);
      converted.set(src, dst);
    }
    obj.material = dst;
  });
  // three sorts blended meshes by their centre, but these span the map and write depth: a pane drawn first would hide what is behind it.
  // Fixed order instead: cutouts, then soft decals, then glass, all before the props and players that blend over them
  blended.sort((a, b) => a.rank - b.rank).forEach(({ mesh }, i) => { mesh.renderOrder = i - blended.length; });
}

/** collision.glb parsed once per map: world-space arrays of every shape (read-only, shared across matches) */
interface CollisionSet {
  shapes: StaticShape[];
  /** GLASS_* and thin TH_* shapes wait for the props: the map collision carries copies of breakable windows / boards (downtown:
   * TH_WOOD_ strips inside glass_building_06 and downtown_wood boxes), they leave with their prop (mapProps.claimPanes) */
  glass: StaticShape[];
}

/** One node per shape: each mesh in the collision GLB becomes a fixed trimesh collider (mesh order = collision.json shapes[] order). */
async function loadCollisionSet(loader: GLTFLoader, url: string): Promise<CollisionSet> {
  const gltf = await loader.loadAsync(url);
  const set: CollisionSet = { shapes: [], glass: [] };
  let index = 0;
  gltf.scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geom = obj.geometry;
    const posAttr = geom.getAttribute("position");
    if (!posAttr) return;

    obj.updateWorldMatrix(true, false);
    const worldMatrix = obj.matrixWorld;

    const vertexCount = posAttr.count;
    const vertices = new Float32Array(vertexCount * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < vertexCount; i++) {
      v.fromBufferAttribute(posAttr, i);
      v.applyMatrix4(worldMatrix);
      vertices[i * 3] = v.x;
      vertices[i * 3 + 1] = v.y;
      vertices[i * 3 + 2] = v.z;
    }

    let indices: Uint32Array;
    if (geom.index) {
      indices = Uint32Array.from(geom.index.array);
    } else {
      indices = new Uint32Array(vertexCount);
      for (let i = 0; i < vertexCount; i++) indices[i] = i;
    }

    const shape = { name: obj.name, index: index++, vertices, indices };
    (/^(TH_|GLASS)/i.test(obj.name) ? set.glass : set.shapes).push(shape);
  });
  return set;
}

/**
 * [RECRIADO] the i3World sky scene: unlit, at its exported position, drawn first behind everything. Each vertex is put on the
 * far plane instead of past it, so Stage.pef CamFar never cuts the ~150 m box. Indoor maps have none (null).
 */
export async function loadSky(url: string): Promise<THREE.Object3D | null> {
  const gltf = await new GLTFLoader().loadAsync(url).catch(() => null);
  if (!gltf) return null;
  gltf.scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const src = o.material as THREE.MeshStandardMaterial;
    applyPbBlend(src);
    const m = new THREE.MeshBasicMaterial({ map: src.map, alphaTest: src.alphaTest, fog: false, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
    // how far the sky is drawn above where it stands for the height fog (src/mvm/looks.ts carries another map's sky with the camera)
    const lift = (m.userData.pbSkyLift = { value: 0 });
    // the sky root's own table fog (fog index 1), on the written colour: DX9 mixes the raw gamma values. The theater's height
    // fog goes by the sky's own height, so a top above the map keeps rising up the sky
    m.onBeforeCompile = (s) => {
      for (const k of ["pbSkyFogMode", "pbSkyFogColor", "pbSkyFogParams", "pbFogHeight"] as const) s.uniforms[k] = pbUniforms[k];
      s.uniforms.pbSkyLift = lift;
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform float pbSkyLift;\nvarying float vSkyFogDepth, vSkyY;")
        .replace("#include <project_vertex>", "#include <project_vertex>\n\tvSkyFogDepth = -mvPosition.z;\n\tvSkyY = (modelMatrix * vec4(transformed, 1.0)).y - pbSkyLift;\n\tgl_Position.z = gl_Position.w * 0.9999;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nuniform int pbSkyFogMode;\nuniform vec3 pbSkyFogColor, pbSkyFogParams, pbFogHeight;\nvarying float vSkyFogDepth, vSkyY;${FOG_KEEP}`)
        .replace("#include <fog_fragment>", "if (pbSkyFogMode != 0) gl_FragColor.rgb = mix(pbSkyFogColor, gl_FragColor.rgb, pbFogKeep(pbSkyFogMode, pbSkyFogParams, vSkyFogDepth, pbFogHeight, vSkyY));");
    };
    // a blended layer stays out of three's transparent list, which draws after the world: custom blending works without the flag
    if (src.transparent) Object.assign(m, { blending: THREE.CustomBlending, blendSrc: src.blendSrc, blendDst: src.blendDst, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
    src.dispose();
    o.material = m;
    o.renderOrder = src.transparent ? -0.5 : -1;
    o.frustumCulled = false;
  });
  gltf.scene.name = "pbSky"; // the theater looks find it by name (src/mvm/looks.ts)
  gltf.scene.userData.url = url;
  return gltf.scene;
}

export function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.geometry.dispose();
    (o.material as THREE.MeshBasicMaterial).map?.dispose();
    (o.material as THREE.Material).dispose();
  });
}

export async function buildRealLevel(
  world: RAPIER.World,
  RAPIER_MOD: typeof RAPIER,
  loader: GLTFLoader = new GLTFLoader()
): Promise<LevelBuildResult> {
  registerCompressedTextures(loader, AssetPaths.visualGlb.replace(/[^/]*$/, "")); // tex/<name>.dds next to visual.glb
  levelCacheScope(CurrentMap); // another map frees the previous one's geometry / textures

  const [, visualShared, collision, collisionJsonRes, sky] = await Promise.all([
    loadPbLighting(AssetPaths.lightingJson), // per-map engine lighting (pb-extract-tools export-lighting.mjs)
    loadGltfShared(loader, AssetPaths.visualGlb),
    cachedOnce(`collision:${AssetPaths.collisionGlb}`, () => loadCollisionSet(loader, AssetPaths.collisionGlb)),
    jsonOnce<CollisionJson>(AssetPaths.collisionJson).catch(() => ({})), // shared with spawns.ts loadMapMeta (one parse)
    cachedOnce(`sky:${AssetPaths.skyGlb}`, () => loadSky(AssetPaths.skyGlb), (s) => s && disposeTree(s)),
  ]);

  const visualGroup = new THREE.Group();
  // the PB lightmap shaders replace the materials once per map (after loadPbLighting); every match clones the node tree over them
  const visualGltf = cloneGltf(await cachedOnce(`visual-lm:${AssetPaths.visualGlb}`, async () => {
    applyBakedLightmaps(visualShared.scene);
    const s = mergeWorldMeshes(visualShared.scene); // texture arrays + spatial cells instead of one mesh per material
    console.info(`[mapmerge] ${s.meshesIn} -> ${s.meshesOut} meshes (${s.kept} kept), ${s.trisIn} -> ${s.trisOut} tris, ${s.diffuseArrays}+${s.luxArrays} texture arrays, ${s.releasedTextures} source textures freed`);
    // the parser caches every original primitive geometry / material / texture of the GLB (nothing reads it after the load)
    (visualShared as { parser?: unknown }).parser = undefined;
    return visualShared;
  }));
  visualGroup.add(visualGltf.scene);
  if (sky) visualGroup.add(sky.clone()); // shares the cached geometry / materials

  const collisionJsonEarly = (collisionJsonRes || {}) as CollisionJson;

  // PB lights only the ported materials through their shaders; this rig only serves the three.js materials that are
  // not ported yet (grenades, shells, effects). No sky / hemisphere / sun of our own.
  visualGroup.add(createPbFallbackLights());

  // bullet impact surface per shape (Hit_/Hmk_<cat>_<surface>): mesh order = collision.json shapes[] order
  clearColliderShapes();
  const surfaceBase = AssetPaths.collisionJson.replace(/\/collision\.json$/, "");
  const surfacesLoaded = loadSurfaceTable(surfaceBase);
  const staticShapes = collision.shapes;
  const glassShapes = collision.glass;

  // shapes sharing a surface + terrain become one trimesh each (mapCollision.ts); the grouping needs the surface table
  await surfacesLoaded;
  buildStaticColliders(world, RAPIER_MOD, staticShapes);

  // GINS object instances (vending machines, billboards, glass...) + their own colliders (pb-extract-tools export-props.mjs).
  // After loadPbLighting: the props sample the light volume at load.
  const mapProps = await loadMapProps(AssetPaths.collisionJson.replace(/collision\.json$/,"props.json"), loader, world, RAPIER_MOD);
  if (mapProps) {
    visualGroup.add(mapProps.group);
  }

  // the GLASS_* / TH_* shapes: triangles inside a breakable window's box belong to that prop, the rest stay static
  const glassRest: StaticShape[] = [];
  for (const g of glassShapes) {
    // their triangle counts go to the bullet wall walk (one-sided like PhysX: effects.ts hitSide)
    const rest = mapProps ? mapProps.claimPanes(g.vertices, g.indices, (c, triangles) => {
      registerColliderShape(c.handle, g.name, g.index);
      registerColliderTriangles(c.handle, triangles);
    }) : g.indices;
    if (rest.length) glassRest.push({ name: g.name, index: g.index, vertices: g.vertices, indices: rest, walk: true });
  }
  buildStaticColliders(world, RAPIER_MOD, glassRest);

  return { visualGroup, spawn: levelSpawnOf(collisionJsonEarly) };
}

/** Player spawn (capsule centre) of a collision.json; also the fallback respawn base of loadMapMeta (the nav bake needs the same one). */
export function levelSpawnOf(collisionJson: CollisionJson): THREE.Vector3 {
  const spawn = toVector3(collisionJson.spawnSuggestion, new THREE.Vector3(0, 2, 0));
  // Respawn points are feet positions; the player body is placed by capsule centre.
  spawn.y += MovementConfig.capsuleHalfHeightStand + MovementConfig.capsuleRadius;
  return spawn;
}

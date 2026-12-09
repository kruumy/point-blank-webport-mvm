// node --test scripts/test/glbPatch.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { diffGlb, glbItems, mergeGlb, patchStats, readGlb, writeGlb, type Glb, type Gltf } from "../glbPatch.ts";

interface G { json: object; bin: number[] }
const A = { version: "2.0" };
const glb = (g: G): Glb => ({ json: structuredClone(g.json) as Gltf, bin: Uint8Array.from(g.bin) });

const MERGE: [string, G, G, G | string][] = [
  ["animations by name: replaced or added, the patch's data after the base's",
    { json: { asset: A, buffers: [{ byteLength: 6 }], bufferViews: [{ buffer: 0, byteLength: 6 }], accessors: [{ bufferView: 0, componentType: 5121, count: 6, type: "SCALAR" }],
      nodes: [{ name: "root" }, { name: "arm" }],
      animations: [{ name: "idle", samplers: [{ input: 0, output: 0 }], channels: [{ sampler: 0, target: { node: 1, path: "weights" } }] },
        { name: "walk", samplers: [{ input: 0, output: 0 }], channels: [{ sampler: 0, target: { node: 0, path: "weights" } }] }] }, bin: [1, 2, 3, 4, 5, 6] },
    { json: { asset: A, buffers: [{ byteLength: 2 }], bufferViews: [{ buffer: 0, byteLength: 2 }], accessors: [{ bufferView: 0, componentType: 5121, count: 2, type: "SCALAR" }],
      nodes: [{ name: "arm" }],
      animations: [{ name: "walk", samplers: [{ input: 0, output: 0 }], channels: [{ sampler: 0, target: { node: 0, path: "rotation" } }] },
        { name: "run", samplers: [{ input: 0, output: 0 }], channels: [{ sampler: 0, target: { node: 0, path: "translation" } }] }] }, bin: [7, 8] },
    { json: { asset: A, buffers: [{ byteLength: 10 }], bufferViews: [{ buffer: 0, byteLength: 6 }, { buffer: 0, byteLength: 2, byteOffset: 8 }],
      accessors: [{ bufferView: 0, componentType: 5121, count: 6, type: "SCALAR" }, { bufferView: 1, componentType: 5121, count: 2, type: "SCALAR" }],
      nodes: [{ name: "root" }, { name: "arm" }],
      animations: [{ name: "idle", samplers: [{ input: 0, output: 0 }], channels: [{ sampler: 0, target: { node: 1, path: "weights" } }] },
        { name: "walk", samplers: [{ input: 1, output: 1 }], channels: [{ sampler: 0, target: { node: 1, path: "rotation" } }] },
        { name: "run", samplers: [{ input: 1, output: 1 }], channels: [{ sampler: 0, target: { node: 1, path: "translation" } }] }] }, bin: [1, 2, 3, 4, 5, 6, 0, 0, 7, 8] }],
  ["a node takes the fields the patch sets; TRS and matrix exclude each other",
    { json: { asset: A, nodes: [{ name: "a", matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }, { name: "b", translation: [1, 2, 3], scale: [2, 2, 2] }, { name: "c", translation: [4, 5, 6] }] }, bin: [] },
    { json: { asset: A, nodes: [{ name: "a", rotation: [0, 0, 1, 0] }, { name: "b", matrix: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 1, 2, 3, 1] }, { name: "c", scale: [3, 3, 3] }] }, bin: [] },
    { json: { asset: A, nodes: [{ name: "a", rotation: [0, 0, 1, 0] }, { name: "b", matrix: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 1, 2, 3, 1] }, { name: "c", translation: [4, 5, 6], scale: [3, 3, 3] }] }, bin: [] }],
  ["materials and meshes by name; textures, images and samplers appended",
    { json: { asset: A, buffers: [{ byteLength: 4 }], bufferViews: [{ buffer: 0, byteLength: 4 }], accessors: [{ bufferView: 0, componentType: 5126, count: 1, type: "SCALAR" }],
      images: [{ uri: "tex/a.png" }], samplers: [{ magFilter: 9729 }], textures: [{ sampler: 0, source: 0 }],
      materials: [{ name: "skin", pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }, { name: "eye" }],
      meshes: [{ name: "body", primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }], nodes: [{ name: "n", mesh: 0 }] }, bin: [0, 0, 128, 63] },
    { json: { asset: A, buffers: [{ byteLength: 4 }], bufferViews: [{ buffer: 0, byteLength: 4 }], accessors: [{ bufferView: 0, componentType: 5126, count: 1, type: "SCALAR" }],
      images: [{ uri: "tex/b.png" }], samplers: [{ magFilter: 9728 }], textures: [{ sampler: 0, source: 0 }],
      materials: [{ name: "skin", pbrMetallicRoughness: { baseColorTexture: { index: 0, texCoord: 0 } }, normalTexture: { index: 0, scale: 1 } }, { name: "glow", emissiveFactor: [1, 1, 1] }],
      meshes: [{ name: "body", primitives: [{ attributes: { POSITION: 0 }, indices: 0, material: 1 }] }] }, bin: [0, 0, 0, 64] },
    { json: { asset: A, buffers: [{ byteLength: 8 }], bufferViews: [{ buffer: 0, byteLength: 4 }, { buffer: 0, byteLength: 4, byteOffset: 4 }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 1, type: "SCALAR" }, { bufferView: 1, componentType: 5126, count: 1, type: "SCALAR" }],
      images: [{ uri: "tex/a.png" }, { uri: "tex/b.png" }], samplers: [{ magFilter: 9729 }, { magFilter: 9728 }], textures: [{ sampler: 0, source: 0 }, { sampler: 1, source: 1 }],
      materials: [{ name: "skin", pbrMetallicRoughness: { baseColorTexture: { index: 1, texCoord: 0 } }, normalTexture: { index: 1, scale: 1 } }, { name: "eye" }, { name: "glow", emissiveFactor: [1, 1, 1] }],
      meshes: [{ name: "body", primitives: [{ attributes: { POSITION: 1 }, indices: 1, material: 2 }] }], nodes: [{ name: "n", mesh: 0 }] }, bin: [0, 0, 128, 63, 0, 0, 0, 64] }],
  ["a patch node takes a new mesh",
    { json: { asset: A, nodes: [{ name: "n" }] }, bin: [] },
    { json: { asset: A, meshes: [{ name: "hat", primitives: [{ attributes: {} }] }], nodes: [{ name: "n", mesh: 0 }] }, bin: [] },
    { json: { asset: A, meshes: [{ name: "hat", primitives: [{ attributes: {} }] }], nodes: [{ name: "n", mesh: 0 }] }, bin: [] }],
  ["a node the base lacks: refused", { json: { asset: A, nodes: [{ name: "a" }] }, bin: [] }, { json: { asset: A, nodes: [{ name: "z" }] }, bin: [] }, "not in the base"],
  ["a name two base nodes share: refused", { json: { asset: A, nodes: [{ name: "a" }, { name: "a" }] }, bin: [] }, { json: { asset: A, nodes: [{ name: "a", scale: [2, 2, 2] }] }, bin: [] }, "more than one base node"],
  ["glTF extensions: refused", { json: { asset: A, nodes: [{ name: "a" }] }, bin: [] }, { json: { asset: A, extensionsUsed: ["KHR_materials_unlit"] }, bin: [] }, "no glTF extensions"],
];

for (const [name, base, patch, want] of MERGE) test(`merge: ${name}`, () => {
  if (typeof want === "string") { assert.throws(() => mergeGlb(glb(base), glb(patch)), (e: Error) => e.message.includes(want)); return; }
  // through the file format both ways, as the dev server reads and serves it
  const got = readGlb(writeGlb(mergeGlb(readGlb(writeGlb(glb(base))), readGlb(writeGlb(glb(patch))))));
  assert.deepEqual(got.json, want.json);
  assert.deepEqual([...got.bin], want.bin);
});

test("merge leaves its base untouched", () => {
  const [, base, patch] = MERGE[1], b = glb(base), before = structuredClone(b.json);
  mergeGlb(b, glb(patch));
  assert.deepEqual(b.json, before);
});

test("patchStats: per list, what a patch adds and changes", () => {
  const [, base, patch] = MERGE[0];
  assert.deepEqual(patchStats(base.json as Gltf, patch.json as Gltf), [
    ["animations", { added: 1, changed: 1 }], ["materials", { added: 0, changed: 0 }], ["meshes", { added: 0, changed: 0 }], ["nodes", { added: 0, changed: 0 }],
  ]);
  const [, b3, p3] = MERGE[2];
  assert.deepEqual(patchStats(b3.json as Gltf, p3.json as Gltf)[1], ["materials", { added: 1, changed: 1 }]);
});

test("glbItems: a patch's entries and the nodes it sets; a whole file all of them", () => {
  const [, base, patch] = MERGE[0];
  assert.deepEqual(glbItems(patch.json as Gltf, true), ["animation walk", "animation run"]);
  assert.deepEqual(glbItems(base.json as Gltf, false), ["animation idle", "animation walk", "node root", "node arm"]);
  assert.deepEqual(glbItems(MERGE[1][2].json as Gltf, true), ["node a", "node b", "node c"]);
});

// full = an edited whole copy: diffGlb keeps what it adds or changes by name, mergeGlb gives it back
for (const [name, base, , want] of MERGE) if (typeof want !== "string") test(`diff: ${name}`, () => {
  const p = diffGlb(glb(base), glb(want));
  assert.ok(p, "a patch");
  assert.equal(diffGlb(mergeGlb(glb(base), p), glb(want)), null, "nothing left to patch");
});

test("diff: nothing differs, or a patch cannot say it (a new node, a new parent, extensions): null", () => {
  const [, base] = MERGE[0];
  assert.equal(diffGlb(glb(base), glb(base)), null);
  const more = glb(base); more.json.nodes!.push({ name: "new" });
  assert.equal(diffGlb(glb(base), more), null);
  const parent = glb(base); parent.json.nodes![0].children = [1];
  assert.equal(diffGlb(glb(base), parent), null);
  const ext = glb(MERGE[1][2] as G); ext.json.extensionsUsed = ["KHR_materials_unlit"];
  assert.equal(diffGlb(glb(MERGE[1][1]), ext), null);
});

test("diff: only what changed; a node that loses its mesh is not patchable", () => {
  const [, base, , want] = MERGE[0], p = diffGlb(glb(base), glb(want as G));
  assert.deepEqual(p?.json.animations?.map((a) => a.name), ["walk", "run"]);
  assert.deepEqual(p?.json.nodes, [{ name: "arm" }]);
  const [, b4, , w4] = MERGE[3];
  assert.equal(diffGlb(glb(w4 as G), glb(b4)), null);
});

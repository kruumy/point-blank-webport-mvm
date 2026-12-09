// [RECRIADO] GLB patches of theater mods: a mod's "<name>.patch.glb" lies over the "<name>.glb" below it (scripts/mods.ts).
// mergeGlb() applies one; diffGlb() makes one from an edited whole copy (scripts/mod-patch.ts, for mod authors).
//
// A patch matches by name: an animation, material or mesh replaces the base's of that name or is added; a node names a
// base node (animation targets, and the fields it sets: translation, rotation, scale, matrix, weights, mesh). It cannot
// add or remove nodes, change the hierarchy, skins, cameras or scenes, nor use glTF extensions.

import { createHash } from "node:crypto";

type Obj = { [k: string]: unknown };
interface Named { name?: string }
interface BufferView { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; target?: number }
interface SparsePart { bufferView: number }
interface Accessor { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; sparse?: { indices: SparsePart; values: SparsePart } }
interface Image extends Named { bufferView?: number }
interface Texture extends Named { sampler?: number; source?: number }
interface Primitive { attributes: Record<string, number>; indices?: number; material?: number; targets?: Record<string, number>[] }
interface Mesh extends Named { primitives: Primitive[] }
interface Node extends Named { mesh?: number; children?: number[]; skin?: number; camera?: number; translation?: number[]; rotation?: number[]; scale?: number[]; matrix?: number[]; weights?: number[] }
interface Animation extends Named {
  samplers: { input: number; output: number }[];
  channels: { sampler: number; target: { node?: number; path: string } }[];
}
export interface Gltf {
  extensionsUsed?: string[];
  buffers?: { byteLength: number; uri?: string }[];
  bufferViews?: BufferView[]; accessors?: Accessor[]; samplers?: Obj[]; images?: Image[]; textures?: Texture[];
  materials?: (Named & Obj)[]; meshes?: Mesh[]; nodes?: Node[]; animations?: Animation[];
  skins?: { joints: number[]; skeleton?: number; inverseBindMatrices?: number }[]; cameras?: Obj[];
  scene?: number; scenes?: { nodes?: number[] }[];
}
export interface Glb { json: Gltf; bin: Uint8Array }

const MAGIC = 0x46546c67, JSON_CHUNK = 0x4e4f534a, BIN_CHUNK = 0x004e4942;
const pad4 = (n: number): number => (n + 3) & ~3;

/** { json, bin } of a GLB file's bytes (bin: the BIN chunk, empty when it has none) */
export function readGlb(buf: Uint8Array): Glb {
  const d = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.length < 12 || d.getUint32(0, true) !== MAGIC || d.getUint32(4, true) !== 2) throw new Error("not a glTF 2.0 GLB");
  let json: Gltf | undefined, bin: Uint8Array = new Uint8Array(0);
  for (let o = 12; o + 8 <= buf.length;) {
    const len = d.getUint32(o, true), type = d.getUint32(o + 4, true), data = buf.subarray(o + 8, o + 8 + len);
    if (type === JSON_CHUNK) json = JSON.parse(new TextDecoder().decode(data)) as Gltf;
    else if (type === BIN_CHUNK) bin = data;
    o += 8 + len;
  }
  if (!json) throw new Error("GLB without a JSON chunk");
  // the chunk is padded to 4 bytes: the buffer is its first byteLength
  return { json, bin: bin.subarray(0, json.buffers?.[0]?.byteLength ?? 0) };
}

export function writeGlb({ json, bin }: Glb): Uint8Array {
  const j = new TextEncoder().encode(JSON.stringify(json));
  const jl = pad4(j.length), bl = bin.length ? pad4(bin.length) : 0;
  const out = new Uint8Array(12 + 8 + jl + (bl ? 8 + bl : 0)), d = new DataView(out.buffer);
  d.setUint32(0, MAGIC, true); d.setUint32(4, 2, true); d.setUint32(8, out.length, true);
  d.setUint32(12, jl, true); d.setUint32(16, JSON_CHUNK, true); out.set(j, 20); out.fill(0x20, 20 + j.length, 20 + jl);
  if (bl) { d.setUint32(20 + jl, bl, true); d.setUint32(24 + jl, BIN_CHUNK, true); out.set(bin, 28 + jl); }
  return out;
}

/** the node fields a patch node sets on the base node of its name */
const NODE_FIELDS = ["translation", "rotation", "scale", "matrix", "weights"] as const;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** `patch` over `base`, by name; see the head of this file. Throws on a patch it cannot apply. */
export function mergeGlb(base: Glb, patch: Glb): Glb {
  const b = structuredClone(base.json), p = patch.json;
  if (p.extensionsUsed?.length) throw new Error(`a patch uses no glTF extensions (it has ${p.extensionsUsed.join(", ")})`);
  if ((b.buffers?.length ?? 0) > 1 || (p.buffers?.length ?? 0) > 1 || [...(b.buffers ?? []), ...(p.buffers ?? [])].some((x) => x.uri !== undefined))
    throw new Error("a patch and its base keep their data in the GLB BIN chunk only");
  const off = pad4(base.bin.length);
  const bin = new Uint8Array(off + patch.bin.length);
  bin.set(base.bin); bin.set(patch.bin, off);
  // the patch's lists, appended: index maps patch -> merged
  const append = <T>(to: T[], from: T[] | undefined, fix: (e: T) => T) => { const at = to.length; for (const e of from ?? []) to.push(fix(e)); return (i: number) => at + i; };
  const view = append(b.bufferViews ??= [], p.bufferViews, (v) => ({ ...v, buffer: 0, byteOffset: (v.byteOffset ?? 0) + off }));
  const acc = append(b.accessors ??= [], p.accessors, (a) => ({
    ...a, ...(a.bufferView !== undefined && { bufferView: view(a.bufferView) }),
    ...(a.sparse && { sparse: { ...a.sparse, indices: { ...a.sparse.indices, bufferView: view(a.sparse.indices.bufferView) }, values: { ...a.sparse.values, bufferView: view(a.sparse.values.bufferView) } } }),
  }));
  const sampler = append(b.samplers ??= [], p.samplers, (s) => s);
  const image = append(b.images ??= [], p.images, (im) => (im.bufferView !== undefined ? { ...im, bufferView: view(im.bufferView) } : im));
  const texture = append(b.textures ??= [], p.textures, (t) => ({ ...t, ...(t.sampler !== undefined && { sampler: sampler(t.sampler) }), ...(t.source !== undefined && { source: image(t.source) }) }));
  // by name: replaces the base's entry of that name, else added. Returns its merged index
  const slot = <T extends Named>(list: T[], e: T): number => {
    const i = e.name === undefined ? -1 : list.findIndex((x) => x.name === e.name);
    if (i < 0) return list.push(e) - 1;
    list[i] = e;
    return i;
  };
  // texture infos are the "...Texture" objects of a material (no extensions in a patch: the core five)
  const retex = (v: unknown): unknown => (Array.isArray(v) ? v.map(retex) : isObj(v)
    ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k.endsWith("Texture") && isObj(x) ? { ...(retex(x) as Obj), index: texture(x.index as number) } : retex(x)]))
    : v);
  const material = (p.materials ?? []).map((m) => slot(b.materials ??= [], retex(m) as Named & Obj));
  const accs = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, i]) => [k, acc(i)]));
  const mesh = (p.meshes ?? []).map((m) => slot(b.meshes ??= [], {
    ...m, primitives: m.primitives.map((q) => ({
      ...q, attributes: accs(q.attributes), ...(q.indices !== undefined && { indices: acc(q.indices) }),
      ...(q.material !== undefined && { material: material[q.material] }), ...(q.targets && { targets: q.targets.map(accs) }),
    })),
  }));
  const nodes = b.nodes ?? [];
  const node = (p.nodes ?? []).map((pn) => {
    const i = pn.name === undefined ? -1 : nodes.findIndex((n) => n.name === pn.name);
    if (i < 0) throw new Error(`patch node ${JSON.stringify(pn.name)} is not in the base`);
    if (nodes.findIndex((n, j) => j > i && n.name === pn.name) >= 0) throw new Error(`patch node ${JSON.stringify(pn.name)} names more than one base node`);
    const n = nodes[i];
    // glTF: a node has a matrix or TRS, never both
    if (pn.matrix) { delete n.translation; delete n.rotation; delete n.scale; }
    if (pn.translation || pn.rotation || pn.scale) delete n.matrix;
    for (const k of NODE_FIELDS) if (pn[k]) n[k] = pn[k];
    if (pn.mesh !== undefined) n.mesh = mesh[pn.mesh];
    return i;
  });
  for (const a of p.animations ?? []) slot(b.animations ??= [], {
    ...a, samplers: a.samplers.map((s) => ({ ...s, input: acc(s.input), output: acc(s.output) })),
    channels: a.channels.map((c) => ({ ...c, target: { ...c.target, ...(c.target.node !== undefined && { node: node[c.target.node] }) } })),
  });
  if (bin.length) b.buffers = [{ ...b.buffers?.[0], byteLength: bin.length }];
  // glTF: a list is left out rather than empty
  for (const [k, v] of Object.entries(b)) if (Array.isArray(v) && !v.length) delete (b as Record<string, unknown>)[k];
  return { json: b, bin };
}

/** what a patch adds to or changes in its base, per list: the MODS panel's "+ new, ~ changed" */
export function patchStats(base: Gltf, patch: Gltf): [string, { added: number; changed: number }][] {
  const count = (from: Named[] | undefined, to: Named[] | undefined) => {
    const have = new Set((to ?? []).map((e) => e.name));
    const changed = (from ?? []).filter((e) => e.name !== undefined && have.has(e.name)).length;
    return { added: (from ?? []).length - changed, changed };
  };
  const set = (patch.nodes ?? []).filter((n) => NODE_FIELDS.some((k) => n[k]) || n.mesh !== undefined).length;
  return [
    ["animations", count(patch.animations, base.animations)], ["materials", count(patch.materials, base.materials)],
    ["meshes", count(patch.meshes, base.meshes)], ["nodes", { added: 0, changed: set }],
  ];
}

/** What a GLB puts in place by name ("animation <name>" ...): a patch its entries and the nodes it sets fields on, a whole
 *  file all of them. Where two mods put the same item, the mod above wins. */
export function glbItems(g: Gltf, patch: boolean): string[] {
  const names = (kind: string, list: Named[] | undefined) => (list ?? []).flatMap((e) => (e.name === undefined ? [] : [`${kind} ${e.name}`]));
  const nodes = patch ? (g.nodes ?? []).filter((n) => NODE_FIELDS.some((k) => n[k]) || n.mesh !== undefined) : g.nodes;
  return [...names("animation", g.animations), ...names("material", g.materials), ...names("mesh", g.meshes), ...names("node", nodes)];
}

// ---- diffGlb: the patch that brings an edited whole copy's named content onto the base

const COMPS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
type NodeFields = Pick<Node, "translation" | "rotation" | "scale" | "matrix" | "weights"> & { mesh?: string };

/** what a GLB holds, by name, as comparable strings: every index resolved to the content it points at */
function view({ json: g, bin }: Glb) {
  const at = <T>(list: T[] | undefined, i: number): T => list![i];
  const span = (a: Accessor) => {
    const v = at(g.bufferViews, a.bufferView!), size = COMPS[a.type] * BYTES[a.componentType], stride = v.byteStride ?? size;
    return { start: (v.byteOffset ?? 0) + (a.byteOffset ?? 0), size, stride, v };
  };
  const accKey = (i: number): string => {
    const a = at(g.accessors, i), { bufferView, byteOffset, ...meta } = a;
    if (bufferView === undefined) return JSON.stringify(meta);
    const { start, size, stride } = span(a), h = createHash("sha1").update(JSON.stringify(meta));
    for (let k = 0; k < a.count; k++) h.update(bin.subarray(start + k * stride, start + k * stride + size));
    return h.digest("hex");
  };
  const viewBytes = (i: number) => { const v = at(g.bufferViews, i), o = v.byteOffset ?? 0; return bin.subarray(o, o + v.byteLength); };
  const imageKey = (i: number) => { const { bufferView, ...im } = at(g.images, i); return [im, bufferView === undefined ? null : createHash("sha1").update(viewBytes(bufferView)).digest("hex")]; };
  const texKey = (i: number) => { const t = at(g.textures, i); return [t.name, t.sampler === undefined ? null : at(g.samplers, t.sampler), t.source === undefined ? null : imageKey(t.source)]; };
  const retex = (v: unknown): unknown => (Array.isArray(v) ? v.map(retex) : isObj(v)
    ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k.endsWith("Texture") && isObj(x) ? { ...(retex(x) as Obj), index: texKey(x.index as number) } : retex(x)]))
    : v);
  const nodeName = (i: number) => at(g.nodes, i).name;
  const accs = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, i]) => [k, accKey(i)]));
  const meshKey = (m: Mesh) => JSON.stringify({ ...m, primitives: m.primitives.map((q) => ({
    ...q, attributes: accs(q.attributes), indices: q.indices === undefined ? null : accKey(q.indices),
    material: q.material === undefined ? null : at(g.materials, q.material).name, targets: q.targets?.map(accs),
  })) });
  const animKey = (a: Animation) => JSON.stringify({ ...a, samplers: a.samplers.map((s) => ({ ...s, input: accKey(s.input), output: accKey(s.output) })),
    channels: a.channels.map((c) => ({ ...c, target: { ...c.target, node: c.target.node === undefined ? null : nodeName(c.target.node) } })) });
  const skinKey = (i: number) => { const s = at(g.skins, i); return JSON.stringify({ ...s, joints: s.joints.map(nodeName), skeleton: s.skeleton === undefined ? null : nodeName(s.skeleton),
    inverseBindMatrices: s.inverseBindMatrices === undefined ? null : accKey(s.inverseBindMatrices) }); };
  // the fields a patch sets (TRS with their defaults, so a transform the edit drops is set back to identity), and the rest
  // of a node, which a patch cannot change
  const fields = (n: Node): NodeFields => ({
    ...(n.matrix ? { matrix: n.matrix } : { translation: n.translation ?? [0, 0, 0], rotation: n.rotation ?? [0, 0, 0, 1], scale: n.scale ?? [1, 1, 1] }),
    ...(n.weights && { weights: n.weights }), ...(n.mesh !== undefined && { mesh: at(g.meshes, n.mesh).name }),
  });
  const shape = (n: Node) => {
    const { name, mesh, matrix, translation, rotation, scale, weights, children, skin, camera, ...rest } = n;
    return JSON.stringify({ ...rest, children: children?.map(nodeName), skin: skin === undefined ? null : skinKey(skin), camera: camera === undefined ? null : at(g.cameras, camera) });
  };
  const byName = <T extends Named>(list: T[] | undefined, key: (e: T) => string) => new Map((list ?? []).map((e) => [e.name, key(e)]));
  const unique = (list: Named[] = []) => list.every((e) => e.name !== undefined) && new Set(list.map((e) => e.name)).size === list.length;
  return {
    // what a patch cannot carry: extensions, outside buffers, sparse data, unnamed or repeated names
    ok: !g.extensionsUsed?.length && (g.buffers?.length ?? 0) <= 1 && !g.buffers?.[0]?.uri && !g.accessors?.some((a) => a.sparse)
      && [g.nodes, g.meshes, g.materials, g.animations].every((l) => unique(l)),
    animations: byName(g.animations, animKey), meshes: byName(g.meshes, meshKey), materials: byName(g.materials, (m) => JSON.stringify(retex(m))),
    fields: byName(g.nodes, (n) => JSON.stringify(fields(n))), shape: byName(g.nodes, shape),
    scenes: JSON.stringify([g.scene ?? null, (g.scenes ?? []).map((s) => ({ ...s, nodes: s.nodes?.map(nodeName) }))]),
    fieldsOf: (name: string | undefined) => fields((g.nodes ?? []).find((n) => n.name === name)!),
  };
}

type Keys = "animations" | "meshes" | "materials" | "fields";
const sameMap = (a: Map<unknown, string>, b: Map<unknown, string>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

/** The patch that mergeGlb()s `base` into what `full` (an edited whole copy) has by name, or null: nothing differs, or `full`
 *  differs where a patch cannot reach (nodes, hierarchy, skins, cameras, scenes, extensions, unnamed or repeated names,
 *  sparse data), and the mod must keep the whole file. What `full` lacks stays the base's: a patch never deletes. */
export function diffGlb(base: Glb, full: Glb): Glb | null {
  const B = view(base), F = view(full), g = full.json;
  if (!B.ok || !F.ok || !sameMap(B.shape, F.shape) || B.scenes !== F.scenes) return null;
  const changed = (k: Keys) => [...F[k]].filter(([n, v]) => B[k].get(n) !== v).map(([n]) => n);
  const nodesSet = changed("fields");
  // a node can take a new mesh but not lose one; its weights the same
  if (nodesSet.some((n) => { const f = F.fieldsOf(n), b = B.fieldsOf(n); return (b.mesh && !f.mesh) || (b.weights && !f.weights); })) return null;
  const anims = changed("animations");
  if (!anims.length && !nodesSet.length && !changed("meshes").length && !changed("materials").length) return null;

  // the patch, built from `full` on demand
  const P: Gltf & { asset: Obj } = { asset: { version: "2.0", generator: "point-blank-webport scripts/mod-patch.ts" } };
  const parts: Uint8Array[] = [];
  let size = 0;
  const memo = (fn: (i: number) => number) => { const m = new Map<number, number>(); return (i: number) => { if (!m.has(i)) m.set(i, fn(i)); return m.get(i)!; }; };
  const bytes = (b: Uint8Array, target?: number, byteStride?: number) => {
    const at = pad4(size);
    parts.push(new Uint8Array(at - size), b); size = at + b.length;
    return (P.bufferViews ??= []).push({ buffer: 0, byteOffset: at, byteLength: b.length, ...(byteStride !== undefined && { byteStride }), ...(target !== undefined && { target }) }) - 1;
  };
  const acc = memo((i) => {
    const a = g.accessors![i];
    if (a.bufferView === undefined) return (P.accessors ??= []).push(a) - 1;
    const v = g.bufferViews![a.bufferView], el = COMPS[a.type] * BYTES[a.componentType], stride = v.byteStride ?? el;
    const start = (v.byteOffset ?? 0) + (a.byteOffset ?? 0), { byteOffset, ...rest } = a;
    return (P.accessors ??= []).push({ ...rest, bufferView: bytes(full.bin.subarray(start, start + stride * (a.count - 1) + el), v.target, v.byteStride) }) - 1;
  });
  const sampler = memo((i) => (P.samplers ??= []).push(g.samplers![i]) - 1);
  const image = memo((i) => {
    const im = g.images![i], v = im.bufferView === undefined ? null : g.bufferViews![im.bufferView];
    return (P.images ??= []).push(v ? { ...im, bufferView: bytes(full.bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength)) } : im) - 1;
  });
  const texture = memo((i) => { const t = g.textures![i]; return (P.textures ??= []).push({ ...t, ...(t.sampler !== undefined && { sampler: sampler(t.sampler) }), ...(t.source !== undefined && { source: image(t.source) }) }) - 1; });
  const retex = (v: unknown): unknown => (Array.isArray(v) ? v.map(retex) : isObj(v)
    ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k.endsWith("Texture") && isObj(x) ? { ...(retex(x) as Obj), index: texture(x.index as number) } : retex(x)]))
    : v);
  const material = memo((i) => (P.materials ??= []).push(retex(g.materials![i]) as Named & Obj) - 1);
  const accs = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, i]) => [k, acc(i)]));
  const mesh = memo((i) => {
    const m = g.meshes![i];
    return (P.meshes ??= []).push({ ...m, primitives: m.primitives.map((q) => ({
      ...q, attributes: accs(q.attributes), ...(q.indices !== undefined && { indices: acc(q.indices) }),
      ...(q.material !== undefined && { material: material(q.material) }), ...(q.targets && { targets: q.targets.map(accs) }),
    })) }) - 1;
  });
  const nodeIdx = new Map<string | undefined, number>();
  const node = (name: string | undefined): number => {
    let i = nodeIdx.get(name);
    if (i === undefined) { i = (P.nodes ??= []).push({ name }) - 1; nodeIdx.set(name, i); }
    return i;
  };
  const index = (list: Named[] | undefined, name: string | undefined) => (list ?? []).findIndex((e) => e.name === name);
  for (const n of changed("materials")) material(index(g.materials, n));
  for (const n of changed("meshes")) mesh(index(g.meshes, n));
  for (const n of nodesSet) {
    const { mesh: m, ...f } = F.fieldsOf(n), i = node(n);
    Object.assign(P.nodes![i], f, m !== undefined && { mesh: mesh(index(g.meshes, m)) });
  }
  for (const n of anims) {
    const a = g.animations![index(g.animations, n)];
    (P.animations ??= []).push({ ...a, samplers: a.samplers.map((s) => ({ ...s, input: acc(s.input), output: acc(s.output) })),
      channels: a.channels.map((c) => ({ ...c, target: { ...c.target, ...(c.target.node !== undefined && { node: node(g.nodes![c.target.node].name) }) } })) });
  }
  const bin = new Uint8Array(size);
  let o = 0;
  for (const p of parts) { bin.set(p, o); o += p.length; }
  if (bin.length) P.buffers = [{ byteLength: bin.length }];
  const patch = { json: P, bin };
  // the patch must give back what `full` has, by name
  const M = view(mergeGlb(base, patch));
  for (const k of ["animations", "meshes", "materials", "fields"] as const)
    if (![...F[k]].every(([n, v]) => M[k].get(n) === v)) throw new Error(`diffGlb: the patch does not give back the ${k} of the full file`);
  return patch;
}

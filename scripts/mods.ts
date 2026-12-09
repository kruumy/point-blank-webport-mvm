// [RECRIADO] Theater mods (dev server): every folder of mvm/mods/ with a mod.json is a mod. The user's Selected list
// (load-order.json, as resource packs: the top mod wins) lays their assets/ trees over public/assets/ for the theater page
// only (src/mods.ts sends that page's /assets/ URLs to /__mvm/assets/), the bottom of the list first:
//  - a .json file: the base copy and every mod's copy merged (scripts/modMerge.ts);
//  - a .glb file: the highest whole copy (base or mod), then each higher mod's "<name>.patch.glb" merged in (scripts/glbPatch.ts);
//  - any other file: the highest mod that has it, else the base.
// Nothing here knows a mod or a content type: a mod is the files it has.
import type { IncomingMessage, ServerResponse } from "node:http";
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { diffStats, idKey, isObj, isReplace, merge, own as ownKey, REPLACE, type Json, type Obj } from "./modMerge.ts";
import { glbItems, mergeGlb, patchStats, readGlb, writeGlb, type Gltf } from "./glbPatch.ts";

const MODS = resolve("mvm/mods");
const BASE = resolve("public/assets");
const ID = /^[\w][\w.-]{0,63}$/;

export interface ModInfo {
  id: string; name: string; version: string; author: string; description: string;
  /** in the Selected list: the theater loads it */
  selected: boolean;
  /** has a mod.js the theater imports */
  code: boolean;
  /** mod.json unreadable: the mod is not loaded */
  error?: string;
}
interface Mod extends ModInfo { assets: string }

const str = (v: unknown, def = ""): string => (typeof v === "string" ? v : def);

/** The Selected list, top first: the top mod wins over those below it. Machine-local (mvm/ is git-ignored). No file yet:
 *  every mod, the last folder name on top (the order before there was a list); a mod folder added later starts unselected. */
const ORDER = join(MODS, "load-order.json");
function readOrder(): string[] | null {
  if (!existsSync(ORDER)) return null;
  try {
    const j = JSON.parse(readFileSync(ORDER, "utf8")) as { selected?: unknown };
    if (Array.isArray(j.selected) && j.selected.every((s) => typeof s === "string")) return j.selected;
  } catch { /* warned below */ }
  console.warn(`[mods] ${ORDER} unreadable: no mod is selected until the MODS panel saves the list again`);
  return [];
}

/** the mods on disk now: the Selected list top first, then the others by folder name; a bad mod.json lists the mod with
 *  its error, never selected */
export function scanMods(): Mod[] {
  const all = !existsSync(MODS) ? [] : readdirSync(MODS, { withFileTypes: true })
    .filter((e) => e.isDirectory() && ID.test(e.name) && existsSync(join(MODS, e.name, "mod.json")))
    .map((e) => e.name).sort()
    .map((id): Mod => {
      const dir = join(MODS, id);
      const base = { id, name: id, version: "", author: "", description: "", selected: false, code: existsSync(join(dir, "mod.js")), assets: join(dir, "assets") };
      try {
        const m = JSON.parse(readFileSync(join(dir, "mod.json"), "utf8")) as Record<string, unknown>;
        return { ...base, name: str(m.name, id), version: str(m.version), author: str(m.author), description: str(m.description) };
      } catch (e) {
        return { ...base, error: `mod.json: ${String(e)}` };
      }
    });
  const ok = new Map(all.filter((m) => !m.error).map((m) => [m.id, m]));
  const top = [...new Set(readOrder() ?? [...ok.keys()].reverse())].flatMap((id) => { const m = ok.get(id); return m ? [{ ...m, selected: true }] : []; });
  return [...top, ...all.filter((m) => !top.some((t) => t.id === m.id))];
}

let loaded = scanMods();
/** the selected mods in the order they are laid over the base: the bottom of the list first, so the top one wins */
const active = () => loaded.filter((m) => m.selected).reverse();

// one path segment of a URL, already decoded: no \ (a Windows separator, from %5C), no : (a drive or a stream), no NUL
const SEG = /^[^\\:\0]+$/;
/** "a/b.glb" under the assets tree, or null for anything that could leave it */
function relPath(p: string): string | null {
  const segs = p.split("/").filter(Boolean);
  return segs.length && segs.every((s) => SEG.test(s) && s !== "." && s !== "..") ? segs.join(sep) : null;
}

const fileIn = (root: string, rel: string): string | null => {
  const f = join(root, rel);
  try { return statSync(f).isFile() ? f : null; } catch { return null; }
};

/** the copies of a tree file, base first then each active mod: what the overlay serves from */
const sources = (rel: string): string[] => [BASE, ...active().map((m) => m.assets)].map((r) => fileIn(r, rel)).filter((f): f is string => !!f);

const readJson = (f: string): Json => JSON.parse(readFileSync(f, "utf8")) as Json;

// merged JSON by its sources and their mtimes: indexes are megabytes and asked for once per page
const merged = new Map<string, { key: string; body: string }>();
// a mod's file that does not parse is left out (warned, and listed by /__mvm/mods), so one bad mod cannot break the page;
// the base's still throws, as the plain static server would fail it. null: no source parsed
function mergedJson(rel: string, files: string[]): string | null {
  const key = files.map((f) => `${f}@${statSync(f).mtimeMs}`).join("|");
  const hit = merged.get(rel);
  if (hit?.key === key) return hit.body;
  let acc: Json | undefined;
  for (const f of files) {
    let j: Json;
    try { j = readJson(f); } catch (e) {
      if (f === fileIn(BASE, rel)) throw e;
      console.warn(`[mods] ${f} left out: ${String(e)}`);
      continue;
    }
    acc = acc === undefined && f === fileIn(BASE, rel) ? j : merge(acc, j);
  }
  const body = acc === undefined ? null : JSON.stringify(acc);
  if (body !== null) merged.set(rel, { key, body });
  return body;
}

/** "a/b.patch.glb" -> "a/b.glb": the file a GLB patch changes */
const patchTarget = (rel: string): string => rel.replace(/\.patch\.glb$/i, ".glb");

/** a GLB's layers: the last whole copy (base or mod), then the patches of the mods after it, in order. A patch with no
 *  copy below it is left out. A 256 px texture mirror (src/assetLod.ts, "<kind>/models_lod/<file>") takes the patches of
 *  the file it mirrors */
function glbLayers(rel: string): string[] {
  const patch = rel.replace(/^(chars|weapons)[\\/]models_lod(?=[\\/])/i, "$1").replace(/\.glb$/i, ".patch.glb");
  let out: string[] = [];
  for (const r of [BASE, ...active().map((m) => m.assets)]) {
    const whole = fileIn(r, rel), p = r === BASE ? null : fileIn(r, patch);
    if (whole) out = [whole];
    if (p && out.length) out.push(p);
  }
  return out;
}

// patched GLBs by their layers and mtimes, as merged JSON
const patched = new Map<string, { key: string; body: Uint8Array }>();
// a patch that does not apply is left out (warned), as a mod JSON that does not parse; the copy below it still throws
function patchedGlb(rel: string, files: string[]): Uint8Array {
  const key = files.map((f) => `${f}@${statSync(f).mtimeMs}`).join("|");
  const hit = patched.get(rel);
  if (hit?.key === key) return hit.body;
  let glb = readGlb(readFileSync(files[0]));
  for (const f of files.slice(1)) {
    try { glb = mergeGlb(glb, readGlb(readFileSync(f))); } catch (e) { console.warn(`[mods] ${f} left out: ${String(e)}`); }
  }
  const body = writeGlb(glb);
  patched.set(rel, { key, body });
  return body;
}

/** a GLB's JSON chunk, without reading its binary data */
function glbJson(f: string): Gltf {
  const fd = openSync(f, "r");
  try {
    const head = Buffer.alloc(20);
    readSync(fd, head, 0, 20, 0);
    const all = Buffer.alloc(20 + head.readUInt32LE(12));
    readSync(fd, all, 0, all.length, 0);
    return readGlb(all).json;
  } finally { closeSync(fd); }
}

const TYPES: Record<string, string> = {
  ".json": "application/json", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".bin": "application/octet-stream",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml",
  ".dds": "application/octet-stream", ".ktx2": "image/ktx2", ".ogg": "audio/ogg", ".wav": "audio/wav", ".mp3": "audio/mpeg",
  ".css": "text/css", ".ttf": "font/ttf", ".otf": "font/otf", ".woff": "font/woff", ".woff2": "font/woff2", ".txt": "text/plain",
  ".js": "text/javascript", ".mjs": "text/javascript",
};

function sendBody(req: IncomingMessage, res: ServerResponse, type: string, body: string | Uint8Array): void {
  res.setHeader("Content-Type", type);
  res.setHeader("Content-Length", Buffer.byteLength(body));
  res.setHeader("Cache-Control", "no-cache");
  res.end(req.method === "HEAD" ? undefined : body);
}

function sendFile(req: IncomingMessage, res: ServerResponse, file: string): void {
  res.setHeader("Content-Type", TYPES[extname(file).toLowerCase()] ?? "application/octet-stream");
  res.setHeader("Content-Length", statSync(file).size);
  res.setHeader("Cache-Control", "no-cache");
  if (req.method === "HEAD") { res.end(); return; }
  createReadStream(file).pipe(res);
}

/** GET|HEAD /__mvm/assets/<path>: the overlay */
export function serveAsset(req: IncomingMessage, res: ServerResponse, path: string): void {
  const rel = relPath(path);
  const files = rel ? sources(rel) : [];
  if (!rel || !files.length) { res.statusCode = 404; res.end("Not Found"); return; }
  // every mod JSON goes through the merge, even with no base copy: that also resolves its "$replace" values
  if (rel.toLowerCase().endsWith(".json") && files[files.length - 1] !== fileIn(BASE, rel)) {
    const body = mergedJson(rel, files);
    if (body === null) { res.statusCode = 404; res.end("Not Found"); return; }
    sendBody(req, res, "application/json", body);
    return;
  }
  const layers = rel.toLowerCase().endsWith(".glb") ? glbLayers(rel) : [];
  if (layers.length > 1) { sendBody(req, res, TYPES[".glb"], patchedGlb(rel, layers)); return; }
  sendFile(req, res, files[files.length - 1]);
}

/** GET /__mvm/mods/<id>/<file>.js: a mod's code (mod.js and the modules it imports), from the mod folder outside its assets */
export function serveModCode(req: IncomingMessage, res: ServerResponse, id: string, path: string): void {
  const mod = active().find((m) => m.id === id), rel = relPath(path);
  const file = mod && rel && /\.m?js$/i.test(rel) && rel.split(sep)[0].toLowerCase() !== "assets" ? fileIn(join(MODS, id), rel) : null;
  if (!file) { res.statusCode = 404; res.end("Not Found"); return; }
  sendFile(req, res, file);
}

export interface ModReport extends ModInfo {
  files: number; bytes: number;
  /** base files this mod's own copy replaces whole (other JSON files and GLB patches merge instead) */
  overrides: number;
  /** per merged JSON file or GLB patch: what it adds to the base's copy, per collection (JSON path, or glTF list) */
  changes: { file: string; path: string; added: number; changed: number }[];
  /** the items ("<file> › <item>") this selected mod and another selected one both put in place: the one above wins */
  conflicts: { mod: string; wins: boolean; items: string[] }[];
}

function walk(dir: string, rel = ""): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? walk(join(dir, e.name), r) : e.isFile() ? [r] : [];
  });
}

// reports by the mod's tree (file list, sizes, times) and the base copies it is measured against: a big mod is walked
// once per change, not on each login page
const reports = new Map<string, { key: string; report: ModReport; files: string[] }>();
function report(m: Mod): ModReport {
  const { assets, ...info } = m;
  const files = walk(assets);
  const st = files.map((f) => statSync(join(assets, f)));
  const bases = files.map((f) => fileIn(BASE, patchTarget(f).split("/").join(sep)));
  const key = `${files.length}|${st.reduce((s, x) => s + x.size, 0)}|${Math.max(0, ...st.map((x) => x.mtimeMs))}|`
    + bases.map((b) => (b ? statSync(b).mtimeMs : "-")).join(",");
  const hit = reports.get(m.id);
  if (hit?.key === key) return { ...hit.report, ...info };
  const out: ModReport = { ...info, files: files.length, bytes: st.reduce((s, x) => s + x.size, 0), overrides: 0, changes: [], conflicts: [] };
  for (const [i, f] of files.entries()) {
    const base = bases[i], lower = f.toLowerCase(), own = join(assets, f);
    if (!base) { // a file the base lacks is new content, counted in `files`; a patch of one changes only a mod below that has it
      if (patchTarget(f) !== f) out.changes.push({ file: f, path: `no ${patchTarget(f)} in the base: it changes nothing unless a mod below has one`, added: 0, changed: 0 });
      continue;
    }
    if (!lower.endsWith(".json") && patchTarget(f) === f) { out.overrides++; continue; }
    try {
      const j = lower.endsWith(".json") ? readJson(own) : null;
      if (isReplace(j ?? undefined)) { out.overrides++; continue; } // a JSON file replaced whole
      const stats = j !== null ? diffStats(readJson(base), j) : patchStats(glbJson(base), glbJson(own));
      for (const [path, c] of stats) if (c.added || c.changed) out.changes.push({ file: f, path, ...c });
    } catch (e) {
      out.changes.push({ file: f, path: `unreadable: ${String(e)}`, added: 0, changed: 0 });
    }
  }
  reports.set(m.id, { key, report: out, files });
  return out;
}

/** What a mod's file puts in place, by item -> value: a JSON file the paths it sets, a GLB its items (each mod's own
 *  value), any other file itself. `whole`: the file replaces everything below it (a whole GLB or other file, a JSON file
 *  that is one "$replace"). */
interface Put { whole: boolean; items: Map<string, string> }
const WHOLE = "the whole file";
/** The values a mod's JSON `mod` puts over `base`, by path ("chars[id=x].hp"): two mods that set one path to different
 *  values conflict, and the mod above wins. List entries are claimed through their identity, so mods adding different
 *  entries never meet; lists without one claim nothing (their members stack); a REPLACE is one value. */
export function claims(base: Json | undefined, mod: Json, path = "", out = new Map<string, string>()): Map<string, string> {
  const at = (k: string) => (path ? `${path}.${k}` : k);
  if (isReplace(mod)) out.set(path, JSON.stringify(mod[REPLACE]));
  else if (isObj(mod)) for (const [k, v] of Object.entries(mod)) claims(ownKey(base, k), v, at(k), out);
  else if (Array.isArray(mod)) {
    const b = Array.isArray(base) ? base : [], k = idKey(b, mod);
    if (k) {
      const have = new Map(b.map((e) => [(e as Obj)[k], e]));
      for (const e of mod) { const id = (e as Obj)[k]; claims(have.get(id), e, `${path}[${k}=${String(id)}]`, out); }
    }
  } else out.set(path, JSON.stringify(mod));
  return out;
}
function putOf(m: Mod, f: string): Put {
  const own = join(m.assets, f.split("/").join(sep)), lower = f.toLowerCase();
  if (lower.endsWith(".json")) {
    const base = fileIn(BASE, f.split("/").join(sep)), j = readJson(own);
    // a file replaced whole sets every value it holds, so a mod above it that sets one of them differently conflicts
    return isReplace(j) ? { whole: true, items: claims(undefined, j[REPLACE]) } : { whole: false, items: claims(base ? readJson(base) : undefined, j) };
  }
  const patch = patchTarget(f) !== f;
  if (lower.endsWith(".glb")) return { whole: !patch, items: new Map(glbItems(glbJson(own), patch).map((i) => [i, m.id])) };
  return { whole: true, items: new Map([[WHOLE, m.id]]) };
}

// conflicts by the Selected list and each mod's report key: read once per change
let conflictCache: { key: string; byMod: Map<string, ModReport["conflicts"]> } | null = null;
/** `top`: the selected mods, top first. For each file two of them have, what the higher one puts over the lower's */
function conflictsOf(top: Mod[]): Map<string, ModReport["conflicts"]> {
  const key = top.map((m) => `${m.id}:${reports.get(m.id)?.key}`).join("|");
  if (conflictCache?.key === key) return conflictCache.byMod;
  const byMod = new Map<string, ModReport["conflicts"]>(top.map((m) => [m.id, []]));
  const add = (id: string, mod: string, wins: boolean, items: string[]) => {
    const list = byMod.get(id) ?? [], hit = list.find((c) => c.mod === mod && c.wins === wins);
    if (hit) hit.items.push(...items); else list.push({ mod, wins, items });
  };
  // a mod's files by the file they change ("x.patch.glb" changes "x.glb"), top first
  const byFile = new Map<string, { m: Mod; f: string }[]>();
  for (const m of top) for (const f of reports.get(m.id)?.files ?? []) {
    const k = patchTarget(f).toLowerCase();
    byFile.set(k, [...(byFile.get(k) ?? []), { m, f }]);
  }
  for (const list of byFile.values()) {
    if (new Set(list.map((e) => e.m.id)).size < 2) continue;
    let puts: Put[];
    try { puts = list.map(({ m, f }) => putOf(m, f)); } catch { continue; } // an unreadable file: its report says so
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      if (list[i].m === list[j].m) continue;
      const hi = puts[i], lo = puts[j];
      // a whole file hides everything below it; anything else wins item by item, where the lower mod has another value
      const items = hi.whole ? (lo.whole ? [WHOLE] : [...lo.items.keys()])
        : [...hi.items].filter(([k, v]) => lo.items.has(k) && lo.items.get(k) !== v).map(([k]) => k);
      if (!items.length) continue;
      const named = items.map((it) => `${patchTarget(list[i].f)} › ${it || "(all of it)"}`);
      add(list[i].m.id, list[j].m.id, true, named);
      add(list[j].m.id, list[i].m.id, false, named);
    }
  }
  conflictCache = { key, byMod };
  return byMod;
}

/** GET /__mvm/mods: rescans mvm/mods (a mod added or edited shows up without a restart) and reports each one, the
 *  Selected list top first, then the others */
export function listMods(): ModReport[] {
  loaded = scanMods();
  merged.clear();
  patched.clear();
  const out = loaded.map((m) => (m.error ? { ...(({ assets: _, ...i }) => i)(m), files: 0, bytes: 0, overrides: 0, changes: [], conflicts: [] } : report(m)));
  const conflicts = conflictsOf(loaded.filter((m) => m.selected));
  return out.map((r) => ({ ...r, conflicts: conflicts.get(r.id) ?? [] }));
}

/** PUT /__mvm/mods { "selected": [mod ids, top first] }: saves the Selected list. null when it is not a list of loadable
 *  mods, each once */
export function saveOrder(body: unknown): ModReport[] | null {
  const ids = typeof body === "object" && body !== null ? (body as { selected?: unknown }).selected : undefined;
  const ok = new Set(scanMods().filter((m) => !m.error).map((m) => m.id));
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string" && ok.has(id)) || new Set(ids).size !== ids.length) return null;
  mkdirSync(MODS, { recursive: true });
  const tmp = `${ORDER}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ selected: ids }, null, 2)}\n`);
  renameSync(tmp, ORDER);
  return listMods();
}

/** names of the subfolders of `dir` in the base and every active mod (the overlay's listing of one folder) */
export function overlayDirs(dir: string): string[] {
  const rel = relPath(dir);
  if (!rel) return [];
  return [...new Set([BASE, ...active().map((m) => m.assets)].flatMap((r) => {
    const d = join(r, rel);
    return existsSync(d) ? readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : [];
  }))];
}

/** a file of the overlay (base or the last mod that has it), or null */
export function overlayFile(path: string): string | null {
  const rel = relPath(path);
  return (rel && sources(rel).at(-1)) || null;
}

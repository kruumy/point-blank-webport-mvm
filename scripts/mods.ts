// [RECRIADO] Theater mods (dev server): every folder of mvm/mods/ with a mod.json is a mod. Its assets/ tree lies
// over public/assets/ for the theater page only (src/mods.ts sends that page's /assets/ URLs to /__mvm/assets/):
//  - a .json file: the base copy and every mod's copy merged (scripts/modMerge.ts);
//  - any other file: the last mod (folder name order) that has it, else the base.
// Nothing here knows a mod or a content type: a mod is the files it has.
import type { IncomingMessage, ServerResponse } from "node:http";
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { diffStats, merge, type Json } from "./modMerge.ts";

const MODS = resolve("mvm/mods");
const BASE = resolve("public/assets");
const ID = /^[\w][\w.-]{0,63}$/;

export interface ModInfo {
  id: string; name: string; version: string; author: string; description: string;
  enabled: boolean;
  /** has a mod.js the theater imports */
  code: boolean;
  /** mod.json unreadable: the mod is not loaded */
  error?: string;
}
interface Mod extends ModInfo { assets: string }

const str = (v: unknown, def = ""): string => (typeof v === "string" ? v : def);

/** the mods on disk now, in load order; a bad mod.json lists the mod with its error, unloaded */
export function scanMods(): Mod[] {
  if (!existsSync(MODS)) return [];
  return readdirSync(MODS, { withFileTypes: true })
    .filter((e) => e.isDirectory() && ID.test(e.name) && existsSync(join(MODS, e.name, "mod.json")))
    .map((e) => e.name).sort()
    .map((id): Mod => {
      const dir = join(MODS, id);
      const base = { id, name: id, version: "", author: "", description: "", enabled: false, code: existsSync(join(dir, "mod.js")), assets: join(dir, "assets") };
      try {
        const m = JSON.parse(readFileSync(join(dir, "mod.json"), "utf8")) as Record<string, unknown>;
        return { ...base, name: str(m.name, id), version: str(m.version), author: str(m.author), description: str(m.description), enabled: m.enabled !== false };
      } catch (e) {
        return { ...base, error: `mod.json: ${String(e)}` };
      }
    });
}

let loaded = scanMods();
const active = () => loaded.filter((m) => m.enabled && !m.error);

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

const TYPES: Record<string, string> = {
  ".json": "application/json", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".bin": "application/octet-stream",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml",
  ".dds": "application/octet-stream", ".ktx2": "image/ktx2", ".ogg": "audio/ogg", ".wav": "audio/wav", ".mp3": "audio/mpeg",
  ".css": "text/css", ".ttf": "font/ttf", ".otf": "font/otf", ".woff": "font/woff", ".woff2": "font/woff2", ".txt": "text/plain",
  ".js": "text/javascript", ".mjs": "text/javascript",
};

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
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-cache");
    res.end(req.method === "HEAD" ? undefined : body);
    return;
  }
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
  /** base files this mod's own copy replaces (JSON files merge instead) */
  overrides: number;
  /** per merged JSON file: what it adds to the base's copy, per collection (JSON path) */
  json: { file: string; path: string; added: number; changed: number }[];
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
const reports = new Map<string, { key: string; report: ModReport }>();
function report(m: Mod): ModReport {
  const { assets, ...info } = m;
  const files = walk(assets);
  const st = files.map((f) => statSync(join(assets, f)));
  const bases = files.map((f) => fileIn(BASE, f.split("/").join(sep)));
  const key = `${files.length}|${st.reduce((s, x) => s + x.size, 0)}|${Math.max(0, ...st.map((x) => x.mtimeMs))}|`
    + bases.map((b) => (b ? statSync(b).mtimeMs : "-")).join(",");
  const hit = reports.get(m.id);
  if (hit?.key === key) return { ...hit.report, ...info };
  const out: ModReport = { ...info, files: files.length, bytes: st.reduce((s, x) => s + x.size, 0), overrides: 0, json: [] };
  for (const [i, f] of files.entries()) {
    const base = bases[i];
    if (!base) continue; // a file the base lacks is new content, counted in `files`
    if (!f.toLowerCase().endsWith(".json")) { out.overrides++; continue; }
    try {
      for (const [path, c] of diffStats(readJson(base), readJson(join(assets, f)))) out.json.push({ file: f, path, ...c });
    } catch (e) {
      out.json.push({ file: f, path: `unreadable: ${String(e)}`, added: 0, changed: 0 });
    }
  }
  reports.set(m.id, { key, report: out });
  return out;
}

/** GET /__mvm/mods: rescans mvm/mods (a mod added or edited shows up without a restart) and reports each one */
export function listMods(): ModReport[] {
  loaded = scanMods();
  merged.clear();
  return loaded.map((m) => (m.error ? { ...(({ assets: _, ...i }) => i)(m), files: 0, bytes: 0, overrides: 0, json: [] } : report(m)));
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

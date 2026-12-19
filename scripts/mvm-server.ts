import type { Plugin } from "vite";
import type { IncomingMessage, ServerResponse } from "node:http";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { constants as zconst, gunzip } from "node:zlib";
import { basename, join, resolve } from "node:path";
import type { DemoInfo } from "../src/mvm/demo.ts";
import type { AeCameraKey, CameraOrigin } from "../src/mvm/aeCamera.ts";
import { deltaDecode, deltaValid } from "../src/mvm/frameDelta.ts";
import { BYTES_PER_PIXEL } from "../src/mvm/pixelFormat.ts";
import { listMods, overlayDirs, overlayFile, saveOrder, serveAsset, serveModCode } from "./mods.ts";

const ROOT = resolve("mvm");
const DIRS = { demos: join(ROOT, "demos"), looks: join(ROOT, "looks"), movies: join(ROOT, "movies") };
// stored files by kind: theater looks (src/mvm/looks.ts) are kept like the demos
const STORES: Record<string, string> = { demos: ".pbdemo", looks: ".json" };
// names come from the page: one plain file name, never a path
const SAFE = /^[\w][\w.-]{0,150}$/;
// Windows device names: "nul.pbdemo" passes SAFE but opens the device, not a file
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const safe = (n: string) => SAFE.test(n) && !RESERVED.test(n);

// IWXMVM's video codecs (CaptureManager.cpp): the ProRes profiles at q 1
const prores = (profile: number, pix: string) => ({ ext: "mov", args: ["-c:v", "prores", "-profile:v", String(profile), "-q:v", "1", "-pix_fmt", pix] });
const CODECS: Record<string, { ext: string; args: string[] }> = {
  prores4444xq: prores(5, "yuv444p10le"),
  prores4444: prores(4, "yuv444p10le"),
  prores422hq: prores(3, "yuv422p10le"),
  prores422: prores(2, "yuv422p10le"),
  prores422lt: prores(1, "yuv422p10le"),
};

interface Job {
  proc: ChildProcessWithoutNullStreams; file: string; log: string; done: Promise<number>;
  /** the page keeps a few uploads in flight, so frames can arrive out of order: written strictly by index */
  next: number; pending: Map<number, { data: Buffer; written: () => void }>; writing: boolean;
  /** the latest drainFrames run: done once every frame it could write is written (end waits for it: early frames are answered unwritten) */
  drained: Promise<void>;
  /** a frame's bytes */
  size: number;
  /** frames come as deltas of the one before (src/mvm/frameDelta.ts): the last frame written, zeros before the first; null: whole */
  prev: Uint8Array | null;
  /** the render's After Effects camera (cameras), kept alive by this job's frames */
  camera: string | null;
  idle?: ReturnType<typeof setTimeout>;
}
// a page that went away mid-render (reload, closed tab) sends no end: its ffmpeg is finished with the frames it got
const IDLE_MS = 120_000;
function keepAlive(jid: string, job: Job): void {
  clearTimeout(job.idle);
  job.idle = setTimeout(() => { jobs.delete(jid); job.proc.stdin.end(); }, IDLE_MS);
  if (job.camera) cameraAlive(job.camera);
}
const jobs = new Map<string, Job>();
/** a render's After Effects camera (src/mvm/aeCamera.ts), written when the page sends its keys at the end */
interface CameraJob { file: string; name: string; w: number; h: number; fps: number; idle?: ReturnType<typeof setTimeout> }
const cameras = new Map<string, CameraJob>();
// as the ffmpeg jobs: a page gone mid-render never sends the keys. A camera-only render has no frames to refresh it: it gets an hour,
// more than its 2,000,000-key cap takes (it draws nothing: about 900 frames a second measured)
const CAMERA_ONLY_MS = 3_600_000;
function cameraAlive(id: string, ms = IDLE_MS): void {
  const c = cameras.get(id);
  if (!c) return;
  clearTimeout(c.idle);
  c.idle = setTimeout(() => cameras.delete(id), ms);
}

/** [RECRIADO] an After Effects script: a one-node camera keyed every frame, added to the open comp */
function aeCameraJsx(c: CameraJob, origin: CameraOrigin, keys: AeCameraKey[]): string {
  return `// Point Blank theater camera (${c.w} x ${c.h}, ${c.fps} fps, ${keys.length} frames). In After Effects, open the comp,
// then File > Scripts > Run Script File and pick this file: it adds the camera, keyed from the comp's start.
// 1 px is 1 cm and ${origin === "map" ? "the map's origin" : "the camera's first frame"} is at the frame's centre; the comp should be ${c.w} x ${c.h} for it to line up.
(function () {
  var comp = app.project.activeItem;
  if (!(comp instanceof CompItem)) { alert("Open a comp first: the camera goes into it."); return; }
  var K = ${JSON.stringify(keys.map((k) => k.map((v) => +v.toFixed(4))))};
  var t = [], p = [], o = [], z = [], i;
  for (i = 0; i < K.length; i++) { t.push(i / ${c.fps}); p.push([K[i][0], K[i][1], K[i][2]]); o.push([K[i][3], K[i][4], K[i][5]]); z.push(K[i][6]); }
  app.beginUndoGroup("Point Blank camera");
  // named as the render's files (<name><n>_camera), and as long as its keys
  var cam = comp.layers.addCamera(${JSON.stringify(c.name)}, [${c.w / 2}, ${c.h / 2}]);
  cam.inPoint = 0;
  cam.outPoint = Math.min(K.length / ${c.fps}, comp.duration);
  cam.autoOrient = AutoOrientType.NO_AUTO_ORIENT;
  cam.property("ADBE Transform Group").property("ADBE Position").setValuesAtTimes(t, p);
  cam.property("ADBE Transform Group").property("ADBE Orientation").setValuesAtTimes(t, o);
  cam.property("ADBE Camera Options Group").property("ADBE Camera Zoom").setValuesAtTimes(t, z);
  app.endUndoGroup();
})();
`;
}
export const isCameraKeys = (v: unknown): v is AeCameraKey[] => Array.isArray(v) && v.length >= 1 && v.length <= 2_000_000
  && v.every((k) => Array.isArray(k) && k.length === 7 && k.every(Number.isFinite));

// the demo browser asks for every listed demo: each file is read once per change, not on every open
const infoCache = new Map<string, { mtime: number; size: number; info: DemoInfo }>();
const gunzipAsync = promisify(gunzip);
// async: a long match's demo would otherwise hold up every other dev request while it unpacks
async function demoInfo(file: string): Promise<DemoInfo> {
  const st = statSync(file), hit = infoCache.get(file);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.info;
  // a demo cut short (crash mid-write) still lists: what decodes is read, a torn line is skipped
  const lines = (await gunzipAsync(await readFile(file), { finishFlush: zconst.Z_SYNC_FLUSH })).toString("utf8").split("\n").filter(Boolean);
  const head = JSON.parse(lines[0]) as { map: string; mode: string; date: string; pov: string; len?: number; actors?: DemoInfo["players"] };
  const players = new Map<string, DemoInfo["players"][number]>();
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.includes('"k":"state"')) continue;
    // only a new actor's line is parsed: a match is hundreds of thousands of state lines
    const id = /"id":"((?:[^"\\]|\\.)*)"/.exec(l)?.[1];
    if (id === undefined || players.has(JSON.parse(`"${id}"`))) continue;
    const s = parseLine<{ s: { id: string; name: string; team: number } }>(l)?.s;
    if (s) players.set(s.id, { id: s.id, name: s.name, team: s.team });
  }
  // a scene's actors added in the theater (src/mvm/scene.ts) are in its header; its objects (`kind`) are no players
  for (const a of head.actors ?? []) if (!(a as { kind?: string }).kind) players.set(a.id, { id: a.id, name: a.name, team: a.team });
  let dur = 0;
  for (let i = lines.length - 1; i > 0 && !dur; i--) dur = parseLine<{ t: number }>(lines[i])?.t ?? 0;
  dur = Math.max(dur, head.len ?? 0);
  const info = { map: head.map, mode: head.mode, date: head.date, pov: head.pov, dur, players: [...players.values()] };
  infoCache.set(file, { mtime: st.mtimeMs, size: st.size, info });
  return info;
}

function parseLine<T>(l: string): T | null {
  try { return JSON.parse(l) as T; } catch { return null; }
}

function body(req: IncomingMessage): Promise<Buffer> {
  return new Promise((ok, fail) => {
    const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => parts.push(c));
    req.on("end", () => ok(Buffer.concat(parts)));
    req.on("error", fail);
  });
}

function send(res: ServerResponse, code: number, data?: unknown): void {
  res.statusCode = code;
  if (data === undefined) { res.end(); return; }
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(data));
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://local");
  const parts = url.pathname.replace(/^\/__mvm\/?/, "").split("/").map(decodeURIComponent);
  const [kind, name] = parts;
  const m = req.method ?? "GET";

  if (kind === "skies" && m === "GET") { // maps with an exported sky (realLevel loadSky), the mods' too
    return send(res, 200, overlayDirs("maps").filter((d) => overlayFile(`maps/${d}/sky/sky.glb`)));
  }
  // theater mods (scripts/mods.ts): the asset overlay, the list, a mod's code
  if (kind === "assets" && (m === "GET" || m === "HEAD")) return serveAsset(req, res, parts.slice(1).join("/"));
  if (kind === "mods" && m === "GET") return name ? serveModCode(req, res, name, parts.slice(2).join("/")) : send(res, 200, listMods());
  if (kind === "mods" && m === "PUT" && !name) { // the MODS panel's Selected list
    let j: unknown;
    try { j = JSON.parse((await body(req)).toString("utf8")); } catch { return send(res, 400, { error: "not JSON" }); }
    const mods = saveOrder(j);
    return mods ? send(res, 200, mods) : send(res, 400, { error: "selected: a list of installed mod ids, each once" });
  }

  if (kind === "demos" || kind === "looks") {
    const dir = DIRS[kind], ext = STORES[kind];
    mkdirSync(dir, { recursive: true });
    if (!name) {
      const list = readdirSync(dir).filter((f) => f.endsWith(ext)).map((f) => {
        const st = statSync(join(dir, f));
        return { name: f, size: st.size, mtime: st.mtimeMs };
      }).sort((a, b) => b.mtime - a.mtime);
      return send(res, 200, list);
    }
    if (!safe(name) || !name.endsWith(ext)) return send(res, 400, { error: "bad name" });
    const file = join(dir, name);
    if (m === "GET") {
      if (!existsSync(file)) return send(res, 404);
      if (kind === "demos" && url.searchParams.has("info")) {
        try { return send(res, 200, await demoInfo(file)); } catch (e) { return send(res, 422, { error: String(e) }); }
      }
      res.setHeader("Content-Type", "application/octet-stream");
      createReadStream(file).pipe(res);
      return;
    }
    if (m === "PUT") {
      // a crash or full disk mid-write must not leave the old demo cut short: the new one replaces it whole
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, await body(req));
      renameSync(tmp, file);
      return send(res, 200, { name });
    }
    if (m === "DELETE") {
      if (!existsSync(file)) return send(res, 404);
      rmSync(file);
      infoCache.delete(file);
      return send(res, 200);
    }
    if (m === "POST") { // rename: ?to=<new name>.pbdemo, never onto another demo
      const to = url.searchParams.get("to") ?? "";
      if (!safe(to) || !to.endsWith(ext)) return send(res, 400, { error: "bad name" });
      if (!existsSync(file)) return send(res, 404);
      if (existsSync(join(dir, to))) return send(res, 409, { error: "a demo with that name already exists" });
      renameSync(file, join(dir, to));
      infoCache.delete(file);
      return send(res, 200, { name: to });
    }
    return send(res, 405);
  }

  if (kind === "render" && m === "POST") {
    const id = url.searchParams.get("id") ?? "";
    if (name === "start") {
      // passes: the theater's render passes (src/mvm/passes.ts), one ffmpeg each, fed the same frame numbers
      type Pass = { name: string; input: keyof typeof BYTES_PER_PIXEL; alpha: boolean; delta: boolean };
      // camera: also an After Effects script of the render's camera (the passes may then be none)
      const o = JSON.parse((await body(req)).toString("utf8")) as { w: number; h: number; fps: number; codec: string; name: string; passes: Pass[]; camera: boolean };
      const codec = CODECS[o.codec];
      const ok = (v: number, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;
      const passOk = (p: Pass) => /^[a-z]+(-[a-z]+){0,3}$/.test(p.name) && p.name.length <= 40 && Object.hasOwn(BYTES_PER_PIXEL, p.input) && typeof p.alpha === "boolean" && typeof p.delta === "boolean";
      if (!codec || !ok(o.w, 16, 7680) || !ok(o.h, 16, 4320) || o.w % 2 || o.h % 2 || !ok(o.fps, 1, 1000) || !safe(o.name)
        || typeof o.camera !== "boolean" || !Array.isArray(o.passes) || !ok(o.passes.length, o.camera ? 0 : 1, 8) || !o.passes.every(passOk) || new Set(o.passes.map((p) => p.name)).size !== o.passes.length) return send(res, 400, { error: "bad render settings" });
      if (o.passes.length && spawnSync(FFMPEG, ["-version"], { stdio: "ignore" }).error) return send(res, 503, { error: "ffmpeg not found" });
      mkdirSync(DIRS.movies, { recursive: true });
      const fileOf = (n: number, p: Pass) => join(DIRS.movies, `${o.name}${n}${p.name === "default" ? "" : `_${p.name}`}.${codec.ext}`);
      // a number any file of an earlier or running render holds is taken, whatever its passes were: one number, one render, never overwritten
      // lower case: Windows file names are case-insensitive; running renders: their ffmpeg may not have made the file yet
      const lc = o.name.toLowerCase(), names = [...readdirSync(DIRS.movies), ...[...jobs.values(), ...cameras.values()].map((j) => basename(j.file))];
      const taken = new Set(names.map((f) => f.toLowerCase()).filter((f) => f.startsWith(lc)).map((f) => /^(\d+)[._]/.exec(f.slice(lc.length))?.[1]));
      let n = 1;
      while (taken.has(String(n))) n++;
      let camera: string | null = null;
      if (o.camera) {
        camera = Math.random().toString(36).slice(2);
        cameras.set(camera, { file: join(DIRS.movies, `${o.name}${n}_camera.jsx`), name: `${o.name}${n}_camera`, w: o.w, h: o.h, fps: o.fps });
        cameraAlive(camera, o.passes.length ? IDLE_MS : CAMERA_ONLY_MS);
      }
      const started = o.passes.map((p) => {
        const file = fileOf(n, p), size = o.w * o.h * BYTES_PER_PIXEL[p.input];
        // a matte survives only in the 4444 profiles' alpha plane
        const args = p.alpha && codec.args.includes("yuv444p10le") ? codec.args.map((a) => (a === "yuv444p10le" ? "yuva444p10le" : a)) : codec.args;
        // the page sends the rows top first (flipped on the GPU)
        const proc = spawn(FFMPEG, ["-y", "-f", "rawvideo", "-pix_fmt", p.input, "-s", `${o.w}x${o.h}`, "-r", String(o.fps), "-i", "-",
          ...args, "-r", String(o.fps), file]);
        const job: Job = { proc, file, log: "", done: new Promise((ok) => { proc.on("close", (c) => ok(c ?? -1)); proc.on("error", () => ok(-1)); }), next: 0, pending: new Map(), writing: false, drained: Promise.resolve(),
          size, prev: p.delta ? new Uint8Array(size) : null, camera };
        proc.on("error", (e) => { job.log += `\n${String(e)}`; }); // a failed spawn: unhandled, it would take the dev server down
        proc.stderr.on("data", (d: Buffer) => { job.log = (job.log + d.toString()).slice(-4000); });
        proc.stdin.on("error", () => {}); // ffmpeg died: the next frame / end reports it
        const jid = Math.random().toString(36).slice(2);
        jobs.set(jid, job);
        keepAlive(jid, job);
        return { id: jid, file };
      });
      return send(res, 200, { jobs: started, camera });
    }
    const cam = cameras.get(id);
    if (cam && (name === "camera" || name === "abort")) {
      cameras.delete(id);
      clearTimeout(cam.idle);
      if (name === "abort") return send(res, 200);
      let b: { origin?: unknown; keys?: unknown };
      try { b = JSON.parse((await body(req)).toString("utf8")) as typeof b; } catch { return send(res, 400, { error: "not JSON" }); }
      const { origin, keys } = b ?? {};
      if ((origin !== "map" && origin !== "start") || !isCameraKeys(keys)) return send(res, 400, { error: "camera: { origin: map | start, keys: [x, y, z, orientation x, y, z, zoom] per frame }" });
      writeFileSync(cam.file, aeCameraJsx(cam, origin, keys), { flag: "wx" }); // wx: one number, one render, never overwritten
      return send(res, 200, { file: cam.file });
    }
    const job = jobs.get(id);
    if (!job) return send(res, 404, { error: "no such render" });
    if (name === "frame") {
      const n = Number(url.searchParams.get("n"));
      if (!Number.isInteger(n) || job.pending.size > 64) return send(res, 400, { error: "bad frame index" });
      // the page sends each frame once; a repeat is its retry of an upload this end already has (the answer was lost)
      if (n < job.next || job.pending.has(n)) { await body(req); return send(res, 200); }
      keepAlive(id, job);
      const data = await body(req);
      if (job.prev ? !deltaValid(job.size, data) : data.length !== job.size) return send(res, 400, { error: `bad frame data: ${data.length} bytes for a ${job.size}-byte frame` });
      // ended or aborted while this frame uploaded: nothing would ever answer it
      if (!jobs.has(id)) return send(res, 410, { error: "render ended" });
      if (job.proc.exitCode !== null) return send(res, 500, { error: job.log });
      // only the frame written next waits for it (the page's backpressure); a later one is answered once held, as holding it would hold
      // its connection: with all six the browser keeps to a host held so, the frame they wait for could never arrive
      const early = n > job.next;
      const written = new Promise<void>((done) => { job.pending.set(n, { data, written: done }); drainFrames(job); });
      if (!early) await written;
      return job.proc.exitCode === null ? send(res, 200) : send(res, 500, { error: job.log });
    }
    if (name === "end" || name === "abort") {
      jobs.delete(id);
      clearTimeout(job.idle);
      if (name === "abort") job.proc.kill();
      else { await job.drained; job.proc.stdin.end(); }
      const code = await job.done;
      // frames still held for an earlier index never get written: answer them
      for (const f of job.pending.values()) f.written();
      job.pending.clear();
      if (name === "abort") rmSync(job.file, { force: true }); // a killed ffmpeg leaves a .mov without its index
      return send(res, code === 0 || name === "abort" ? 200 : 500, { file: job.file, code, log: code === 0 ? "" : job.log });
    }
  }
  send(res, 404);
}

function drainFrames(job: Job): void {
  if (job.writing) return;
  job.writing = true;
  job.drained = (async () => {
    for (let f = job.pending.get(job.next); f; f = job.pending.get(job.next)) {
      job.pending.delete(job.next++);
      const frame = job.prev ? (job.prev = deltaDecode(job.prev, f.data)) : f.data;
      // ffmpeg gone: no drain will ever come
      if (!job.proc.stdin.write(frame)) await Promise.race([new Promise((ok) => job.proc.stdin.once("drain", ok)), job.done]);
      f.written();
    }
    job.writing = false; // in the tick of the last look: a frame queued after it starts a new run
  })();
}

const FFMPEG = process.env.FFMPEG || "ffmpeg";

/** [RECRIADO] Dev-server half of the movie maker (src/mvm): demos on disk under mvm/, and the offline render piped into the
 * user's own ffmpeg (FFMPEG, else PATH). Local only (Vite dev server); nothing here runs in a production build. */
export function mvmServer(): Plugin {
  return {
    name: "pb-mvm",
    apply: "serve",
    configureServer(s) {
      s.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith("/__mvm/")) return next();
        // whatever interface the dev server listens on (vite.config host): disk writes and ffmpeg stay this machine's
        // Host and Origin too: another site open in the browser calls from 127.0.0.1 as well
        const ip = req.socket.remoteAddress ?? "", host = req.headers.host ?? "", origin = req.headers.origin;
        let hostName = "";
        try { hostName = new URL(`http://${host}`).hostname; } catch { /* bad Host: refused below */ }
        if (!(ip === "::1" || ip === "::ffff:127.0.0.1" || ip.startsWith("127.")) || !["localhost", "127.0.0.1", "[::1]"].includes(hostName)
          || (origin && origin !== `http://${host}`)) return send(res, 403);
        handle(req, res).catch((e: unknown) => send(res, 500, { error: String(e) }));
      });
    },
  };
}

// node --test scripts/test/renderFrames.test.ts  (needs ffmpeg on PATH)
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deltaEncode } from "../../src/mvm/frameDelta.ts";

const W = 1920, H = 1080, LUMA = [30, 60, 90, 120, 150, 180, 210];
const ffmpeg = !spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).error;

/** a flat yuv422p frame of luma `y`: big enough that ffmpeg's pipe fills, so the server waits on its drain */
function frame(y: number): Uint8Array<ArrayBuffer> {
  const f = new Uint8Array(W * H * 2).fill(128);
  f.fill(y, 0, W * H);
  return f;
}

test("frames sent out of order are answered without waiting on the ones before, and all reach the file before end closes it",
  { skip: !ffmpeg && "ffmpeg not on PATH", timeout: 120_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "pb-render-")), cwd = process.cwd();
    process.chdir(dir); // the server writes under ./mvm, fixed when it loads
    const srv = createServer();
    try {
      const { mvmServer } = await import("../mvm-server.ts");
      let use: (req: IncomingMessage, res: ServerResponse, next: () => void) => void = () => {};
      (mvmServer().configureServer as (s: unknown) => void)({ middlewares: { use: (f: typeof use) => { use = f; } } });
      srv.on("request", (req, res) => use(req, res, () => { res.statusCode = 404; res.end(); }));
      await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
      const api = `http://127.0.0.1:${(srv.address() as { port: number }).port}/__mvm/render`;
      const post = (path: string, body: BodyInit) => fetch(`${api}/${path}`, { method: "POST", body });

      const passes = [{ name: "default", input: "yuv422p", alpha: false, delta: false }, { name: "wireframe", input: "yuv422p", alpha: false, delta: true }];
      const start = await post("start", JSON.stringify({ w: W, h: H, fps: 30, codec: "prores422lt", name: "t", passes, camera: false }));
      assert.equal(start.status, 200);
      const { jobs } = await start.json() as { jobs: { id: string; file: string }[] };
      const frames = LUMA.map(frame);
      // as the upload worker makes them: whole, or each the delta of the frame before it
      const bodies = passes.map((p) => frames.map((f, i) => p.delta ? deltaEncode(f, frames[i - 1] ?? new Uint8Array(f.length)) : f));
      for (const [k, j] of jobs.entries()) {
        const send = async (n: number) => assert.equal((await post(`frame?id=${j.id}&n=${n}`, new Blob([bodies[k][n]]))).status, 200);
        // the later frames first, last first: each is answered at once, or this await would never return
        for (let n = LUMA.length - 1; n >= 0; n--) await send(n);
        // at once, while the later frames (answered unwritten) are still going into ffmpeg
        assert.equal((await post(`end?id=${j.id}`, "")).status, 200);
      }
      for (const j of jobs) {
        // decoded as sent (yuv422p): its luma bytes as they were, not stretched to full range
        const out = spawnSync("ffmpeg", ["-v", "error", "-i", j.file, "-f", "rawvideo", "-pix_fmt", "yuv422p", "-"], { maxBuffer: 64 << 20 });
        const lumas = Array.from({ length: out.stdout.length / (W * H * 2) }, (_, i) => out.stdout[i * W * H * 2 + W * H / 2]);
        assert.equal(lumas.length, LUMA.length, `${j.file}: frames`);
        lumas.forEach((y, i) => assert.ok(Math.abs(y - LUMA[i]) <= 2, `${j.file} frame ${i}: luma ${y}`));
      }
    } finally {
      srv.close();
      process.chdir(cwd);
      rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); // an ffmpeg that just ended may still hold its file
    }
  });

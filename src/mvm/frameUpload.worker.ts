/// <reference lib="webworker" />
import { deltaEncode } from "./frameDelta";

/** [RECRIADO] one render stream's uploads off the page's thread: each frame as its delta (frameDelta.ts), in the order given */
export type UploadIn = { url: string } | { n: number; bytes: Uint8Array<ArrayBuffer> };
export type UploadOut = { n: number; error: string | null };

let url = "", prev: Uint8Array | null = null;

self.onmessage = (e: MessageEvent<UploadIn>) => {
  const m = e.data;
  if ("url" in m) { url = m.url; return; }
  // encoded at once, so the deltas chain in order; the uploads may finish in any order (the server orders them)
  const body = deltaEncode(m.bytes, prev ?? new Uint8Array(m.bytes.length));
  prev = m.bytes;
  // a Blob body uploads ~8x faster than the typed array itself in Chromium; but the blob store (~2 GB here, freed only
  // by a GC the tiny Blob objects never prompt) runs out on long renders: that frame goes again as the bytes themselves
  const post = (b: BodyInit) => fetch(`${url}&n=${m.n}`, { method: "POST", body: b });
  void post(new Blob([body])).catch(() => post(body)).then(
    async (r) => ({ n: m.n, error: r.ok ? null : String((await r.json().catch(() => ({})) as { error?: string }).error ?? r.status) }),
    (err: unknown) => ({ n: m.n, error: String(err) }),
  ).then((out: UploadOut) => self.postMessage(out));
};

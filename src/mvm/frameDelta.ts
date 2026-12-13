/** [RECRIADO] a render frame as the blocks that changed since its stream's previous frame (both ends start from zeros): a bitmap
 * of the blocks, then the changed ones in order. Empty and still areas (mattes, the HUD, sky, a wireframe's black) cost nothing
 * to upload. Shared by the page (frameUpload.worker.ts) and the dev server (scripts/mvm-server.ts). */
export const BLOCK = 1024;

const blocks = (size: number) => Math.ceil(size / BLOCK);
const span = (i: number, size: number) => Math.min(BLOCK, size - i * BLOCK);

/** `cur` and `prev`: the same length, a multiple of 4 (every pixel format is, at the even sizes the server allows) */
export function deltaEncode(cur: Uint8Array, prev: Uint8Array): Uint8Array<ArrayBuffer> {
  if (cur.length !== prev.length || cur.length % 4) throw new Error("frame size changed");
  const a = new Uint32Array(cur.buffer, cur.byteOffset, cur.length / 4), b = new Uint32Array(prev.buffer, prev.byteOffset, prev.length / 4);
  const nb = blocks(cur.length), out = new Uint8Array(Math.ceil(nb / 8) + cur.length);
  let o = Math.ceil(nb / 8);
  for (let i = 0; i < nb; i++) {
    const s = i * BLOCK, e = s + span(i, cur.length);
    for (let j = s / 4; j < e / 4; j++) {
      if (a[j] === b[j]) continue;
      out[i >> 3] |= 1 << (i & 7);
      out.set(cur.subarray(s, e), o);
      o += e - s;
      break;
    }
  }
  return out.subarray(0, o);
}

/** whether `data` is a delta of a `size`-byte frame (checked before it is queued: decoding waits for the frames before it) */
export function deltaValid(size: number, data: Uint8Array): boolean {
  const nb = blocks(size);
  let o = Math.ceil(nb / 8);
  if (data.length < o) return false;
  for (let i = 0; i < nb; i++) if (data[i >> 3] & (1 << (i & 7))) o += span(i, size);
  return o === data.length;
}

/** the frame `data` (deltaValid) makes of `prev`, as a new array */
export function deltaDecode(prev: Uint8Array, data: Uint8Array): Uint8Array {
  const frame = new Uint8Array(prev), nb = blocks(frame.length);
  let o = Math.ceil(nb / 8);
  for (let i = 0; i < nb; i++) {
    if (!(data[i >> 3] & (1 << (i & 7)))) continue;
    const n = span(i, frame.length);
    frame.set(data.subarray(o, o + n), i * BLOCK);
    o += n;
  }
  return frame;
}

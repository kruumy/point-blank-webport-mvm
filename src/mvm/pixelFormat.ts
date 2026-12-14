/** a render pass's bytes as its ffmpeg stream takes them (rawvideo -pix_fmt, rows top first), and their size a pixel. Shared by the
 * page (passes.ts, theater.ts) and the dev server (scripts/mvm-server.ts) */
export const BYTES_PER_PIXEL = { rgba: 4, rgb24: 3, yuv422p: 2, gray16le: 2 } as const;
export type PixelFormat = keyof typeof BYTES_PER_PIXEL;

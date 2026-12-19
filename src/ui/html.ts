/** text -> HTML text or a quoted attribute value */
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** an rgb (0-1, clamped) -> a colour input's "#rrggbb" */
export const rgbHex = (c: readonly number[]): string => `#${c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("")}`;
/** a colour input's "#rrggbb" -> rgb (0-1) */
export const hexRgb = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];

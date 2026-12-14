import type { Look } from "./looks";

/** the focus distance (m) at which inFocus is the sharp depth (post.ts's blur; theater.ts: the manual focus' default and the slider's hint) */
export const DOF_REF = 10;

/** depth of field (post.ts), saved with the looks: mode 0 off, 1 manual distance, 2 under the mouse, 3 a player, 4 the nearest
 * player; inFocus = the depth (m) that stays sharp around a focus DOF_REF m away (scaled with the distance: the blur looks the same at any), blur growing past it, capped at maxBlur (% of the image height); near / far scale it in front of / behind the
 * focus; angle / stretch stretch it along a direction; speed = mouse focus easing (1/s) */
export const DOF_DEFAULT = { mode: 0, focus: DOF_REF, speed: 5, inFocus: 1, maxBlur: 1, near: 1, far: 1, angle: 0, stretch: 1 };
export type Dof = typeof DOF_DEFAULT;
/** each value's range: the theater's sliders, and what a file may set */
export const DOF_RANGE: { [K in keyof Dof]: [number, number] } = {
  mode: [0, 4], focus: [0.2, 100], speed: [0.5, 30], inFocus: [0.1, 2], maxBlur: [0, 5], near: [0, 3], far: [0, 3], angle: [-90, 90], stretch: [1, 4],
};

const HEX = /^#[0-9a-f]{6}$/i;

/** `cur` with each of its keys the file sets, with the right type; a key the file leaves out keeps its value */
function known<T extends object>(j: unknown, cur: T): T {
  // keyed by name at run time: no static type for that
  const src = (typeof j === "object" && j ? j : {}) as Record<string, unknown>, out: Record<string, unknown> = { ...(cur as Record<string, unknown>) };
  for (const [k, v] of Object.entries(cur)) {
    const x = src[k];
    const ok = typeof x === "number" ? Number.isFinite(x) : typeof x === "string" && (k === "sky" ? /^[\w-]*$/.test(x) : HEX.test(x));
    if (ok && typeof x === typeof v) out[k] = x;
  }
  return out as T;
}

/** [RECRIADO] a look file written over the current settings: the look at its top level, the depth of field under "dof"; only what
 * the file sets changes (held to DOF_RANGE), the rest stays as it is */
export function parseLook(j: unknown, cur: Look, dofCur: Dof): { look: Look; dof: Dof } {
  const d = known((j as { dof?: unknown } | null)?.dof, dofCur);
  for (const k of Object.keys(DOF_RANGE) as (keyof Dof)[]) d[k] = Math.min(DOF_RANGE[k][1], Math.max(DOF_RANGE[k][0], d[k]));
  d.mode = Math.round(d.mode);
  return { look: known(j, cur), dof: d };
}

/** what a look file holds; a player's id is the demo's own, so a player focus is saved as the nearest player */
export const lookFile = (l: Look, dof: Dof) => ({ ...l, dof: { ...dof, mode: dof.mode === 3 ? 4 : dof.mode } });

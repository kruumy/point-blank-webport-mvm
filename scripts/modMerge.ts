// [RECRIADO] JSON rules of the theater mod overlay (scripts/mods.ts): a base index and a mod's copy of it become one.
// Twin of pb-extract-tools lib/mod-json.mjs (pbx mod prune, the inverse): change both together, same test vectors
// (scripts/test/modMerge.test.ts and test/mod-json.test.mjs there).
export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type Obj = { [k: string]: Json };

/** fields that name an array element, in order of preference */
const IDS = ["id", "itemId", "name", "key"];

export const isObj = (v: Json | undefined): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const canon = (v: Json): string => JSON.stringify(v);
// own keys only: "__proto__" is a key JSON.parse keeps, and a plain o[k] / `=` on it reaches the prototype instead
const has = (o: Obj, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
export const own = (o: Json | undefined, k: string): Json | undefined => (isObj(o) && has(o, k) ? o[k] : undefined);
const put = (o: Obj, k: string, v: Json): void => { Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true }); };

/** the first of IDS that every element of both arrays has as a string or number, unique within each array; null when there
 *  is none (an array without one is a list: a mod's adds its new members, unless the mod wraps it in REPLACE) */
export function idKey(a: Json[], b: Json[]): string | null {
  const all = [...a, ...b];
  if (!all.length || !all.every(isObj)) return null;
  const unique = (arr: Json[], k: string) => new Set(arr.map((e) => (e as Obj)[k])).size === arr.length;
  return IDS.find((k) => all.every((e) => { const v = (e as Obj)[k]; return typeof v === "string" || typeof v === "number"; })
    && unique(a, k) && unique(b, k)) ?? null;
}

/** a mod's { "$replace": v } puts v in place of the base's value whole: how a mod changes a list rather than adds to it */
export const REPLACE = "$replace";
export const isReplace = (v: Json | undefined): v is Obj => isObj(v) && Object.keys(v).length === 1 && has(v, REPLACE);

/** `mod` over `base` (undefined: none), the mod always winning: objects key by key, arrays of identified entries by identity,
 *  other arrays gain the mod's new members, REPLACE and anything else are the mod's value. The result holds no REPLACE. */
export function merge(base: Json | undefined, mod: Json): Json {
  if (isReplace(mod)) return merge(undefined, mod[REPLACE]);
  if (isObj(mod)) {
    const b: Obj = isObj(base) ? base : {};
    const out: Obj = { ...b };
    for (const [k, v] of Object.entries(mod)) put(out, k, merge(own(b, k), v));
    return out;
  }
  if (Array.isArray(mod)) {
    const b = Array.isArray(base) ? base : [];
    const k = idKey(b, mod);
    if (!k) {
      const seen = new Set(b.map(canon));
      return [...b, ...mod.filter((e) => !seen.has(canon(e))).map((e) => merge(undefined, e))];
    }
    const out = b.slice();
    const at = new Map(out.map((e, i) => [(e as Obj)[k], i]));
    for (const e of mod) {
      const id = (e as Obj)[k], i = at.get(id);
      if (i === undefined) { at.set(id, out.length); out.push(merge(undefined, e)); } else out[i] = merge(out[i], e);
    }
    return out;
  }
  return mod;
}

export interface Counts { added: number; changed: number }

/** What `mod` adds or changes in `base`, per collection: a top-level object or array value of the file ("" = a root array)
 *  -> its entries (keys or elements) that are new, and those the merge changes. Top-level scalars (a "generated" date) count nothing. */
export function diffStats(base: Json | undefined, mod: Json): Map<string, Counts> {
  const out = new Map<string, Counts>();
  const put = (path: string, b: Json | undefined, m: Json) => { const c = entryCounts(b, m); if (c.added || c.changed) out.set(path, c); };
  if (!isObj(mod)) put("", base, mod);
  else for (const [k, v] of Object.entries(mod)) if (v !== null && typeof v === "object") put(k, own(base, k), v);
  return out;
}

function entryCounts(base: Json | undefined, mod: Json): Counts {
  const c: Counts = { added: 0, changed: 0 };
  const entry = (b: Json | undefined, m: Json) => { if (b === undefined) c.added++; else if (canon(merge(b, m)) !== canon(b)) c.changed++; };
  if (isReplace(mod)) entry(base, mod);
  else if (isObj(mod)) for (const [k, v] of Object.entries(mod)) entry(own(base, k), v);
  else if (Array.isArray(mod)) {
    const b = Array.isArray(base) ? base : [], k = idKey(b, mod);
    if (k) { const have = new Map(b.map((e) => [(e as Obj)[k], e])); for (const e of mod) entry(have.get((e as Obj)[k]), e); }
    else { const seen = new Set(b.map(canon)); for (const e of mod) if (!seen.has(canon(e))) c.added++; }
  }
  return c;
}

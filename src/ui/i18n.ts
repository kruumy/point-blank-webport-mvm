// PT-BR strings for the exported UI.
//
// Source of truth: public/assets/ui/cross/strings.json, exported by pb-extract-tools export-classic-ui.mjs from
// Clients/PBCross String_Brazil.txt (STBL_IDX_KEY =, the client's real PT-BR translation table).
import { UI_BASE } from "./assets.ts";

type StringsDict = Record<string, string>;

let dict: StringsDict | null = null;
let loading: Promise<StringsDict> | null = null;

/** Fetches public/assets/ui/cross/strings.json once. Call before the first tOr(). */
export function loadStrings(): Promise<StringsDict> {
  if (dict) return Promise.resolve(dict);
  if (!loading) {
    loading = fetch(`${UI_BASE}/cross/strings.json`)
      .then(res => { if (!res.ok) throw new Error(`cross/strings.json: HTTP ${res.status}`); return res.json() as Promise<StringsDict>; })
      .then(d => {
        // app rebrand: the client texts name the game "Point Blank"
        for (const k in d) if (typeof d[k] === "string") d[k] = d[k].replace(/Point Blank( Brasil)?/g, "Project Blackout");
        return (dict = d);
      });
  }
  return loading;
}

/** The string of `key`; `fallback` when missing or not loaded yet. */
export function tOr(key: string, fallback: string): string {
  const v = dict?.[key];
  return v === undefined ? fallback : v;
}

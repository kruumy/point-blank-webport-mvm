// [RECRIADO] Theater mods, page half. The dev server (scripts/mods.ts) lays the selected mods of mvm/mods/ over public/assets/;
// importing this module sends the page's /assets/ URLs there, and enableMods() runs each selected mod's mod.js. main.ts imports it
// first: some modules fetch as they load (game/charGender.ts), and jsonOnce would keep the Cross copy for the whole page.
import { installFetchHooks, setAssetOverlay } from "./assetMap.ts";
import { installDomHooks } from "./assetBoot.ts";
import type { ModReport } from "../scripts/mods.ts";
import type { Game } from "./game/game.ts";

export type { ModReport };

/** What a mod's mod.js gets: `export default (api) => { ... }`. No stability promise: the Game is the port's own object. */
export interface ModApi {
  mod: ModReport;
  /** URL of a file of the overlay, e.g. url("chars/index.json") */
  url(path: string): string;
  /** called with each Game the page starts (a demo, a bot match) once it exists */
  onGame(cb: (game: Game) => void): void;
}

const gameHooks: ((game: Game) => void)[] = [];

/** main.ts: the mods' onGame callbacks; a failing one is logged, the game goes on */
export function runGameHooks(game: Game): void {
  for (const cb of gameHooks) {
    try { cb(game); } catch (e) { console.error("[mods] onGame failed", e); }
  }
}

/** the mod list of the dev server */
export async function listMods(): Promise<ModReport[]> {
  try {
    const r = await fetch("/__mvm/mods");
    return r.ok ? ((await r.json()) as ModReport[]) : [];
  } catch { return []; }
}

/** saves the MODS panel's Selected list (mod ids, top first: the top one wins) and returns the list as it now stands */
export async function saveModOrder(selected: string[]): Promise<ModReport[]> {
  const r = await fetch("/__mvm/mods", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ selected }) });
  if (!r.ok) throw new Error(`mods: ${r.status} ${await r.text()}`);
  return (await r.json()) as ModReport[];
}

const overlay = (url: string): string => {
  let u: URL;
  try { u = new URL(url, location.href); } catch { return url; }
  return u.origin === location.origin && u.pathname.startsWith("/assets/") ? `/__mvm${u.pathname}${u.search}` : url;
};

setAssetOverlay(overlay);
installFetchHooks();
installDomHooks();

/** Runs each selected mod's code, the bottom of the list first (as its files: a higher mod's code runs later). */
export async function enableMods(): Promise<ModReport[]> {
  const mods = await listMods();
  for (const m of mods) if (m.error) console.warn(`[mods] ${m.id} not loaded: ${m.error}`);
  const on = mods.filter((m) => m.selected);
  for (const m of [...on].reverse()) {
    if (!m.code) continue;
    try {
      const mod = (await import(/* @vite-ignore */ `/__mvm/mods/${encodeURIComponent(m.id)}/mod.js`)) as { default?: (api: ModApi) => unknown };
      await mod.default?.({ mod: m, url: (p) => `/__mvm/assets/${p.replace(/^\/+/, "")}`, onGame: (cb) => { gameHooks.push(cb); } });
    } catch (e) { console.error(`[mods] ${m.id}: mod.js failed`, e); }
  }
  console.info(`[mods] ${on.length ? on.map((m) => `${m.name} ${m.version}`.trim()).join(", ") : "none"}`);
  return mods;
}

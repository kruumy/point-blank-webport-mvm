// [RECRIADO] Theater mods, page half. The dev server (scripts/mods.ts) lays every mod of mvm/mods/ over public/assets/;
// enableMods() sends this page's /assets/ URLs there, then runs each mod's mod.js. Only the theater page calls it (boot.ts),
// so the game proper never sees a mod: its pages load the Cross files alone.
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

/** main.ts startGame: the mods' onGame callbacks; a failing one is logged, the game goes on */
export function runGameHooks(game: Game): void {
  for (const cb of gameHooks) {
    try { cb(game); } catch (e) { console.error("[mods] onGame failed", e); }
  }
}

/** the mod list of the dev server; [] without one (a production build has no mods) */
export async function listMods(): Promise<ModReport[]> {
  if (!import.meta.env.DEV) return [];
  try {
    const r = await fetch("/__mvm/mods");
    return r.ok ? ((await r.json()) as ModReport[]) : [];
  } catch { return []; }
}

const overlay = (url: string): string => {
  let u: URL;
  try { u = new URL(url, location.href); } catch { return url; }
  return u.origin === location.origin && u.pathname.startsWith("/assets/") ? `/__mvm${u.pathname}${u.search}` : url;
};

/** Before anything of the page loads: the asset overlay, then each mod's code in load order. */
export async function enableMods(): Promise<ModReport[]> {
  const mods = await listMods();
  if (!import.meta.env.DEV) return mods;
  setAssetOverlay(overlay);
  installFetchHooks();
  installDomHooks();
  for (const m of mods) {
    if (m.error) console.warn(`[mods] ${m.id} not loaded: ${m.error}`);
    if (!m.enabled || m.error || !m.code) continue;
    try {
      const mod = (await import(/* @vite-ignore */ `/__mvm/mods/${encodeURIComponent(m.id)}/mod.js`)) as { default?: (api: ModApi) => unknown };
      await mod.default?.({ mod: m, url: (p) => `/__mvm/assets/${p.replace(/^\/+/, "")}`, onGame: (cb) => { gameHooks.push(cb); } });
    } catch (e) { console.error(`[mods] ${m.id}: mod.js failed`, e); }
  }
  const on = mods.filter((m) => m.enabled && !m.error);
  console.info(`[mods] ${on.length ? on.map((m) => `${m.name} ${m.version}`.trim()).join(", ") : "none"}`);
  return mods;
}

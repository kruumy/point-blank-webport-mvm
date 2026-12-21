// [RECRIADO] Theater mods, page half. The dev server (scripts/mods.ts) lays the selected mods of mvm/mods/ over public/assets/;
// importing this module sends the page's /assets/ URLs there, and enableMods() runs each selected mod's mod.js. main.ts imports it
// first: some modules fetch as they load (game/charGender.ts), and jsonOnce would keep the Cross copy for the whole page.
import { installFetchHooks, setAssetOverlay } from "./assetMap.ts";
import { installDomHooks } from "./assetBoot.ts";
import * as THREE from "three";
import type { ModReport } from "../scripts/mods.ts";
import type { Game } from "./game/game.ts";
import type { HeadRule } from "./game/charEquip.ts";

export type { ModReport };

/** What a mod's mod.js gets: `export default (api) => { ... }`. No stability promise: the Game is the port's own object. */
export interface ModApi {
  mod: ModReport;
  /** URL of a file of the overlay, e.g. url("chars/index.json") */
  url(path: string): string;
  /** called with each Game the page starts (a demo, a bot match) once it exists; a function it returns runs when that Game ends */
  onGame(cb: (game: Game) => void | (() => void)): void;
  /** the page's three.js: a mod's module cannot import "three" itself, and a second copy would not mix with the scene */
  THREE: typeof THREE;
  /** lights the meshes under `root` as the game lights a weapon on the floor (the PB character shader, instancing included):
   *  `update` each frame with where it is, for the map's light volume there; `dispose` frees the materials it made */
  pbLit(root: THREE.Object3D): { update(at: THREE.Vector3, dt: number): void; dispose(): void };
  /** how characters take head accessories (equip/index.json): `rule(chara, index)` returns a chara's head (attach node, the GLB
   *  of each entry on it, its default helmet and mask, the head worn under one), or undefined to leave that chara to the mods below and then Cross */
  headgear(rule: HeadRule): void;
}

const gameHooks: ((game: Game) => void | (() => void))[] = [];
let gameEnds: (() => void)[] = [];

/** main.ts: the mods' onGame callbacks; a failing one is logged, the game goes on */
export function runGameHooks(game: Game): void {
  for (const cb of gameHooks) {
    try { const end = cb(game); if (typeof end === "function") gameEnds.push(end); } catch (e) { console.error("[mods] onGame failed", e); }
  }
}

/** main.ts, before the Game is disposed: what the mods' onGame callbacks returned */
export function endGameHooks(): void {
  const ends = gameEnds;
  gameEnds = [];
  for (const end of ends.reverse()) { // the last set up goes first: a higher mod may build on a lower one's
    try { end(); } catch (e) { console.error("[mods] onGame cleanup failed", e); }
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
  let game: Pick<ModApi, "pbLit" | "headgear"> | undefined;
  for (const m of [...on].reverse()) {
    if (!m.code) continue;
    try {
      // not imported: this module goes first, ahead of anything that fetches as it loads
      game ??= { pbLit: (await import("./render/pbLighting.ts")).pbLit, headgear: (await import("./game/charEquip.ts")).addHeadRule };
      const mod = (await import(/* @vite-ignore */ `/__mvm/mods/${encodeURIComponent(m.id)}/mod.js`)) as { default?: (api: ModApi) => unknown };
      await mod.default?.({ mod: m, url: (p) => `/__mvm/assets/${p.replace(/^\/+/, "")}`, onGame: (cb) => { gameHooks.push(cb); }, THREE, ...game });
    } catch (e) { console.error(`[mods] ${m.id}: mod.js failed`, e); }
  }
  console.info(`[mods] ${on.length ? on.map((m) => `${m.name} ${m.version}`.trim()).join(", ") : "none"}`);
  return mods;
}

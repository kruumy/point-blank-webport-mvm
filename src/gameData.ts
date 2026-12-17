// Game data tables pb-extract-tools writes to public/assets/data/*.json (export-weapons, camera/bake-fpscam, export-ai,
// export-sound-rsc). main.ts awaits loadGameData() before anything else, so the tables below are set wherever the game reads them.
import type { PbWeaponBlock } from "./weapons/types.ts";
/** Neck bone (the FPS camera pivot) sampled per clip: 16 samples per cycle, offsets from the posture's idle mean (right, up, forward) */
export interface NeckBob { dur: number; right: number[]; up: number[]; fwd: number[] }
export interface NeckTable {
  /** Neck with the upper 1PV clip only (Root at bind pose): the viewmodel's arms are mounted relative to it */
  neckUpper: [number, number, number];
  /** time-mean Neck, Low_Stand_Idle / Low_Sit_Idle + AttackIdle */
  neckStand: [number, number, number];
  neckSit: [number, number, number];
  bob: { idle: NeckBob; run: NeckBob; walk: NeckBob; sitIdle: NeckBob; sitMove: NeckBob };
}
/** One row of AICharacter.pef (Level_1..10 x AI_1..8) */
export interface AiRow { hp: number; dev: number; atk: number; pre: number; tot: number; ang: number; rng: number; resp: number }
/** Weapon.pef block of one weapon per family, for weapons.json items without a pef block */
export let FAMILY_PB: Readonly<Record<string, PbWeaponBlock>>;
export let PB_NECK: { readonly male: NeckTable; readonly female: NeckTable };
/** level "1".."10" -> the 8 archetype rows */
export let AI_CHARACTER: Readonly<Record<string, readonly AiRow[]>>;
/** clip name (lower case, no .wav) -> [min, max, vol, lvol] of Sound.i3Pack Sound/*.RSC */
export let SOUND_RSC: Readonly<Record<string, readonly number[]>>;

/** data/<name>.json, parsed: fetch in the page, a file read in node tests */
export type ReadData = (name: string) => Promise<unknown>;
const fetchData: ReadData = (name) => fetch(`/assets/data/${name}.json`).then((r) => {
  if (!r.ok) throw new Error(`/assets/data/${name}.json: HTTP ${r.status} (run npm run extract)`);
  return r.json();
});

interface Files {
  familyDefaults: { family: Record<string, PbWeaponBlock> };
  fpsCam: { male: NeckTable; female: NeckTable };
  aiCharacter: Record<string, AiRow[]>;
  soundRsc: { files: Record<string, number[]> };
}

export async function loadGameData(read: ReadData = fetchData): Promise<void> {
  const get = <K extends keyof Files>(k: K) => read(k) as Promise<Files[K]>;
  const [f, cam, ai, rsc] = await Promise.all([get("familyDefaults"), get("fpsCam"), get("aiCharacter"), get("soundRsc")]);
  FAMILY_PB = f.family;
  PB_NECK = cam;
  AI_CHARACTER = ai;
  SOUND_RSC = rsc.files;
}

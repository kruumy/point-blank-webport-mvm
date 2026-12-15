// Game data tables pb-extract-tools writes to public/assets/data/*.json (export-titles, export-missions, export-weapons,
// camera/bake-fpscam, export-ai, export-sound-rsc, match-data). boot.ts awaits loadGameData() before any screen runs, so the
// tables below are set wherever the game reads them; matchData (256 KB, the P2P host's and charaHp's) loads on first use.
import type { MatchData } from "./host/matchCore.ts";
import type { PbWeaponBlock } from "./weapons/types.ts";
import { WEAPON_IDS } from "./net/battle.ts";

/** id = wire id of 2376/2378/2380 (DesignationSet._Type); set = DesignationSet index (name key STR_TBL_DESIGNATION_NAME_NO<set-1>);
 *  plus/minus/add = effect ids; weapon = [AuthWeaponClass, AuthWeaponNumber]; requirements = system_titles */
export interface TitleDef {
  id: number; set: number; apply: number; plus: number[]; minus: number[]; add: number[]; weapon: [number, number][];
  classId: number; ribbon: number; ensign: number; medal: number; master: number; rank: number; slot: number; req1: number; req2: number;
}
/** [reqType, missionType, map, limit, weaponClass, weaponNumber] of a client .mqf card task */
export type MissionTaskDef = readonly [req: number, type: number, map: number, limit: number, weaponClass: number, weaponNumber: number];
export interface MissionCardDef { gold: number; exp: number; badge: number; tasks: readonly MissionTaskDef[] }
/** the Info+ popup's final item: 2017 ItemID, web item id (icon; 0 = none) and the client's name */
export interface MissionPrizeDef { id: number; webId: number; name: string }
/** id = CardSetId (Quest.pef); price / totals / bonus = Quest.pef CardSet; cards = the set's .mqf (file = its name) */
export interface MissionSetDef {
  id: number; key: string; name: string; price: number; totalExp: number; totalPoint: number; bonusExp: number; bonusPoint: number;
  bonusMaster: number; bonusItems: number[]; prizes: readonly MissionPrizeDef[]; file: string; questType: number; tpl: string; cover: number;
  cards: readonly MissionCardDef[];
}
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

export let TITLES: readonly TitleDef[];
/** title ids in the order of the 2017 tree buttons */
export let TREE_NODES: readonly number[];
/** effect id -> [DESIGNATION_ID name, DesignationValue.pef key] */
export let EFFECTS: Readonly<Record<number, readonly [string, string]>>;
export let AUTHORITY_EFFECTS: readonly number[];
export let EFFECT_VALUES: Readonly<Record<string, number>>;
export let MISSION_SETS: readonly MissionSetDef[];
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
  titles: { titles: TitleDef[]; treeNodes: number[]; effects: Record<number, [string, string]>; authorityEffects: number[]; effectValues: Record<string, number> };
  missions: { sets: MissionSetDef[] };
  familyDefaults: { family: Record<string, PbWeaponBlock> };
  fpsCam: { male: NeckTable; female: NeckTable };
  aiCharacter: Record<string, AiRow[]>;
  soundRsc: { files: Record<string, number[]> };
}

export async function loadGameData(read: ReadData = fetchData): Promise<void> {
  const get = <K extends keyof Files>(k: K) => read(k) as Promise<Files[K]>;
  // the game runs without missions, so old or incomplete assets only warn
  const missions = get("missions").catch((e: unknown): Files["missions"] => { console.warn("[assets] no missions:", e); return { sets: [] }; });
  const [t, m, f, cam, ai, rsc] = await Promise.all([get("titles"), missions, get("familyDefaults"), get("fpsCam"), get("aiCharacter"), get("soundRsc")]);
  ({ titles: TITLES, treeNodes: TREE_NODES, effects: EFFECTS, authorityEffects: AUTHORITY_EFFECTS, effectValues: EFFECT_VALUES } = t);
  MISSION_SETS = m.sets;
  FAMILY_PB = f.family;
  PB_NECK = cam;
  AI_CHARACTER = ai;
  SOUND_RSC = rsc.files;
}

let match: Promise<MatchData> | null = null;
/** Server.Match's static data, once per page. The client names a hit's weapon by name (net/battle.ts weaponIdOfName: WEAPON_IDS
 *  first): each WEAPON_IDS id joins the group of the first weapons.json id of its name (groupByName). */
export function loadMatchData(read: ReadData = fetchData): Promise<MatchData> {
  return (match ??= (read("matchData") as Promise<MatchData & { groupByName: Record<string, number> }>).then(({ groupByName, ...data }) => {
    const weaponGroup = { ...data.weaponGroup };
    for (const [name, id] of Object.entries(WEAPON_IDS)) if (groupByName[name] !== undefined) weaponGroup[id] = groupByName[name];
    return { ...data, weaponGroup };
  }).catch((e: unknown) => { match = null; throw e; }));
}

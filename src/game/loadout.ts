// Match loadout helpers: which character model an equipped itemId uses. Pure (no three / DOM): used by charModel.ts, viewmodel.ts, game.ts and Node smokes.
import type { Team } from "./types";

/** A chars/index.json entry (pb-extract-tools export-batch.mjs): `itemId` = the item the model was exported for, `itemIds` = all. */
export interface CharaLike {
  name: string;
  team?: string;
  itemId?: number | null;
  itemIds?: number[] | null;
}

/**
 * Basic characters every account owns (server Data/Temps/Basic.xml, system_template_items): red 601001 REBEL_Male +
 * 601003 Tarantula, blue 602002 SWAT_Male + 602004 Keen Eyes (equipped defaults are the plain male models).
 * The fallback of a side with no (or no exported) character is the first basic one that has a model.
 */
export const BASIC_CHARAS: Readonly<Record<Team, readonly number[]>> = { 0: [601001, 601003], 1: [602002, 602004] };

export type CharaSource = "itemId" | "basic" | "team" | "any" | "none";

const teamName = (team: Team) => (team === 0 ? "red" : "blue");

function byItem<E extends CharaLike>(list: readonly E[], itemId: number): E | undefined {
  return list.find((c) => c.itemId === itemId) ?? list.find((c) => c.itemIds?.includes(itemId));
}

/**
 * Character entry for an equipped itemId (chara_red_side / chara_blue_side, RESPAWN 5138 pair). Missing itemId or no
 * model for it -> the side's basic character -> the first character of the side -> any character.
 */
export function resolveChara<E extends CharaLike>(list: readonly E[], itemId: number | null | undefined, team: Team): { entry: E | null; source: CharaSource } {
  if (itemId) {
    const e = byItem(list, itemId);
    if (e) return { entry: e, source: "itemId" };
  }
  for (const id of BASIC_CHARAS[team]) {
    const e = byItem(list, id);
    if (e) return { entry: e, source: "basic" };
  }
  const t = list.find((c) => c.team === teamName(team));
  if (t) return { entry: t, source: "team" };
  return list[0] ? { entry: list[0], source: "any" } : { entry: null, source: "none" };
}

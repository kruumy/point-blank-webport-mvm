// The game data the battle HUD draws (game.ts -> hud.ts -> PbHud.ts and the Cross panels crossScore.ts, charaPanel.ts). No DOM.
export type Team = 0 | 1;

export interface HudRow { name: string; team: Team; kills: number; deaths: number; alive: boolean; local: boolean }

export interface HudData {
  hp: number; helmet: boolean;
  /** `dual` = dual-wield gun (2nd ammo gauge, charaPanel.ts); left = the left gun is the bright one (next shot) */
  weapon: { name: string; slot: number; ammo: number; reserve: number; melee: boolean; id?: number; dual?: { left: boolean };
    /** [RECRIADO] theater: a watched player's weapon, whose ammo is not recorded: no gauge, no count */
    noAmmo?: boolean };
  /** crouching (portrait pose) */
  crouch?: boolean;
  /** grenades left in slot 3 (null = no grenade) */
  grenades: number | null;
  myTeam: Team;
  score: [number, number];
  killLimit: number;
  timeLeft: number;
  phase: "countdown" | "live" | "ended";
  showBoard: boolean;
  dead: boolean;
  rows: HudRow[];
}

/** rows per team the Tab board shows */
const TAB_ROWS = 8;
/** Rows of a team as the board lists them: kills desc, deaths asc [INFERIDO sort]. */
export function sortedRows(rows: HudRow[], team: Team): HudRow[] {
  return rows.filter((r) => r.team === team).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths).slice(0, TAB_ROWS);
}

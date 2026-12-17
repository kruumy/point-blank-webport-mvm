// Score bar and Tab board of the Point Blank Cross client, from the Cross PointBlank.exe. Window px:
// W / H = the view size, no 768 design scaling.
//   DashPanel  CHUD_Dashboard (Create 0x7335b0, from CHud::CreateHUD 0x73bdd4; texts 0x734320). Wc = W / 2, Y0 = 18 when the stage
//              type (0x597e80) is 4 / 13 / 45, else 0 (0x708e00). Sprites of Hud.i3i (uv l, t, r, b).
//   TabBoard   CHUD_Score (0x72dc20): see tabLayout.
// [INFERIDO]: Y0 = 0 (the web has no stage-type table for 0x597e80); the hud3 variants of mode 10 and the +0x84 mode icon are not
// drawn; sprite idx3 (265x31, y not decoded) is not drawn; dash texts: see dashLayout; Tab: see tabLayout.
import { LayoutView, type PanelLayout, type SprBox } from "./charaPanel.ts";
import type { I3Text, RGB } from "./hudText.ts";
import { sortedRows, type HudData, type Team } from "./model.ts";
import { tOr } from "../../ui/i18n.ts";

function layer(parent: HTMLElement): HTMLDivElement {
  const l = document.createElement("div");
  l.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;display:none";
  parent.appendChild(l);
  return l;
}

/**
 * CHUD_Dashboard sprites and text nodes (Create 0x7335b0, texts created 0x734074..0x7342a9, placed 0x734320, timer 0x734875).
 * Texts (hudText.ts): +0x88[i], all Gunplay, weight 400, SetAlign(1, 1) = centred; colour (180,180,180) except i 4 (205,205,50).
 * 0 timer "%02d %02d:" 19 at (Wc-42, Y0+45) 83x26; 2 / 3 red / blue score "%d" 25 at
 *   (Wc-118 / Wc+42, Y0+8) 75x40; 4 the goal at (Wc-37, Y0+9) 75x40 = "%d" of the kill table {60,80,100,120,140,160} (0xbec288) in
 *   the kill modes (0x7354c0: stage type 1 / 8 / 13), "" in type 12 (0x4de190), else "%dR" of the round table {3,2,3,5,7,9}
 *   (0xbec2a4), both indexed by the room's condition & 0xf.
 * Sprites: idx0 background and idx4 timer box always; of the team plates idx1 (red) / idx2 (blue) only the own team's (0x7338f0);
 * idx6 centre icon disabled in both create branches (0x733ab9 / 0x733b07); the hud3 mode icon +0x84 only when 0x532000 (alt HUD,
 * not drawn); strip idx3 only for the stage types 4 / 13 / 45 (0x733f7e, Y0 = 18 there).
 * [INFERIDO]: Y0 = 0; the goal shown is HudData.killLimit;
 * 0x597550() & 2 = the blue team.
 */
export function dashLayout(d: HudData, W: number): PanelLayout {
  const Wc = Math.round(W / 2), Y0 = 0, hud = "Hud.png";
  const box = (x: number, y: number, w: number, h: number, u: number, v: number) => ({ tex: hud, x, y, w, h, uv: [u, v, u + w, v + h] as [number, number, number, number] });
  const boxes = [
    box(Wc - 133, Y0 + 6, 266, 43, 4, 116), // idx0 background
    box(Wc - 37, Y0 + 50, 72, 19, 98, 160), // idx4 timer box
    // only the own team's plate (0x7338f0: 0x597550() & 2 -> idx2 on / idx1 off, else idx1 on / idx2 off)
    d.myTeam === 1 ? box(Wc + 42, Y0 + 13.5, 74, 27, 252, 36) : box(Wc - 117, Y0 + 13.5, 74, 27, 252, 3),
  ];
  const t = Math.max(0, Math.ceil(d.timeLeft)), p2 = (n: number) => String(n).padStart(2, "0");
  const G: RGB = [180, 180, 180];
  const node = (text: string, x: number, y: number, w: number, h: number, size: number, color: RGB = G): I3Text => ({ text, x, y, w, h, face: "Gunplay", size, color, ax: 1, ay: 1 });
  // NaN = not known (a theater demo records neither the clock nor the goal): that text is left out
  const texts = [
    ...(Number.isNaN(d.timeLeft) ? [] : [node(`${p2(Math.min(99, Math.floor(t / 60)))}   ${p2(t % 60)}`, Wc - 42, Y0 + 48, 83, 26, 19), node(":", Wc - 42, Y0 + 45, 83, 26, 19)]),
    node(String(d.score[0]), Wc - 118, Y0 + 8, 75, 40, 25),
    node(String(d.score[1]), Wc + 42, Y0 + 8, 75, 40, 25),
    ...(Number.isNaN(d.killLimit) ? [] : [node(String(d.killLimit), Wc - 37, Y0 + 9, 75, 40, 23, [205, 205, 50])]),
  ];
  return { boxes, texts };
}

export class DashPanel {
  private layer: HTMLDivElement;
  private view: LayoutView;
  private visible = false;

  constructor(parent: HTMLElement) {
    this.layer = layer(parent);
    this.view = new LayoutView(this.layer);
  }

  render(d: HudData, W: number, _H: number, visible: boolean): void {
    if (visible !== this.visible) { this.visible = visible; this.layer.style.display = visible ? "" : "none"; }
    if (!visible) return;
    this.view.render(dashLayout(d, W));
  }
}

/**
 * CHUD_Score TAB board (Create 0x72dc20, rows filled by UpdateStageNormalScore 0x72fbc0). BX = (W >> 1) - 387; the board sprites
 * use BY = (H >> 1) - 308, the row nodes / marks a second base BR = (H >> 1) - 300 (0x72e82e: - 288 - 12). Row r = 0..7 of a team
 * (red = left, blue = right, dx 375 / 376).
 *   Text nodes +0x74[80] (0x72e9c6): Create(default font 0x4ada50 = Arial, 64, size 10, weight 400), SetAlign(1, 1), white.
 *     nick (+0x74) (BX+105 / BX+480, BR+111+26r) 124x24 SetAlign(0, 1), white;
 * kills (+0x94) BX+264 / BX+640 and deaths (+0xb4) BX+303 / BX+680, 46x24,;
 *     dead label (+0xd4) BX+226 / BX+602 46x24 (255,204,0) STR_TBL_INGAME_HUD_DEATH_TEXT, on when the chara is dead (0x4c2850(0xb)).
 *   Rank +0x1fc (0x72f4ba, texture 12 = Gui/Interface/level_icon.i3i): (BX+77 / BX+453, BR+111+26r) 23x23, uv cell 24 px of 10 per
 *     row, (rank%10*24, rank/10*24) + 22 (0x7320d0).
 *   Own row bar = board sprite idx1 (Score uv 2,590,342,618) at (nick.x - 88, nick.y - 3) 364x27 (0x73063e).
 *   Totals: 3 digit cells 17x24 (uv u = 784 + 21 d, v 47..70) at BX+302 / BX+685 + 17 k, BY+340 (0x72f8f0).
 * Not drawn: the ping bars +0x1b4 at BX+349 / BX+724 (the web has no per-player ping) and the medal +0x1b4 of the slot 0x57e560
 * (context +0x2cc00, not identified); the title texts and the result labels idx8 / idx9. The column headers are drawn (see HEADS).
 * [INFERIDO]: rows use rank 0 (an empty slot record); left list = red, right = blue.
 * Row fonts / align proof (2026-10-13, Cross exe): nodes created 0x72e9c6 with Arial 10 (0x4ada50 default font, weight 400, size 10),
 * SetAlign 1,1, white; nick SetAlign 0,1 (0x72eaec); dead label (255,204,0) (0x72ebc5); row placement 0x72eaa0 (red) / 0x72ec1a (blue);
 * clan 0x72f3a2 (+ BR+110), rank 0x72f502 (+ BR+111, 23x23 per 0xbc8b14, clan 25 per 0xb3607c). Texture = Gui/Interface/level_icon.i3i.
 */
const TAB_X = [
  { rank: 77, nick: 105, dead: 226, kills: 264, deaths: 303 },
  { rank: 453, nick: 480, dead: 602, kills: 640, deaths: 680 },
] as const;

export function tabLayout(d: HudData, W: number, H: number): PanelLayout {
  const BX = (W >> 1) - 387, BY = (H >> 1) - 308, BR = (H >> 1) - 300;
  // the board sprite is 576 high: from 397 down it is the mission card list, and no match here has missions
  const boxes: SprBox[] = [{ tex: "Score.png", x: BX - 1, y: BY - 1, w: 775, h: 397, uv: [0, 0, 774, 396] }];
  const texts: I3Text[] = [];
  const W255: RGB = [255, 255, 255];
  const node = (text: string, x: number, y: number, w: number, color: RGB = W255, ax: 0 | 1 = 1): I3Text => ({ text, x, y, w, h: 24, face: "Arial", size: 10, color, ax, ay: 1 });
  const dead = tOr("STR_TBL_INGAME_HUD_DEATH_TEXT", "Morto");
  // column headers, CHUD_Score create 0x72ee19..0x72f2a5 (proof, PointBlank.exe Cross): 7 nodes per team, +0x17c..+0x1b0 of the
  // 80-node array (created 0x72e9c6, Arial 10, SetAlign 1,1). SetPos (BX + x, BR+81: [ebp-0x18] = H/2 - 0x240/2 - 0xc at 0x72e831, + 0x51 at 0x72ee5d), SetSize (w, 25). Red x 18 / 47 / 76 / 103 / 265 / 300,
  // w 29 / 28 / 28 / 165 / 39 / 55; blue = red + 375 (393 / 422 / 451 / 478 / 640 / 675). Keys (0xbc9e6c.., 0xbc9f74..): ORDER,
  // CLAN, RANK, NICK, KILL, DEATH. Node 7 (+0x1ac / +0x1b0) has an empty string: not drawn. Headers are centred in their own rect.
  const HEADS: { key: string; fb: string; x: number; w: number }[] = [
    { key: "STR_TBL_INGAME_HUD_SCORE_TEXT_ORDER", fb: "Rank", x: 18, w: 29 },
    { key: "STR_TBL_INGAME_HUD_SCORE_TEXT_CLAN", fb: "Clan", x: 47, w: 28 },
    { key: "STR_TBL_INGAME_HUD_SCORE_TEXT_RANK", fb: "Level", x: 76, w: 28 },
    { key: "STR_TBL_INGAME_HUD_SCORE_TEXT_NICK", fb: "Apelido", x: 103, w: 165 },
    { key: "STR_TBL_INGAME_HUD_SCORE_TEXT_KILL", fb: "KILL", x: 265, w: 39 },
    { key: "STR_TBL_INGAME_HUD_SCORE_TEXT_DEATH", fb: "DEATH", x: 300, w: 55 },
  ];
  for (const t of [0, 1] as Team[]) for (const h of HEADS) {
    texts.push({ ...node(tOr(h.key, h.fb), BX + h.x + 375 * t, BR + 81, h.w), h: 25 });
  }
  for (const t of [0, 1] as Team[]) {
    const X = t === 0 ? TAB_X[0] : TAB_X[1];
    sortedRows(d.rows, t).forEach((row, r) => {
      const y = BR + 111 + 26 * r, nx = BX + X.nick;
      if (row.local) boxes.push({ tex: "Score.png", x: nx - 88, y: y - 3, w: 364, h: 27, uv: [2, 590, 342, 618] });
      boxes.push({ tex: "level_icon.png", x: BX + X.rank, y, w: 23, h: 23, uv: [0, 0, 22, 22] }); // no player here has a rank: the empty slot record's 0
      texts.push(node(row.name, nx, y, 124, W255, 0));
      if (!row.alive) texts.push(node(dead, BX + X.dead, y, 46, [255, 204, 0]));
      texts.push(node(String(row.kills), BX + X.kills, y, 46));
      texts.push(node(String(row.deaths), BX + X.deaths, y, 46));
    });
    const v = Math.min(999, Math.max(0, d.score[t]));
    [100, 10, 1].forEach((place, k) => {
      const dg = Math.floor(v / place) % 10;
      if (k === 2 || v >= place) boxes.push({ tex: "Score.png", x: BX + (t ? 685 : 302) + 17 * k, y: BY + 340, w: 17, h: 24, uv: [784 + 21 * dg, 47, 800 + 21 * dg, 70] });
    });
  }
  return { boxes, texts };
}

export class TabBoard {
  private layer: HTMLDivElement;
  private view: LayoutView;
  private visible = false;

  constructor(parent: HTMLElement) {
    this.layer = layer(parent);
    this.view = new LayoutView(this.layer);
  }

  render(d: HudData, W: number, H: number, visible: boolean): void {
    if (visible !== this.visible) { this.visible = visible; this.layer.style.display = visible ? "" : "none"; }
    if (!visible) return;
    this.view.render(tabLayout(d, W, H));
  }
}

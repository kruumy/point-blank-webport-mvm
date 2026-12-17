/**
 * Map picture: SetMapShape 0x7a73a0, called by the lobby info (0x8369c6), the ready room (0x7cd74a) and the create window
 * (0x838826). The stage's Stage.pef `_UIShapeIndex` (table filled at 0x7a86d0) picks a 166x88 cell of the "Map" texture group
 * (Gui/Interface/UI_Source_MapImage%d.i3i from 1, loaded at 0x7a5f73): index / 65 = texture when > 0 and the rest is not 0,
 * cell = rest - 1 there; else texture 1 and cell = index. Cells: 3 per row, 1 px gap, from (1, 1) (0x7a5290). A stage with no
 * entry hides the control (0x7a74b6).
 */
export const MAP_SHAPE = { w: 166, h: 88, cols: 3, perTex: 65, atlas: (n: number) => `interface_ui_source_mapimage${n}` } as const;
export function mapShapeCell(idx: number): { tex: number; u: number; v: number } {
  const q = Math.floor(idx / MAP_SHAPE.perTex), rest = idx % MAP_SHAPE.perTex;
  const [tex, cell] = q > 0 && rest !== 0 ? [q + 1, rest - 1] : [1, idx];
  return { tex, u: (cell % MAP_SHAPE.cols) * (MAP_SHAPE.w + 1) + 1, v: Math.floor(cell / MAP_SHAPE.cols) * (MAP_SHAPE.h + 1) + 1 };
}

/** Cross Stage.pef (Script.i3Pack Config/Stage.pef) Stage/<name>/_UIShapeIndex, the same in every nation slot; key = stage
 * name in lower case (= the pack name of public/assets/maps/index.json). Lobby (-1) and _N/A left out. */
export const STAGE_SHAPE: Record<string, number> = {
  airport: 48, angkorruins: 42, ballistic: 64, battleship: 62, blackmamba: 54, blackpanther: 28, blowcity: 13, breakdown: 6, breedingnest: 29,
  burninghall: 9, c_sandstorm: 36, cargoport: 52, cargoship: 40, construction: 2, construction2: 5, crackdown: 12, dsquad: 11, d_breakdown: 33, d_uptown: 31,
  desertcamp: 25, dinolab: 45, domination1: 4, domination2: 4, domination3: 4, domination4: 4, domination5: 4, domination6: 4, domination7: 4, domination8: 4,
  dominationrandom: 4, downtown: 4, downtown2: 24, dragonalley: 39, easternroad: 17, facerock: 32, fallucity: 68, fatalzone: 73, ghosttown: 43, giran: 8,
  giran2: 8, grandbazaar: 44, hardrock: 56, helispot: 18, hindrance: 66, hospital: 23, hotelcamouflage: 59, housemuseum: 58, kickpoint: 27,
  library: 1, luxville: 10, machupichu: 38, marinewave: 74, merrywhitevillage: 65, metro: 50, nport: 0, nstation: 3, new_library: 70,
  outpost: 14, pumpkinhollow: 61, ramparttown: 63, rothenvillage: 65, rushhour: 51, safari: 37, safari2: 49, safehouse: 53, saintmansion: 16, sandstorm: 36,
  sentrybase: 19, sewerage: 69, shoppingcenter: 30, slumarea: 71, stormtube: 15, supplybase: 35, taipeicitymall: 47, trainingcamp: 22, tutorial: 34, twotowers: 41,
  under23: 46, uptown: 7, watercomplex: 60, weststation: 55,
};

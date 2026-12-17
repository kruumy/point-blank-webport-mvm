// Default PB key map, exe-2017 GAME_KEY_STRUCT[48]: the real client's saved row in
// the server DB seed (player_configs.keyboard_keys), slot -> stroke bit from the jump table 0x51f6b0. The only place the
// in-battle keys are named: player.ts (movement), game.ts (weapons, drop, scoreboard), main.ts (help text).
// PB has no lean slot; C is the third radio menu, not crouch.

export const PB_KEYS = {
  /** slots 1-4, stroke 0x1 / 0x4 / 0x8 / 0x2 */
  left: ["KeyA"],
  right: ["KeyD"],
  forward: ["KeyW"],
  back: ["KeyS"],
  /** slot 5, 0x10 */
  jump: ["Space"],
  /** slot 6 = LCtrl (I3I_KEY 40), 0x80 */
  crouch: ["ControlLeft", "ControlRight"],
  /** slot 7 = LShift (38), 0x40: walk (silent) */
  walk: ["ShiftLeft", "ShiftRight"],
  /** slot 11, 0x20 */
  reload: ["KeyR"],
  /** slots 13-18 = 1-6, 0x800 .. 0x10000: usage slots primary, secondary, melee, throw, special (5 = smoke / flash) */
  slots: ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6"],
  /** slot 19, 0x20000: last weapon (ProcessWeapon 0xa23639) */
  lastWeapon: ["KeyQ"],
  /** slot 22, hi 0x100: drop weapon (ProcessDropWeapon 0xa21070) */
  drop: ["KeyG"],
  /** slot 40, hi 0x8000: extension toggle (laser, WeaponDotLaser; bound in weapons/laser.ts) */
  extension: ["KeyB"],
  /** slot 8, hi 0x400 (F, "not traced" in the key map): Dual extension, single <-> dual item (pef Extension2 Type, WeaponSystem.toggleDual) [INFERIDO: the slot's use is not decoded] */
  extension2: ["KeyF"],
  /** scoreboard (Tab is not a game-key slot: the HUD reads it directly) */
  scoreboard: ["Tab"],
} as const;

export type PbKeyAction = keyof typeof PB_KEYS;

export interface KeySource {
  key(code: string): boolean;
  keyPressed(code: string): boolean;
}

export const held = (inp: KeySource, a: PbKeyAction) => PB_KEYS[a].some((c) => inp.key(c));
export const pressed = (inp: KeySource, a: PbKeyAction) => PB_KEYS[a].some((c) => inp.keyPressed(c));

/** Slot index 0..4 pressed this frame (keys 1-5), or null. */
export function slotPressed(inp: KeySource): number | null {
  const i = PB_KEYS.slots.findIndex((c) => inp.keyPressed(c));
  return i >= 0 ? i : null;
}

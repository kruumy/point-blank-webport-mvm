// esp-aim: its options. SCHEMA is the single list the panel draws and the saved values are checked against.

/** localStorage key: an object of option id -> value */
const KEY = "pb.mod.esp-aim";

/** @typedef {{ id: string, label: string, type: "bool", def: boolean, key?: string }} BoolItem */
/** @typedef {{ id: string, label: string, type: "range", def: number, min: number, max: number, step: number, unit?: string, zero?: string }} RangeItem */
/** @typedef {{ id: string, label: string, type: "pick", def: string, options: [string, string][] }} PickItem */
/** @typedef {{ id: string, label: string, type: "color", def: string }} ColorItem */

/** `key` = the KeyboardEvent.code that switches it in the match. None of them is a game key (src/game/keymap.ts) */
export const SCHEMA = [
  { title: "ESP", items: [
    { id: "esp", label: "ESP", type: "bool", def: true, key: "KeyX" },
    { id: "box", label: "Boxes", type: "pick", def: "corners", options: [["off", "Off"], ["corners", "Corners"], ["full", "Full"]] },
    { id: "skeleton", label: "Skeletons", type: "bool", def: true },
    { id: "health", label: "Health bars", type: "bool", def: true },
    { id: "names", label: "Names", type: "bool", def: true },
    { id: "info", label: "Weapon and distance", type: "bool", def: true },
    { id: "headDot", label: "Head markers", type: "bool", def: false },
    { id: "lines", label: "Lines to enemies", type: "bool", def: false },
    { id: "arrows", label: "Arrows to enemies off screen", type: "bool", def: true },
    { id: "warn", label: "Warn when an enemy aims at you", type: "bool", def: true },
    { id: "allies", label: "Allies too", type: "bool", def: false },
    { id: "espRange", label: "Range", type: "range", def: 0, min: 0, max: 200, step: 10, unit: " m", zero: "No limit" },
    { id: "radar", label: "Every enemy on the radar", type: "bool", def: true },
  ] },
  { title: "Walls", items: [
    { id: "walls", label: "See bodies through walls", type: "bool", def: true, key: "KeyC" },
    { id: "wallOpacity", label: "Opacity", type: "range", def: 80, min: 10, max: 100, step: 5, unit: "%" },
    { id: "colorHidden", label: "Behind a wall", type: "color", def: "#ff4a3d" },
    { id: "colorVisible", label: "In sight", type: "color", def: "#ffd84a" },
    { id: "colorAlly", label: "Allies", type: "color", def: "#5db8ff" },
  ] },
  { title: "Aim", items: [
    { id: "aim", label: "Aim assist", type: "bool", def: true, key: "KeyV" },
    { id: "aimMode", label: "Mode", type: "pick", def: "assist", options: [["assist", "Assist: pulls gently"], ["lock", "Lock: stays on"]] },
    { id: "aimWhen", label: "Works while", type: "pick", def: "either", options: [["either", "Firing or zoomed"], ["fire", "Firing"], ["zoom", "Zoomed"], ["always", "Always"]] },
    { id: "aimAt", label: "Aims at", type: "pick", def: "body", options: [["head", "Head"], ["body", "Body"], ["nearest", "Nearest part"]] },
    { id: "aimFirst", label: "Picks", type: "pick", def: "crosshair", options: [["crosshair", "Nearest the crosshair"], ["distance", "Nearest to you"], ["health", "Lowest health"]] },
    { id: "aimFov", label: "Reach around the crosshair", type: "range", def: 8, min: 1, max: 60, step: 1, unit: "°" },
    { id: "aimStrength", label: "Assist strength", type: "range", def: 50, min: 5, max: 100, step: 5, unit: "%" },
    { id: "aimSmooth", label: "Lock smoothing", type: "range", def: 60, min: 0, max: 400, step: 10, unit: " ms", zero: "None" },
    { id: "aimCircle", label: "Show the reach", type: "bool", def: false },
    { id: "recoil", label: "Recoil control", type: "range", def: 0, min: 0, max: 100, step: 5, unit: "%", zero: "Off" },
  ] },
  { title: "Auto-fire", items: [
    { id: "trigger", label: "Fire when the crosshair is on an enemy", type: "bool", def: false, key: "KeyZ" },
    { id: "triggerDelay", label: "Reaction time", type: "range", def: 60, min: 0, max: 500, step: 10, unit: " ms", zero: "None" },
    { id: "triggerHead", label: "Head only", type: "bool", def: false },
  ] },
];

export const ITEMS = SCHEMA.flatMap((g) => g.items);

/** @returns {Record<string, any>} */
export const defaults = () => Object.fromEntries(ITEMS.map((i) => [i.id, i.def]));

/** a stored value as the option takes it: another type, an unknown choice or a number out of range falls back */
function valid(item, v) {
  if (item.type === "bool") return typeof v === "boolean" ? v : item.def;
  if (item.type === "range") return typeof v === "number" && Number.isFinite(v) ? Math.min(item.max, Math.max(item.min, v)) : item.def;
  if (item.type === "pick") return item.options.some(([k]) => k === v) ? v : item.def;
  return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : item.def;
}

/** every option, from a stored object that may be old, partial or broken */
export function normalize(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  return Object.fromEntries(ITEMS.map((i) => [i.id, valid(i, o[i.id])]));
}

export function load() {
  try { return normalize(JSON.parse(localStorage.getItem(KEY) ?? "null")); } catch { return defaults(); }
}

export function save(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage full or refused: this page keeps the values */ }
}

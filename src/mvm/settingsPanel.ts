// [RECRIADO] The theater menu's Settings view: every player option (gameplay/settings.ts), saved and applied as it changes.
// Right-click a row puts it back to its default; Reset to defaults does them all.
import { CROSSHAIR_TYPES, type CrosshairType } from "../game/pbHud/layout";
import { CROSSHAIR_TYPE_DEFAULT, DEFAULT_SETTINGS, MOUSE_SENS_MAX, MOUSE_SENS_MIN, MOUSE_SENS_STEP, RENDER_SCALES, SHADOW_QUALITIES, crosshairIndex, crosshairType, getSettings, saveSettings, setCrosshairIndex, setCrosshairType, type GameSettings } from "../gameplay/settings";

type KeyOf<T> = { [K in keyof GameSettings]: GameSettings[K] extends T ? K : never }[keyof GameSettings];
type Row =
  | { kind: "range"; key: "sensitivity" | "aimSensitivity" | "fov" | "sfxVolume" | "brightness"; label: string; min: number; max: number; step: number }
  | { kind: "check"; key: KeyOf<boolean>; label: string }
  | { kind: "select"; id: string; label: string; options: readonly (readonly [string, string])[]; def: string; get(): string; set(v: string): void };

const gauge = { min: 0, max: 100, step: 1 };
const save = (s: Partial<GameSettings>) => saveSettings({ ...getSettings(), ...s });

const SECTIONS: readonly (readonly [string, readonly Row[]])[] = [
  ["Mouse", [
    { kind: "range", key: "sensitivity", label: "Sensitivity", min: MOUSE_SENS_MIN, max: MOUSE_SENS_MAX, step: MOUSE_SENS_STEP },
    { kind: "range", key: "aimSensitivity", label: "Aim sensitivity (50 = same)", ...gauge },
    { kind: "check", key: "invertMouse", label: "Invert mouse" },
  ]],
  ["View", [
    { kind: "range", key: "fov", label: "First person FOV", min: 35, max: 80, step: 1 },
    { kind: "range", key: "brightness", label: "Brightness (50 = unchanged)", ...gauge },
    { kind: "select", id: "crossType", label: "Crosshair", options: CROSSHAIR_TYPES.map((t) => [t, t.replace("Crosshair_", "").replace("Dot", " dot").trim()]), def: CROSSHAIR_TYPE_DEFAULT, get: crosshairType, set: (v) => setCrosshairType(v as CrosshairType) },
    // pbHud/layout.ts CROSSHAIR_COLORS, in its order
    { kind: "select", id: "crossColor", label: "Crosshair colour", options: ["Default green", "White", "Dark red", "Orange", "Yellow", "Lime", "Light green", "Green", "Sky blue", "Blue", "Navy", "Purple"].map((n, i) => [String(i - 1), n]),
      def: "-1", get: () => String(crosshairIndex() ?? -1), set: (v) => setCrosshairIndex(+v) },
    { kind: "check", key: "showBlood", label: "Blood" },
  ]],
  ["Sound", [
    { kind: "range", key: "sfxVolume", label: "Volume", ...gauge },
    { kind: "check", key: "sfxOn", label: "Sound on" },
  ]],
  ["Graphics", [
    { kind: "select", id: "renderScale", label: "Render scale", options: RENDER_SCALES.map((r) => [r, r === "native" ? "Native" : `${r}%`]), def: DEFAULT_SETTINGS.renderScale, get: () => getSettings().renderScale, set: (v) => save({ renderScale: RENDER_SCALES.find((r) => r === v) }) },
    { kind: "select", id: "shadowQuality", label: "Shadows", options: SHADOW_QUALITIES.map((q) => [String(q), ["Off", "Low", "Medium", "High", "Ultra", "Extreme"][q]]), def: String(DEFAULT_SETTINGS.shadowQuality), get: () => String(getSettings().shadowQuality), set: (v) => save({ shadowQuality: SHADOW_QUALITIES.find((q) => q === +v) }) },
    { kind: "check", key: "dynamicRes", label: "Dynamic resolution" },
    { kind: "check", key: "antialias", label: "Antialias" },
    { kind: "check", key: "dynamicLight", label: "Muzzle flash light" },
    { kind: "check", key: "ragdoll", label: "Ragdoll deaths" },
    { kind: "check", key: "normalMap", label: "Normal maps" },
    { kind: "check", key: "specularMap", label: "Specular maps" },
    { kind: "check", key: "reflection", label: "Reflections" },
    { kind: "check", key: "rimLight", label: "Rim light" },
    { kind: "check", key: "ibl", label: "Image based light" },
    { kind: "check", key: "anisotropic", label: "Anisotropic filter" },
  ]],
];
const ROWS = new Map(SECTIONS.flatMap(([, rows]) => rows).map((r) => [r.kind === "select" ? r.id : r.key as string, r]));

/** puts a row's option back to its default */
function reset(r: Row): void {
  if (r.kind === "select") r.set(r.def);
  else save({ [r.key]: DEFAULT_SETTINGS[r.key] });
}

/** shows a row's control at the option's current value */
function paint(el: HTMLInputElement | HTMLSelectElement, r: Row): void {
  const s = getSettings();
  switch (r.kind) {
    case "range": el.value = String(s[r.key]); el.nextElementSibling!.textContent = el.value; break;
    case "check": (el as HTMLInputElement).checked = s[r.key]; break;
    case "select": el.value = r.get(); break;
  }
}

function rowHtml(id: string, r: Row): string {
  const s = getSettings(), label = `<label for="set-${id}">${r.label}</label>`;
  switch (r.kind) {
    case "range": return `<div class="row" title="Right-click: default">${label}<input id="set-${id}" type="range" min="${r.min}" max="${r.max}" step="${r.step}" value="${s[r.key]}"><output>${s[r.key]}</output></div>`;
    case "check": return `<div class="row" title="Right-click: default">${label}<input id="set-${id}" type="checkbox"${s[r.key] ? " checked" : ""}></div>`;
    case "select": { const now = r.get(); return `<div class="row" title="Right-click: default">${label}<select id="set-${id}">${r.options.map(([v, t]) => `<option value="${v}"${v === now ? " selected" : ""}>${t}</option>`).join("")}</select></div>`; }
  }
}

/** Fills `list` with the settings form; `data-a="cancelNew"` goes back to the demos. */
export function showSettings(list: Element): void {
  list.innerHTML = `<div class="sets"><div class="row"><b style="flex:1">Settings</b><button id="set-reset">Reset to defaults</button><button data-a="cancelNew" class="on">Back</button></div>
    ${SECTIONS.map(([title, rows]) => `<div class="hd">${title}</div><div class="setg">${rows.map((r) => rowHtml(r.kind === "select" ? r.id : r.key, r)).join("")}</div>`).join("")}</div>`;
  const controls = [...list.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input,select")];
  list.querySelector("#set-reset")!.addEventListener("click", () => {
    if (!window.confirm("Reset every setting to its default?")) return;
    saveSettings({ ...DEFAULT_SETTINGS });
    setCrosshairType(CROSSHAIR_TYPE_DEFAULT);
    setCrosshairIndex(null);
    for (const el of controls) paint(el, ROWS.get(el.id.slice(4))!);
  });
  for (const el of controls) {
    el.parentElement!.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const r = ROWS.get(el.id.slice(4))!;
      reset(r);
      paint(el, r);
    });
    el.addEventListener("keydown", (k) => (k as KeyboardEvent).stopPropagation());
    el.addEventListener("input", () => {
      const r = ROWS.get(el.id.slice(4))!;
      switch (r.kind) {
        case "range": save({ [r.key]: +el.value }); el.nextElementSibling!.textContent = el.value; break;
        case "check": save({ [r.key]: (el as HTMLInputElement).checked }); break;
        case "select": r.set(el.value); break;
      }
    });
  }
}

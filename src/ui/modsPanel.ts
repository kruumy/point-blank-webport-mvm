// [RECRIADO] Login screen, dev only: the theater mods the dev server found (mvm/mods, scripts/mods.ts) and what each adds.
// Mods load only in the theater page (src/mods.ts); this page lists them without loading them.
import { listMods, type ModReport } from "../mods.ts";

const STYLE_ID = "pb-mods-panel-style";
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.ceil(b / 1e3)} KB`);

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    .pb-mods { position: absolute; left: 16px; bottom: 48px; width: 440px; max-height: 460px; overflow: auto; box-sizing: border-box;
      padding: 10px 12px; border: 1px solid #4a4a4a; border-radius: 2px; background: rgba(14,14,14,.94); color: #bbb; font: 12px Arial, sans-serif; }
    .pb-mods h3 { margin: 0 0 8px; font-size: 13px; color: #ddd; }
    .pb-mods .mod { padding: 8px 0; border-top: 1px solid #2c2c2c; }
    .pb-mods .name { color: #fff; font-weight: bold; }
    .pb-mods .tag { margin-left: 6px; padding: 0 4px; border: 1px solid #6a5226; border-radius: 2px; color: #e0a03a; font-size: 10px; }
    .pb-mods .dim { color: #888; }
    .pb-mods .err { color: #ff9d9d; }
    .pb-mods summary { cursor: pointer; color: #9a9a9a; margin-top: 4px; }
    .pb-mods table { border-collapse: collapse; margin-top: 4px; width: 100%; }
    .pb-mods td { padding: 1px 6px 1px 0; vertical-align: top; }
    .pb-mods td.n { text-align: right; white-space: nowrap; color: #ddd; }
  `;
  document.head.appendChild(style);
}

function row(m: ModReport): string {
  const tags = [!m.enabled && !m.error ? "disabled" : "", m.code ? "runs code" : ""].filter(Boolean).map((t) => `<span class="tag">${t}</span>`).join("");
  const head = `<div><span class="name">${esc(m.name)}</span> <span class="dim">${esc(m.version)}${m.author ? ` · ${esc(m.author)}` : ""}</span>${tags}</div>`;
  if (m.error) return `<div class="mod">${head}<div class="err">${esc(m.error)}</div></div>`;
  const adds = m.json.filter((j) => j.added || j.changed);
  const lines = adds.map((j) => `<tr><td>${esc(j.file)}${j.path ? ` › ${esc(j.path)}` : ""}</td><td class="n">${j.added ? `+${j.added}` : ""}${j.changed ? ` ~${j.changed}` : ""}</td></tr>`).join("");
  return `<div class="mod">${head}
    ${m.description ? `<div>${esc(m.description)}</div>` : ""}
    <div class="dim">${m.files} files · ${size(m.bytes)}${m.overrides ? ` · replaces ${m.overrides} base files` : ""}</div>
    ${adds.length ? `<details><summary>What it adds (+ new, ~ changed)</summary><table>${lines}</table></details>` : ""}</div>`;
}

/** toggles the panel inside `parent` (the login stage) */
export async function toggleModsPanel(parent: HTMLElement): Promise<void> {
  const open = parent.querySelector(".pb-mods");
  if (open) { open.remove(); return; }
  ensureStyles();
  const el = document.createElement("div");
  el.className = "pb-mods";
  el.innerHTML = "<h3>Theater mods</h3><div class=\"dim\">Reading mvm/mods…</div>";
  parent.appendChild(el);
  const mods = await listMods();
  el.innerHTML = `<h3>Theater mods (${mods.filter((m) => m.enabled && !m.error).length} loaded)</h3>
    <div class="dim">Mods load only in the theater and its bot matches. Add one as a folder in point-blank-webport/mvm/mods/.</div>
    ${mods.map(row).join("") || "<div class=\"mod dim\">No mods installed.</div>"}`;
}

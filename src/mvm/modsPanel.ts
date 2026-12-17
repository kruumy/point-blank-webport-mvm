// [RECRIADO] The theater menu's Mods window: the mods the dev server found (mvm/mods, scripts/mods.ts), as resource packs:
// Available and Selected lists, the top of Selected winning over the mods below it, Point Blank Cross under them all. The
// order is saved at once (mvm/mods/load-order.json); a changed one reloads the page on Close, which loads it.
import { listMods, saveModOrder, type ModReport } from "../mods.ts";
import { allowLeave } from "./fullscreen.ts";

const STYLE_ID = "pb-mods-panel-style";
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.ceil(b / 1e3)} KB`);
/** conflict items listed per mod pair; the rest is counted */
const SHOWN = 40;

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    .pb-mods { pointer-events: auto; width: min(840px, 94vw); height: min(628px, 90vh); box-sizing: border-box; display: flex; flex-direction: column;
      padding: 12px 14px; border: 1px solid #4a4a4a; border-radius: 2px; background: rgba(14,14,14,.96); color: #bbb; font: 12px Arial, sans-serif; }
    .pb-mods::backdrop { background: rgba(0,0,0,.55); }
    .pb-mods h3 { margin: 0; font-size: 14px; color: #ddd; }
    .pb-mods .top { display: flex; justify-content: space-between; align-items: baseline; }
    .pb-mods .lede { margin: 4px 0 10px; color: #888; }
    .pb-mods .cols { flex: 1; min-height: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .pb-mods .col { display: flex; flex-direction: column; min-height: 0; border: 1px solid #2c2c2c; background: rgba(0,0,0,.25); }
    .pb-mods .col h4 { margin: 0; padding: 6px 8px; font-size: 12px; color: #ddd; border-bottom: 1px solid #2c2c2c; display: flex; justify-content: space-between; }
    .pb-mods .col h4 span { color: #777; font-weight: normal; }
    .pb-mods .list { flex: 1; overflow: auto; }
    .pb-mods .mod { display: grid; grid-template-columns: 22px 1fr auto; gap: 0 8px; padding: 8px; border-bottom: 1px solid #242424; }
    .pb-mods .rank { color: #e0a03a; font-weight: bold; text-align: right; }
    .pb-mods .name { color: #fff; font-weight: bold; }
    .pb-mods .dim { color: #888; }
    .pb-mods .desc { margin-top: 2px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .pb-mods .tag { margin-left: 6px; padding: 0 4px; border: 1px solid #6a5226; border-radius: 2px; color: #e0a03a; font-size: 10px; }
    .pb-mods .err { color: #ff9d9d; }
    .pb-mods .wins summary { color: #8fc46a; }
    .pb-mods .loses summary { color: #e0a03a; }
    .pb-mods summary { cursor: pointer; color: #9a9a9a; margin-top: 4px; }
    .pb-mods ul { margin: 2px 0 0; padding-left: 16px; color: #aaa; word-break: break-all; }
    .pb-mods table { border-collapse: collapse; margin-top: 2px; width: 100%; }
    .pb-mods td { padding: 1px 6px 1px 0; vertical-align: top; word-break: break-all; }
    .pb-mods td.n { text-align: right; white-space: nowrap; color: #ddd; }
    .pb-mods .acts { display: flex; gap: 4px; align-items: flex-start; }
    .pb-mods button { font: 11px Arial, sans-serif; color: #ddd; background: #262626; border: 1px solid #4a4a4a; border-radius: 2px; padding: 2px 7px; cursor: pointer; }
    .pb-mods button:hover:not(:disabled) { background: #333; border-color: #6a5226; }
    .pb-mods button:focus-visible { outline: 2px solid #e0a03a; outline-offset: 1px; }
    .pb-mods button:disabled { color: #555; cursor: default; }
    .pb-mods .base { grid-template-columns: 22px 1fr; background: rgba(255,255,255,.03); }
    .pb-mods .empty { padding: 10px 8px; color: #777; }
    .pb-mods .foot { margin-top: 8px; color: #777; }
  `;
  document.head.appendChild(style);
}

function conflicts(m: ModReport, names: Map<string, string>): string {
  return m.conflicts.map((c) => {
    const other = esc(names.get(c.mod) ?? c.mod), n = c.items.length;
    const more = n > SHOWN ? `<li class="dim">and ${n - SHOWN} more</li>` : "";
    return `<details class="${c.wins ? "wins" : "loses"}"><summary>${c.wins ? `Overrides ${other}` : `Overridden by ${other}`}: ${n} ${n === 1 ? "item" : "items"}</summary>
      <ul>${c.items.slice(0, SHOWN).map((i) => `<li>${esc(i)}</li>`).join("")}${more}</ul></details>`;
  }).join("");
}

function row(m: ModReport, rank: number | null, last: boolean, names: Map<string, string>): string {
  const tags = m.code ? `<span class="tag">runs code</span>` : "";
  const meta = m.error ? `<div class="err">${esc(m.error)}</div>`
    : `<div class="dim">${m.files} files, ${size(m.bytes)}${m.overrides ? `, replaces ${m.overrides} base files` : ""}</div>`;
  const adds = m.changes.filter((j) => j.added || j.changed);
  const lines = adds.map((j) => `<tr><td>${esc(j.file)}${j.path ? ` › ${esc(j.path)}` : ""}</td><td class="n">${j.added ? `+${j.added}` : ""}${j.changed ? ` ~${j.changed}` : ""}</td></tr>`).join("");
  const btn = (act: string, label: string, aria: string, off = false) =>
    `<button type="button" data-act="${act}" data-id="${esc(m.id)}" aria-label="${esc(`${aria} ${m.name}`)}"${off ? " disabled" : ""}>${label}</button>`;
  const acts = rank === null ? (m.error ? "" : btn("add", "Add", "Add"))
    : btn("up", "▲", "Move up", rank === 1) + btn("down", "▼", "Move down", last) + btn("remove", "Remove", "Remove");
  return `<div class="mod">
    <div class="rank">${rank ?? ""}</div>
    <div><span class="name">${esc(m.name)}</span> <span class="dim">${esc(m.version)}${m.author ? `, ${esc(m.author)}` : ""}</span>${tags}
      ${m.description ? `<div class="desc" title="${esc(m.description)}">${esc(m.description)}</div>` : ""}
      ${meta}${rank === null ? "" : conflicts(m, names)}
      ${adds.length ? `<details><summary>What it adds (+ new, ~ changed)</summary><table>${lines}</table></details>` : ""}</div>
    <div class="acts">${acts}</div></div>`;
}

function render(el: HTMLElement, mods: ModReport[], busy: boolean, error = ""): void {
  const sel = mods.filter((m) => m.selected), avail = mods.filter((m) => !m.selected), names = new Map(mods.map((m) => [m.id, m.name]));
  el.innerHTML = `<div class="top"><h3>Theater mods</h3><button type="button" data-act="close" aria-label="Close the mods panel">Close</button></div>
    <div class="lede">The theater and its bot matches load the selected mods over Point Blank Cross. Where two mods change the same thing, the higher one wins.</div>
    <div class="cols">
      <section class="col" aria-label="Available mods"><h4>Available <span>${avail.length}</span></h4><div class="list">
        ${avail.map((m) => row(m, null, false, names)).join("") || `<div class="empty">Every mod is selected. Add one as a folder in point-blank-webport/mvm/mods/.</div>`}</div></section>
      <section class="col" aria-label="Selected mods, the top one wins"><h4>Selected <span>top wins</span></h4><div class="list">
        ${sel.map((m, i) => row(m, i + 1, i === sel.length - 1, names)).join("")}
        <div class="mod base"><div class="rank"></div><div><span class="name">Point Blank Cross</span>
          <div class="dim">The base game. Always loaded, under every mod.</div></div></div></div></section>
    </div>
    <div class="foot">${error ? `<span class="err" role="alert">${esc(error)}</span>` : "Saved on this machine. A changed list loads when you close this window."}</div>`;
  if (busy) el.querySelectorAll<HTMLButtonElement>("button[data-id]").forEach((b) => { b.disabled = true; });
}

/** opens the window inside `parent`, over a page that takes no clicks until it closes */
export async function openModsPanel(parent: HTMLElement): Promise<void> {
  ensureStyles();
  const el = document.createElement("dialog");
  el.className = "pb-mods";
  el.setAttribute("aria-label", "Theater mods");
  el.innerHTML = "<h3>Theater mods</h3><div class=\"lede\">Reading mvm/mods…</div>";
  let changed = false, saving: Promise<unknown> = Promise.resolve();
  el.addEventListener("close", () => { // the Close button, or Escape: after a save still on its way
    el.remove();
    void saving.then(() => { if (changed) { allowLeave(); location.reload(); } });
  });
  parent.appendChild(el);
  el.showModal();
  let mods: ModReport[] = [];
  try { mods = await listMods(); render(el, mods, false); } catch (e) {
    console.error("[mods] reading the list failed", e);
    render(el, mods, false, "The mod list did not load: the dev server did not answer.");
  }
  el.addEventListener("click", (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
    if (!b || b.disabled) return;
    const act = b.dataset.act, id = b.dataset.id ?? "";
    if (act === "close") { el.close(); return; }
    const order = mods.filter((m) => m.selected).map((m) => m.id), i = order.indexOf(id);
    // Add puts a mod on top, as a pack moved into the Selected list
    if (act === "add") order.unshift(id);
    else if (act === "remove") order.splice(i, 1);
    else if (act === "up" || act === "down") { const j = act === "up" ? i - 1 : i + 1; [order[i], order[j]] = [order[j], order[i]]; }
    render(el, mods, true);
    let error = "";
    saving = saveModOrder(order).then((next) => { mods = next; changed = true; }, (e) => {
      console.error("[mods] saving the list failed", e);
      error = "The list was not saved: the dev server did not take it. The order shown is the one saved.";
    }).finally(() => {
      render(el, mods, false, error);
      // keep the keyboard on the mod it moved, or on the next control when that button is gone
      (el.querySelector<HTMLButtonElement>(`button[data-act="${act}"][data-id="${CSS.escape(id)}"]:not(:disabled)`)
        ?? el.querySelector<HTMLButtonElement>(`button[data-id="${CSS.escape(id)}"]:not(:disabled)`))?.focus();
    });
  });
}

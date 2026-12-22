// esp-aim: its options, beside the pause panel while the mouse is free, and the note a hotkey shows in the match.
import { SCHEMA, defaults } from "./settings.js";

const STYLE = "esp-aim-style";
const CSS = `
.esp-aim { position: absolute; top: 12px; right: 12px; bottom: 12px; z-index: 45; width: 292px; box-sizing: border-box; overflow: auto; scrollbar-width: thin;
  padding: 12px 14px; border: 1px solid #8e8e8e; border-radius: 6px; background: rgba(16,16,16,.92); color: #ddd; font: 12px/1.4 Arial, sans-serif; }
.esp-aim.shut { bottom: auto; }
.esp-aim[hidden], .esp-aim.shut .ea-body { display: none; }
.esp-aim .ea-top { display: flex; justify-content: space-between; align-items: center; color: #f0c040; font-size: 13px; }
.esp-aim h4 { margin: 14px 0 4px; font-size: 12px; color: #fc6; }
.esp-aim label { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; align-items: center; min-height: 24px; }
.esp-aim label.wide > input, .esp-aim label.wide > select { grid-column: 1 / -1; width: 100%; box-sizing: border-box; }
.esp-aim kbd { padding: 0 5px; margin-left: 6px; border: 1px solid #666; border-radius: 3px; background: #1d1f20; color: #eee; font: bold 11px Arial, sans-serif; }
.esp-aim output { color: #aaa; font-variant-numeric: tabular-nums; }
.esp-aim input { accent-color: #f0c040; margin: 0; }
.esp-aim input[type=color] { width: 34px; height: 20px; padding: 0; border: 1px solid #666; background: none; }
.esp-aim select, .esp-aim button { padding: 4px 6px; border: 1px solid #666; border-radius: 3px; background: #222; color: #eee; font: inherit; }
.esp-aim button:hover { border-color: #f0c040; }
.esp-aim :focus-visible { outline: 2px solid #f0c040; outline-offset: 1px; }
.esp-aim .ea-reset { margin-top: 14px; width: 100%; }
.esp-aim-note { position: absolute; left: 50%; top: 22%; z-index: 45; transform: translateX(-50%); padding: 5px 12px; border-radius: 4px; background: rgba(0,0,0,.7);
  color: #fff; font: 13px Arial, sans-serif; pointer-events: none; opacity: 0; transition: opacity .2s; }
.esp-aim-note.on { opacity: 1; }
@media (max-width: 1240px) { .esp-aim { width: 232px; } }
`;

const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
export const keyName = (code) => code.replace(/^(Key|Digit)/, "");

export class Panel {
  /** `get()` the options now, `set(id, value)` changes one */
  constructor(parent, get, set) {
    this.get = get;
    this.sync = [];
    if (!document.getElementById(STYLE)) document.head.append(el("style", { id: STYLE, textContent: CSS }));
    const body = el("div", { className: "ea-body" });
    for (const g of SCHEMA) {
      body.append(el("h4", { textContent: g.title }));
      for (const i of g.items) body.append(this.row(i, set));
    }
    const reset = el("button", { type: "button", className: "ea-reset", textContent: "Restore defaults" });
    reset.onclick = () => { for (const [id, v] of Object.entries(defaults())) set(id, v); this.refresh(); };
    body.append(reset);
    const fold = el("button", { type: "button", textContent: "Hide" });
    this.root = el("section", { className: "esp-aim", hidden: true }, el("div", { className: "ea-top" }, el("b", { textContent: "ESP and aim assist" }), fold), body);
    fold.onclick = () => { fold.textContent = this.root.classList.toggle("shut") ? "Show" : "Hide"; };
    // the game keeps Space and Tab from the page (src/game/input.ts); it still gets the key ups, or a key held since the match would stay down
    this.root.addEventListener("keydown", (e) => { if (e.code !== "Escape") e.stopPropagation(); });
    this.noteEl = el("div", { className: "esp-aim-note" });
    this.noteEl.setAttribute("role", "status");
    parent.append(this.root, this.noteEl);
    this.refresh();
  }

  row(i, set) {
    const name = el("span", {}, i.label, ...(i.key ? [el("kbd", { textContent: keyName(i.key) })] : []));
    if (i.type === "bool") {
      const c = el("input", { type: "checkbox" });
      c.onchange = () => set(i.id, c.checked);
      this.sync.push((s) => { c.checked = s[i.id]; });
      return el("label", {}, name, c);
    }
    if (i.type === "color") {
      const c = el("input", { type: "color" });
      c.oninput = () => set(i.id, c.value);
      this.sync.push((s) => { c.value = s[i.id]; });
      return el("label", {}, name, c);
    }
    if (i.type === "pick") {
      const c = el("select", {}, ...i.options.map(([value, textContent]) => el("option", { value, textContent })));
      c.onchange = () => set(i.id, c.value);
      this.sync.push((s) => { c.value = s[i.id]; });
      return el("label", { className: "wide" }, name, c);
    }
    const out = el("output"), c = el("input", { type: "range", min: String(i.min), max: String(i.max), step: String(i.step) });
    const show = () => { out.textContent = i.zero && c.valueAsNumber === 0 ? i.zero : `${c.value}${i.unit ?? ""}`; };
    c.oninput = () => { set(i.id, c.valueAsNumber); show(); };
    this.sync.push((s) => { c.value = String(s[i.id]); show(); });
    return el("label", { className: "wide" }, name, out, c);
  }

  refresh() {
    const s = this.get();
    for (const f of this.sync) f(s);
  }

  show(on) {
    if (this.root.hidden === !on) return;
    if (on) this.refresh();
    this.root.hidden = !on;
  }

  note(text) {
    this.noteEl.textContent = text;
    this.noteEl.classList.add("on");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.noteEl.classList.remove("on"), 1300);
  }

  dispose() {
    clearTimeout(this.timer);
    this.root.remove();
    this.noteEl.remove();
  }
}

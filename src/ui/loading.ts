// [RECRIADO] Loading panel in #blocker: the steps of a load (waiting / running / done or skipped with its time / failed), a bar
// of the steps finished, and what the browser is fetching meanwhile (Resource Timing: files, size, the last one).
import { esc } from "./html";

type State = { kind: "wait" } | { kind: "run"; t0: number } | { kind: "done"; ms: number } | { kind: "skip"; ms: number } | { kind: "fail" };

export interface Loading<K extends string> {
  /** marks `key` running until `p` settles; a rejection fails the step and rejects with it */
  track<T>(key: K, p: Promise<T>): Promise<T>;
  /** as track, but the load goes on without it: a rejection is a warning, the step shows skipped and it resolves to `fallback` */
  optional<T, F>(key: K, p: Promise<T>, fallback: F): Promise<T | F>;
  /** shows `text` under the steps (the panel stays) */
  fail(text: string): void;
  /** stops watching the network and draws the last state; the panel stays until #blocker is replaced. Once only */
  close(): void;
}

const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/** a resource's path for display; a malformed percent sequence stays encoded */
const pathOf = (url: string) => {
  const p = new URL(url).pathname;
  try { return decodeURIComponent(p); } catch { return p; }
};

/** Renders the panel into `host` now. `steps`: key -> label, in display order. */
export function showLoading<K extends string>(host: HTMLElement, title: string, steps: Record<K, string>): Loading<K> {
  const keys = Object.keys(steps) as K[];
  const state = new Map<K, State>(keys.map((k) => [k, { kind: "wait" }]));
  const t0 = performance.now();
  let files = 0, bytes = 0, last = "", raf = 0, closed = false;

  // built once: the bar keeps its element, so its width transition runs
  host.innerHTML = `<div class="ov-panel ld"><div class="ov-meta">${esc(title)}</div><div class="ld-bar"><div></div></div>
    <div class="ld-steps"></div><div class="ld-net"></div><div class="ld-error"></div></div>`;
  const q = (sel: string) => host.querySelector<HTMLElement>(sel)!;
  const bar = q(".ld-bar > div"), list = q(".ld-steps"), net = q(".ld-net"), err = q(".ld-error");

  const row = (k: K): string => {
    const s = state.get(k)!;
    const [mark, right] = s.kind === "done" ? ["✓", secs(s.ms)] : s.kind === "skip" ? ["!", `skipped, ${secs(s.ms)}`]
      : s.kind === "run" ? ["▸", secs(performance.now() - s.t0)] : s.kind === "fail" ? ["✗", "failed"] : ["·", ""];
    return `<div class="ld-step ld-${s.kind}"><span class="ld-mark">${mark}</span><span>${esc(steps[k])}</span><span class="ld-time">${right}</span></div>`;
  };
  const render = () => {
    raf = 0;
    const finished = keys.filter((k) => { const s = state.get(k)!.kind; return s === "done" || s === "skip"; }).length;
    bar.style.width = `${(100 * finished) / keys.length}%`;
    list.innerHTML = keys.map(row).join("");
    net.innerHTML = `${files} files, ${mb(bytes)} · ${secs(performance.now() - t0)}${last ? `<br>${esc(last)}` : ""}`;
  };
  const queue = () => { if (!closed) raf ||= requestAnimationFrame(render); };
  // the running steps' times tick even while nothing is fetched
  const timer = setInterval(queue, 250);

  const obs = new PerformanceObserver((list) => {
    for (const e of list.getEntries() as PerformanceResourceTiming[]) {
      files++;
      bytes += e.transferSize || e.encodedBodySize; // transferSize is 0 from the HTTP cache
      last = pathOf(e.name);
    }
    queue();
  });
  obs.observe({ type: "resource" });
  render();

  const set = (k: K, s: State) => { state.set(k, s); queue(); };
  const settle = async <T, F>(key: K, p: Promise<T>, soft: { fallback: F } | null): Promise<T | F> => {
    const t = performance.now();
    set(key, { kind: "run", t0: t });
    try {
      const v = await p;
      const ms = performance.now() - t;
      console.info(`[load] ${steps[key]}: ${Math.round(ms)} ms`);
      set(key, { kind: "done", ms });
      return v;
    } catch (e) {
      if (!soft) {
        console.error(`[load] ${steps[key]} failed`, e);
        set(key, { kind: "fail" });
        throw e;
      }
      console.warn(`[load] ${steps[key]} skipped`, e);
      set(key, { kind: "skip", ms: performance.now() - t });
      return soft.fallback;
    }
  };
  return {
    track<T>(key: K, p: Promise<T>) { return settle<T, never>(key, p, null); },
    optional(key, p, fallback) { return settle(key, p, { fallback }); },
    fail(text) { err.textContent = text; },
    close() {
      if (closed) return;
      closed = true;
      obs.disconnect();
      clearInterval(timer);
      cancelAnimationFrame(raf);
      render();
    },
  };
}

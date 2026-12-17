// [RECRIADO] Asset URLs go through assetUrl: the theater's mod overlay (src/mods.ts) answers for a changed file. The fetch / XHR
// hooks here and the DOM ones in assetBoot.ts apply it; without an overlay every URL stays as it is.
let overlay: (url: string) => string = (url) => url;

export const assetUrl = (url: string): string => overlay(url);

export function setAssetOverlay(f: (url: string) => string): void { overlay = f; }

/** url(...) in CSS text: double-quoted, single-quoted (a path may hold parentheses) or bare */
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^'"()\s]+))\s*\)/g;
/** every url(...) of `css` through `resolve`; a changed one is written double-quoted (a resolved store URL has its
 *  segments percent-encoded, so no '"' in it) */
export const cssUrls = (css: string, resolve: (url: string) => string): string => (css.includes("url(")
  ? css.replace(CSS_URL, (m, dq?: string, sq?: string, bare?: string) => {
    const u = (dq ?? sq ?? bare ?? "").trim();
    const to = resolve(u);
    return to === u ? m : `url("${to}")`;
  })
  : css);

/** fetch() and XMLHttpRequest.open() go through assetUrl */
export function installFetchHooks(): void {
  const orig = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (typeof input === "string" || input instanceof URL) return orig(assetUrl(String(input)), init);
    const to = assetUrl(input.url);
    return orig(to === input.url ? input : new Request(to, input), init);
  };
  const open = XMLHttpRequest.prototype.open as (this: XMLHttpRequest, ...a: unknown[]) => void;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    open.call(this, method, assetUrl(String(url)), ...rest);
  } as typeof XMLHttpRequest.prototype.open;
}

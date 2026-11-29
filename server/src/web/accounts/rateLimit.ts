const WINDOW_MS = 60_000;
const MAX_HITS = 10;

const hits = new Map<string, number[]>();
// keys whose hits all left the window go: every address that ever called would stay otherwise
setInterval(() => {
  const now = Date.now();
  for (const [k, list] of hits) if (!list.some((t) => now - t < WINDOW_MS)) hits.delete(k);
}, WINDOW_MS).unref();

export function isRateLimited(key: string): boolean {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  hits.set(key, list);
  return list.length > MAX_HITS;
}

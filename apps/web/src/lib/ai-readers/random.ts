// Small deterministic helpers shared by the browser, the Edge Function and tests.
// No dependencies, so the same file runs in Node, Deno and the bundled web app.

export type Rng = () => number;

/** FNV-1a 32-bit hash with a murmur3 finalizer. Stable across runtimes; used for seeds and fingerprints. */
export function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // murmur3 finalizer: FNV alone leaves the high bits nearly unchanged for similar keys.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** mulberry32: tiny, fast, good enough for picking names and traits. */
export function seededRng(seed: number | string): Rng {
  let a = typeof seed === "string" ? hashString(seed) : seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

export function intBetween(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

/** Weighted sample without replacement. Items with weight <= 0 are never chosen. */
export function weightedSample<T>(
  rng: Rng,
  items: readonly T[],
  weight: (item: T) => number,
  count: number,
): T[] {
  const pool = items.map((item) => ({ item, w: Math.max(0, weight(item)) }));
  const out: T[] = [];
  while (out.length < count) {
    const total = pool.reduce((sum, p) => sum + p.w, 0);
    if (total <= 0) break;
    let r = rng() * total;
    const index = pool.findIndex((p) => (r -= p.w) < 0);
    const chosen = pool.splice(index === -1 ? pool.length - 1 : index, 1)[0];
    out.push(chosen.item);
  }
  return out;
}

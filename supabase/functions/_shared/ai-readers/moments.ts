// Deterministic choice of which paragraphs in a chapter get automatic comments.
// Same book seed + chapter + paragraph ids always gives the same picks, on any device.

import { seededRng } from "./random.ts";

export type Paragraph = { id: string; text: string };

export function eligible(p: Paragraph): boolean {
  return p.text.split(/\s+/).filter(Boolean).length >= 6;
}

/** Interest score: longer, quoted, questioning or emphatic paragraphs are likelier picks. */
function score(p: Paragraph): number {
  const words = p.text.split(/\s+/).length;
  let s = Math.min(words, 80) / 80;
  if (/[“"]/.test(p.text)) s += 0.35;
  if (/\?/.test(p.text)) s += 0.2;
  if (/!/.test(p.text)) s += 0.15;
  if (/\*\*|__/.test(p.text)) s += 0.2;
  return s;
}

export function selectMoments(
  seed: string,
  chapterId: string,
  paragraphs: Paragraph[],
  density: "sparse" | "normal" = "normal",
  cap = 6,
): string[] {
  const rng = seededRng(`${seed}:${chapterId}`);
  const pool = paragraphs.filter(eligible);
  const rate = density === "sparse" ? 0.2 : 0.35;
  const want = Math.min(cap, Math.max(1, Math.round(pool.length * rate)));
  return pool
    .map((p, index) => ({ p, index, key: score(p) * (0.5 + rng()) }))
    .sort((a, b) => b.key - a.key)
    .slice(0, want)
    .sort((a, b) => a.index - b.index)
    .map((x) => x.p.id);
}

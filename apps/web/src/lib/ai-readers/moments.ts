// Deterministic choice of which paragraphs get automatic comments.
// Each paragraph is decided on its own from the book seed and its block id, so the
// choice is the same on every device and survives chapter renames, splits and merges.

import { hashString } from "./random.ts";

export type Paragraph = { id: string; text: string };
export type Density = "sparse" | "normal";

export const MIN_WORDS = 6;

export function eligible(p: Paragraph): boolean {
  return p.text.split(/\s+/).filter(Boolean).length >= MIN_WORDS;
}

/** 0..1.6 interest score: longer, quoted, questioning or emphatic paragraphs are likelier picks. */
export function score(text: string): number {
  const words = text.split(/\s+/).filter(Boolean).length;
  let s = Math.min(words, 80) / 80;
  if (/[“"]/.test(text)) s += 0.35;
  if (/\?/.test(text)) s += 0.2;
  if (/!/.test(text)) s += 0.15;
  return s;
}

const BASE: Record<Density, number> = { sparse: 0.14, normal: 0.26 };

export function isMoment(
  seed: string,
  p: Paragraph,
  density: Density = "normal",
): boolean {
  if (!eligible(p)) return false;
  const roll = hashString(`${seed}:moment:${p.id}`) / 4294967296;
  return roll < BASE[density] * (0.6 + score(p.text));
}

export function selectMoments(
  seed: string,
  paragraphs: Paragraph[],
  density: Density = "normal",
): string[] {
  return paragraphs.filter((p) => isMoment(seed, p, density)).map((p) => p.id);
}

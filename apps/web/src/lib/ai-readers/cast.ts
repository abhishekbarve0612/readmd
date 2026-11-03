// Seeded cast of fictional AI readers for one book.
// Profiles are composed from independent trait dimensions rather than fixed
// archetypes, so two books never get quite the same crowd.

import {
  intBetween,
  pick,
  type Rng,
  seededRng,
  weightedSample,
} from "./random.ts";

export const TRAIT_CATALOG_VERSION = 1;

export type Interest =
  | "characters"
  | "plot"
  | "prose"
  | "ideas"
  | "humor"
  | "practical"
  | "detail"
  | "emotion";

export type ReaderProfile = {
  id: string; // stable within the book, e.g. "r3"
  name: string; // display handle
  interests: Interest[]; // strongest first
  humor: string;
  temperament: string;
  skepticism: string;
  patience: string;
  length: "terse" | "short" | "chatty";
  typing: string;
  /** Relative chance of speaking at a selected moment (0.4–1.6). */
  talkativeness: number;
};

// What each interest makes a reader notice. Fed to the prompt and used for
// matching passages, so keep the wording concrete.
export const INTEREST_NOTES: Record<Interest, string> = {
  characters: "people, motives, relationships, who is lying or hurting",
  plot: "what happens next, setups, twists, guessing outcomes",
  prose: "the exact wording, rhythm, an image or sentence that lands",
  ideas: "arguments, philosophy, whether a claim actually holds up",
  humor: "anything absurd, awkward or quietly funny",
  practical: "whether this applies to real life, trying it out themselves",
  detail: "small specifics, objects, setting, numbers, inconsistencies",
  emotion: "how a moment feels, being moved, being uncomfortable",
};

const HUMOR = [
  "dry and understated",
  "goofy, likes a silly aside",
  "sarcastic but not mean",
  "rarely jokes",
  "self-deprecating",
];
const TEMPERAMENT = [
  "reserved, says little but means it",
  "warm and encouraging toward other readers",
  "excitable, reacts in the moment",
  "calm and reflective",
  "blunt",
];
const SKEPTICISM = [
  "takes the text at its word",
  "curious, asks questions",
  "suspicious, assumes there is a catch",
  "contrarian, enjoys disagreeing",
];
const PATIENCE = [
  "impatient, wants things to move",
  "steady",
  "savors slow passages",
];
const TYPING = [
  "all lowercase, light punctuation",
  "proper sentences and punctuation",
  "uses exclamation marks freely",
  "trails off with ellipses sometimes",
  "occasional single emoji at the end",
  "short fragments, no full stop at the end",
];

const FIRST = [
  "mara",
  "tomas",
  "ines",
  "kofi",
  "yuki",
  "devika",
  "oren",
  "lena",
  "sami",
  "rafa",
  "nell",
  "ade",
  "priya",
  "jonah",
  "wren",
  "hana",
  "ilya",
  "zoe",
  "teo",
  "amara",
  "felix",
  "noor",
  "bea",
  "cass",
];
const WORDS = [
  "marginalia",
  "inkwell",
  "lamplight",
  "dogear",
  "footnote",
  "bookmark",
  "paperback",
  "chapter",
  "quietpage",
  "slowreader",
  "nightowl",
  "reread",
  "spine",
  "foxed",
  "underline",
];

function handle(rng: Rng, taken: Set<string>): string {
  // Never reuse a first name or a word within one cast, so handles stay easy to tell apart.
  for (;;) {
    const first = pick(rng, FIRST);
    const word = pick(rng, WORDS);
    if (taken.has(first) || taken.has(word)) continue;
    const style = intBetween(rng, 0, 4);
    if (taken.has(`style${style}:2`)) continue; // at most two handles per pattern
    taken.add(
      taken.has(`style${style}:1`) ? `style${style}:2` : `style${style}:1`,
    );
    const usesFirst = style !== 1 && style !== 4;
    const usesWord = style !== 2 && style !== 3;
    const name =
      style === 0
        ? `${first}_${word}`
        : style === 1
          ? `${word}${intBetween(rng, 7, 99)}`
          : style === 2
            ? first[0].toUpperCase() + first.slice(1)
            : style === 3
              ? `${first}reads`
              : `the${word}`;
    if (usesFirst) taken.add(first);
    if (usesWord) taken.add(word);
    return name;
  }
}

const ALL_INTERESTS = Object.keys(INTEREST_NOTES) as Interest[];

/** Deal values from shuffled decks so a cast spreads across each dimension instead of clumping. */
function deal<T>(rng: Rng, values: readonly T[], count: number): T[] {
  const out: T[] = [];
  while (out.length < count) {
    const deck = [...values];
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    out.push(...deck);
  }
  return out.slice(0, count);
}

export function generateCast(seed: string | number): ReaderProfile[] {
  const rng = seededRng(seed);
  const size = intBetween(rng, 8, 10);
  const taken = new Set<string>(["reads"]);
  const cast: ReaderProfile[] = [];
  const humor = deal(rng, HUMOR, size);
  const temperament = deal(rng, TEMPERAMENT, size);
  const skepticism = deal(rng, SKEPTICISM, size);
  const patience = deal(rng, PATIENCE, size);
  const typing = deal(rng, TYPING, size);
  const lead = deal(rng, ALL_INTERESTS, size);
  for (let i = 0; i < size; i++) {
    const others = weightedSample(
      rng,
      ALL_INTERESTS.filter((x) => x !== lead[i]),
      () => 1,
      intBetween(rng, 0, 2),
    );
    const interests = [lead[i], ...others];
    const lengthRoll = rng();
    cast.push({
      id: `r${i + 1}`,
      name: handle(rng, taken),
      interests,
      humor: humor[i],
      temperament: temperament[i],
      skepticism: skepticism[i],
      patience: patience[i],
      length:
        lengthRoll < 0.3 ? "terse" : lengthRoll < 0.85 ? "short" : "chatty",
      typing: typing[i],
      talkativeness: Math.round((0.4 + rng() * 1.2) * 100) / 100,
    });
  }
  return cast;
}

// Cheap passage signals so interests nudge who speaks. Deliberately crude:
// the model still decides whether anything is worth saying.
const SIGNALS: Record<Interest, RegExp> = {
  characters:
    /[“"][^”"]+[”"]|\b(he|she|they|friend|mother|father|asked|said)\b/i,
  plot: /\b(suddenly|then|before|after|until|secret|door|letter|waited|next)\b/i,
  prose: /[;:—]|\b(like a|as if|light|shape|silence)\b/i,
  ideas: /\b(think|truth|mind|believe|should|must|why|meaning|attention)\b/i,
  humor: /[!?]|\b(laugh|joke|absurd|ridiculous)\b/i,
  practical: /\b(we can|you can|practice|habit|try|phone|time|every day)\b/i,
  detail: /\d|\b(desk|notebook|chair|page|room|table|window)\b/i,
  emotion: /\b(feel|felt|fear|love|grief|alone|honest|generosity|afraid)\b/i,
};

/**
 * Choose candidate speakers for one moment. `recent` holds profile ids that
 * spoke recently (most recent first); they are down-weighted, not banned.
 */
export function pickSpeakers(
  cast: ReaderProfile[],
  passage: string,
  rng: Rng,
  count: number,
  recent: string[] = [],
  /** Profile ids already in this conversation; they are likelier to answer. */
  present: string[] = [],
): ReaderProfile[] {
  return weightedSample(
    rng,
    cast,
    (p) => {
      let w = p.talkativeness;
      if (present.includes(p.id)) w *= 1.8;
      p.interests.forEach((interest, rank) => {
        if (SIGNALS[interest].test(passage)) w *= rank === 0 ? 2.2 : 1.5;
      });
      const r = recent.indexOf(p.id);
      if (r !== -1) w *= r < 2 ? 0.25 : 0.6;
      return w;
    },
    count,
  );
}

export function describeProfile(p: ReaderProfile): string {
  const lengths = {
    terse: "usually a few words, sometimes one short sentence",
    short: "one or two sentences",
    chatty: "two or three sentences, now and then a longer thought",
  } as const;
  return [
    `${p.id} "${p.name}"`,
    `  notices: ${p.interests.map((i) => INTEREST_NOTES[i]).join("; ")}`,
    `  humor: ${p.humor}; manner: ${p.temperament}; stance: ${p.skepticism}; pace: ${p.patience}`,
    `  length: ${lengths[p.length]}; typing: ${p.typing}`,
  ].join("\n");
}

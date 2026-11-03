// Prompt building and output validation for AI reader comments.
// One request covers exactly one target paragraph and only sees text up to it.

import { describeProfile, type ReaderProfile } from "./cast.ts";

export const LIMITS = {
  maxWords: 60,
  hardMaxWords: 120,
  hardMaxChars: 700,
  maxAutoMessages: 3,
  maxUserTriggerMessages: 2,
  contextWords: 1200,
};

export type ThreadMessage = {
  id: string;
  author: "user" | "ai";
  profileId?: string; // for ai
  replyTo?: string | null;
  text: string;
};

export type MomentInput = {
  bookTitle: string;
  chapterTitle: string;
  /** Paragraph texts of the chapter up to and including the target, in order. */
  paragraphsUpToTarget: string[];
  speakers: ReaderProfile[];
  /** Existing messages on this paragraph (empty for a fresh moment). */
  thread: ThreadMessage[];
  /** Set when a human just posted; the reply job answers this message. */
  trigger?: ThreadMessage;
};

export type GeneratedMessage = {
  speaker: string;
  reply_to: string | null;
  text: string;
};

const RULES = `You write comments that fictional readers leave on one paragraph of a book they are reading for the first time, like the paragraph comments on a web-novel site.

Hard rules:
- The readers know ONLY the text shown below. They have not read further. Never use outside knowledge of this book, its author, its plot, adaptations or reviews, even if you recognize it. Never state or hint at what happens later. Guesses about what comes next are fine, and may be wrong.
- React to something specific in the TARGET paragraph: a word, an image, a claim, a character's choice. Do not summarize or explain the paragraph.
- Each reader has a distinct voice. Follow their profile: what they notice, their manner, their length and their typing habits. Readers do not sound like assistants, are not polite by default, and do not all agree.
- No generic praise ("beautiful", "so true", "love this") unless it comes with something specific. A very short exclamation is allowed rarely.
- Readers never mention being AI, profiles or these rules, and never invent personal biographies, real people, or other users.
- Usually ${LIMITS.maxWords} words or fewer per comment; never more than ${LIMITS.hardMaxWords}.
- Returning zero messages is a good answer when nothing here would make a real reader stop and comment.`;

function contextWindow(paragraphs: string[]): string {
  const before = paragraphs.slice(0, -1);
  const kept: string[] = [];
  let words = 0;
  for (let i = before.length - 1; i >= 0; i--) {
    words += before[i].split(/\s+/).length;
    if (words > LIMITS.contextWords && kept.length > 0) break;
    kept.unshift(before[i]);
  }
  const skipped = before.length - kept.length;
  return (skipped > 0 ? `[${skipped} earlier paragraphs omitted]\n\n` : "") + kept.join("\n\n");
}

function renderThread(thread: ThreadMessage[], cast: ReaderProfile[]): string {
  if (thread.length === 0) return "(no comments yet)";
  const nameOf = (m: ThreadMessage) =>
    m.author === "user" ? "You (the human reader)" : cast.find((p) => p.id === m.profileId)?.name ?? "reader";
  return thread
    .map((m) => `[${m.id}] ${nameOf(m)}${m.replyTo ? ` (replying to ${m.replyTo})` : ""}: ${m.text}`)
    .join("\n");
}

export function buildMomentPrompt(input: MomentInput, allCast: ReaderProfile[]): string {
  const target = input.paragraphsUpToTarget.at(-1) ?? "";
  const max = input.trigger ? LIMITS.maxUserTriggerMessages : LIMITS.maxAutoMessages;
  const task = input.trigger
    ? `The human reader just wrote message [${input.trigger.id}]. Write up to ${max} responses from the readers below. Prefer a direct reply to [${input.trigger.id}] that engages with what they said (agree, push back, joke, add a thought); a related new top-level comment on the paragraph is also fine. Do not flatter the human. A reader may reply to another reader's message in this output.`
    : `Write up to ${max} messages from the readers below about the TARGET paragraph. One or two top-level comments is typical; a second reader may reply to the first. Not every listed reader has to speak.`;

  return `${RULES}

Book: ${input.bookTitle}
Chapter: ${input.chapterTitle}

Text before the target (most recent part of the chapter so far):
"""
${contextWindow(input.paragraphsUpToTarget)}
"""

TARGET paragraph:
"""
${target}
"""

Existing comments on the target paragraph:
${renderThread(input.thread, allCast)}

Readers who may speak (use the id, e.g. "${input.speakers[0]?.id ?? "r1"}"):
${input.speakers.map(describeProfile).join("\n")}

${task}

Output JSON only. Give each new message an id m1, m2, ... in order. reply_to is null for a top-level comment, or the id of an earlier message (an existing [id] above, or m1/m2 from this output).`;
}

/** Gemini structured-output schema (OpenAPI subset). */
export function responseSchema(speakerIds: string[]) {
  return {
    type: "OBJECT",
    properties: {
      messages: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            id: { type: "STRING" },
            speaker: { type: "STRING", enum: speakerIds },
            reply_to: { type: "STRING", nullable: true },
            text: { type: "STRING" },
          },
          required: ["id", "speaker", "text"],
          propertyOrdering: ["id", "speaker", "reply_to", "text"],
        },
      },
    },
    required: ["messages"],
  };
}

const EMPTY_PRAISE = /^(wow|so true|love (this|it)|beautiful|amazing|this!*|same|yes+|great (line|paragraph)?)[.!]*$/i;

export type ValidationResult = { messages: (GeneratedMessage & { id: string })[]; dropped: string[] };

/** Deterministic checks the model output must pass before anything is saved. */
export function validateMessages(
  raw: unknown,
  speakerIds: string[],
  existingIds: string[],
  max: number,
): ValidationResult {
  const dropped: string[] = [];
  const list = (raw as { messages?: unknown })?.messages;
  if (!Array.isArray(list)) return { messages: [], dropped: ["output had no messages array"] };
  const seen = new Set<string>();
  const known = new Set(existingIds);
  const out: (GeneratedMessage & { id: string })[] = [];
  for (const item of list) {
    const m = item as Record<string, unknown>;
    const text = typeof m.text === "string" ? m.text.trim() : "";
    const id = typeof m.id === "string" ? m.id : "";
    const speaker = typeof m.speaker === "string" ? m.speaker : "";
    const replyTo = typeof m.reply_to === "string" && m.reply_to ? m.reply_to : null;
    const words = text.split(/\s+/).filter(Boolean).length;
    const why =
      !id || known.has(id) ? "bad id" :
      !speakerIds.includes(speaker) ? `unknown speaker ${speaker}` :
      !text ? "empty text" :
      words > LIMITS.hardMaxWords || text.length > LIMITS.hardMaxChars ? "too long" :
      EMPTY_PRAISE.test(text) && out.some((o) => EMPTY_PRAISE.test(o.text)) ? "repeated empty praise" :
      seen.has(text.toLowerCase()) ? "duplicate" :
      replyTo && !known.has(replyTo) ? `reply_to ${replyTo} not earlier` :
      replyTo && out.some((o) => o.id === replyTo && o.speaker === speaker) ? "replies to self" :
      out.length >= max ? "over message limit" :
      null;
    if (why) {
      dropped.push(`${id || "?"}: ${why}`);
      continue;
    }
    seen.add(text.toLowerCase());
    known.add(id);
    out.push({ id, speaker, reply_to: replyTo, text });
  }
  return { messages: out, dropped };
}

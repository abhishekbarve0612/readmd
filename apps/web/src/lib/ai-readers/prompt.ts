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
  threadMessages: 30,
};

/** A saved comment on the target paragraph. `id` is the real (uuid) id. */
export type ThreadMessage = {
  id: string;
  author: "user" | "ai";
  profileId?: string | null;
  /** The message this one answers, if any. */
  replyTo?: string | null;
  text: string;
};

export type MomentInput = {
  bookTitle: string;
  chapterTitle: string;
  /** Paragraph texts of the chapter up to and including the target, in order. */
  paragraphsUpToTarget: string[];
  speakers: ReaderProfile[];
  /** Existing messages on this paragraph, oldest first. */
  thread: ThreadMessage[];
  /** Set when a human just posted; the job answers this message. Must be in `thread`. */
  triggerId?: string;
};

export type BuiltPrompt = {
  prompt: string;
  /** Prompt label (c1, c2, ...) → real message id for existing messages. */
  labels: Map<string, string>;
  max: number;
};

const RULES = `You write comments that fictional readers leave on one paragraph of a book they are reading for the first time, like the paragraph comments on a web-novel site.

Hard rules:
- The readers know ONLY the text shown below. They have not read further. Never use outside knowledge of this book, its author, its plot, adaptations or reviews, even if you recognize it. Never state or hint at what happens later. Guesses about what comes next are fine, and may be wrong.
- React to something specific in the TARGET paragraph: a word, an image, a claim, a character's choice. Do not summarize or explain the paragraph.
- Each reader has a distinct voice. Follow their profile: what they notice, their manner, their length and their typing habits. Readers do not sound like assistants, are not polite by default, and do not all agree.
- A reply answers the exact message it replies to: pick up its point, question or joke and push it somewhere (disagree, add a detail, answer the question, make fun of it). A reply that would make sense as a standalone comment on the paragraph is wrong; make that a top-level comment instead. Repliers often disagree.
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
  return (
    (skipped > 0 ? `[${skipped} earlier paragraphs omitted]\n\n` : "") +
    kept.join("\n\n")
  );
}

export function buildMomentPrompt(
  input: MomentInput,
  allCast: ReaderProfile[],
): BuiltPrompt {
  const target = input.paragraphsUpToTarget.at(-1) ?? "";
  const max = input.triggerId
    ? LIMITS.maxUserTriggerMessages
    : LIMITS.maxAutoMessages;
  const thread = input.thread.slice(-LIMITS.threadMessages);
  if (input.triggerId && !thread.some((m) => m.id === input.triggerId))
    thread.push(...input.thread.filter((m) => m.id === input.triggerId));
  const labels = new Map<string, string>();
  const labelOf = new Map<string, string>();
  thread.forEach((m, i) => {
    labels.set(`c${i + 1}`, m.id);
    labelOf.set(m.id, `c${i + 1}`);
  });
  const nameOf = (m: ThreadMessage) =>
    m.author === "user"
      ? "the human reader"
      : (allCast.find((p) => p.id === m.profileId)?.name ?? "a reader");
  const rendered = thread.length
    ? thread
        .map((m) => {
          const to = m.replyTo && labelOf.get(m.replyTo);
          return `[${labelOf.get(m.id)}] ${nameOf(m)}${to ? ` (replying to ${to})` : ""}: ${m.text}`;
        })
        .join("\n")
    : "(no comments yet)";
  const trigger = input.triggerId ? labelOf.get(input.triggerId) : undefined;
  const task = trigger
    ? `The human reader just wrote [${trigger}]. Write up to ${max} responses from the readers below. Prefer a direct reply to [${trigger}] that engages with what they actually said (agree, push back, joke, answer a question, add a thought); a related new top-level comment on the paragraph is also fine. Do not flatter the human. A reader may instead reply to another message in this output.`
    : `Write up to ${max} messages from the readers below about the TARGET paragraph. One or two top-level comments is typical; another reader may reply to one of them. Not every listed reader has to speak.${thread.length ? " Do not repeat points already made in the existing comments." : ""}`;

  const prompt = `${RULES}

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
${rendered}

Readers who may speak (use the id, e.g. "${input.speakers[0]?.id ?? "r1"}"):
${input.speakers.map(describeProfile).join("\n")}

${task}

Output JSON only. Give each new message an id m1, m2, ... in order. reply_to is null for a top-level comment, or the id of an earlier message (an existing [c..] above, or an m.. from this output).`;
  return { prompt, labels, max };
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

const EMPTY_PRAISE =
  /^(wow|so true|love (this|it)|beautiful|amazing|this!*|same|yes+|great (line|paragraph)?)[.!]*$/i;

export type ValidMessage = {
  id: string;
  speaker: string;
  reply_to: string | null;
  text: string;
};
export type ValidationResult = { messages: ValidMessage[]; dropped: string[] };

/**
 * Deterministic checks the model output must pass before anything is saved.
 * `existingLabels` are the [c..] labels shown in the prompt.
 */
export function validateMessages(
  raw: unknown,
  speakerIds: string[],
  existingLabels: string[],
  max: number,
): ValidationResult {
  const dropped: string[] = [];
  const list = (raw as { messages?: unknown })?.messages;
  if (!Array.isArray(list))
    return { messages: [], dropped: ["output had no messages array"] };
  const seen = new Set<string>();
  const known = new Set(existingLabels);
  const out: ValidMessage[] = [];
  for (const item of list) {
    const m = (item ?? {}) as Record<string, unknown>;
    const text = typeof m.text === "string" ? m.text.trim() : "";
    const id = typeof m.id === "string" ? m.id : "";
    const speaker = typeof m.speaker === "string" ? m.speaker : "";
    const replyTo =
      typeof m.reply_to === "string" && m.reply_to ? m.reply_to : null;
    const words = text.split(/\s+/).filter(Boolean).length;
    const why =
      !/^m\d{1,2}$/.test(id) || known.has(id)
        ? "bad id"
        : !speakerIds.includes(speaker)
          ? `unknown speaker ${speaker}`
          : !text
            ? "empty text"
            : words > LIMITS.hardMaxWords || text.length > LIMITS.hardMaxChars
              ? "too long"
              : EMPTY_PRAISE.test(text) &&
                  out.some((o) => EMPTY_PRAISE.test(o.text))
                ? "repeated empty praise"
                : seen.has(text.toLowerCase())
                  ? "duplicate"
                  : replyTo && !known.has(replyTo)
                    ? `reply_to ${replyTo} not earlier`
                    : replyTo &&
                        out.some(
                          (o) => o.id === replyTo && o.speaker === speaker,
                        )
                      ? "replies to self"
                      : out.length >= max
                        ? "over message limit"
                        : null;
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

export type CommentRow = {
  id: string;
  author: "ai";
  profile_id: string;
  /** Top-level comment this sits under (one level of nesting). */
  parent_id: string | null;
  /** The exact message it answers (may be the parent or another reply). */
  reply_to: string | null;
  body: string;
};

/**
 * Turn validated output into rows: assigns real ids, flattens nesting to one level
 * (parent = the root of the thread) and keeps the exact addressee in reply_to.
 */
export function toCommentRows(
  messages: ValidMessage[],
  labels: Map<string, string>,
  thread: ThreadMessage[],
  newId: () => string,
  parentOf: (id: string) => string | null,
): CommentRow[] {
  const ids = new Map(labels);
  const roots = new Map<string, string>();
  for (const m of thread) roots.set(m.id, parentOf(m.id) ?? m.id);
  const rows: CommentRow[] = [];
  for (const m of messages) {
    const id = newId();
    ids.set(m.id, id);
    const target = m.reply_to ? ids.get(m.reply_to)! : null;
    const root = target ? (roots.get(target) ?? target) : null;
    roots.set(id, root ?? id);
    rows.push({
      id,
      author: "ai",
      profile_id: m.speaker,
      parent_id: root,
      reply_to: target,
      body: m.text,
    });
  }
  return rows;
}

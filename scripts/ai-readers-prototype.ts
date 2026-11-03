// Prototype: generate AI reader comments for one chapter and write a readable report.
//
//   node scripts/ai-readers-prototype.ts <chapter.md> [--seed s] [--model m] [--reply "text"] [--dry]
//
// Reads GEMINI_API_KEY (and optional GEMINI_MODEL) from the environment or from
// apps/web/.env.local. With --dry, or with no key, it writes the prompts only.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  generateCast,
  pickSpeakers,
  type ReaderProfile,
} from "../apps/web/src/lib/ai-readers/cast.ts";
import { generateJson } from "../apps/web/src/lib/ai-readers/gemini.ts";
import {
  selectMoments,
  type Paragraph,
} from "../apps/web/src/lib/ai-readers/moments.ts";
import {
  buildMomentPrompt,
  responseSchema,
  type ThreadMessage,
  toCommentRows,
  validateMessages,
} from "../apps/web/src/lib/ai-readers/prompt.ts";
import { seededRng } from "../apps/web/src/lib/ai-readers/random.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? undefined : args[i + 1];
};
const file = args.find(
  (a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"),
);
if (!file) {
  console.error(
    "usage: node scripts/ai-readers-prototype.ts <chapter.md> [--seed s] [--model m] [--reply text] [--dry]",
  );
  process.exit(1);
}

function loadEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const path of [
    join(root, "apps/web/.env.local"),
    join(root, "supabase/functions/.env"),
  ]) {
    if (existsSync(path)) {
      for (const line of readFileSync(path, "utf8").split("\n")) {
        const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
        if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
      }
    }
  }
  return { ...env, ...(process.env as Record<string, string>) };
}

/** Split a readmd chapter export (anchor comments before each block) into paragraphs. */
function parseChapter(md: string): { title: string; paragraphs: Paragraph[] } {
  const parts = md.split(/<a id="block-([0-9a-f]+)"><\/a>/);
  let title = basename(file!, ".md");
  const paragraphs: Paragraph[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    const raw = parts[i + 1].trim();
    if (!raw) continue;
    if (raw.startsWith("#")) {
      title = raw.replace(/^#+\s*/, "");
      continue;
    }
    paragraphs.push({
      id: parts[i],
      text: raw.replace(/\*\*|__/g, "").replace(/\s+/g, " "),
    });
  }
  return { title, paragraphs };
}

const env = loadEnv();
const seed = flag("seed") ?? "prototype-seed-1";
const model = flag("model") ?? env.GEMINI_MODEL ?? "gemini-2.5-flash";
const replyText = flag("reply");
const dry = args.includes("--dry") || !env.GEMINI_API_KEY;

const md = readFileSync(resolve(file), "utf8");
const { title: chapterTitle, paragraphs } = parseChapter(md);
const bookTitle =
  flag("book") ?? basename(dirname(resolve(file))).replace(/-[0-9a-f]{8}$/, "");
const cast = generateCast(seed);
const moments = selectMoments(seed, paragraphs);
const rng = seededRng(`${seed}:speakers`);
const name = (id: string) => cast.find((p) => p.id === id)?.name ?? id;

const report: string[] = [
  `# AI reader prototype: ${bookTitle}, "${chapterTitle}"`,
  "",
  `Seed \`${seed}\`, model \`${dry ? "(dry run, no model call)" : model}\`.`,
  "",
  "## Cast",
  "",
  ...cast.map(
    (p: ReaderProfile) =>
      `- **${p.name}** (${p.id}): notices ${p.interests.join(", ")}; ${p.temperament}; ${p.skepticism}; humor ${p.humor}; ${p.length}; ${p.typing}; talkativeness ${p.talkativeness}`,
  ),
  "",
];
const prompts: string[] = [];
const recent: string[] = [];
let usageTotal = 0;
let firstThread: {
  index: number;
  thread: ThreadMessage[];
  parents: Map<string, string | null>;
} | null = null;
let counter = 0;

/** Runs one request and returns the new messages as saved rows (real ids, one-level nesting). */
async function run(
  index: number,
  thread: ThreadMessage[],
  parents: Map<string, string | null>,
  triggerId?: string,
) {
  const upTo = paragraphs.slice(0, index + 1).map((p) => p.text);
  const present = [
    ...new Set(thread.map((m) => m.profileId).filter((x): x is string => !!x)),
  ];
  const speakers = pickSpeakers(
    cast,
    upTo.at(-1)!,
    rng,
    triggerId ? 2 : 3,
    recent,
    triggerId ? present : [],
  );
  const built = buildMomentPrompt(
    {
      bookTitle,
      chapterTitle,
      paragraphsUpToTarget: upTo,
      speakers,
      thread,
      triggerId,
    },
    cast,
  );
  prompts.push(
    `===== paragraph ${index + 1}${triggerId ? " (reply to human)" : ""} =====\n${built.prompt}\n`,
  );
  if (dry) return [];
  const ids = speakers.map((s) => s.id);
  const result = await generateJson({
    apiKey: env.GEMINI_API_KEY,
    model,
    prompt: built.prompt,
    schema: responseSchema(ids),
  });
  usageTotal += result.usage?.totalTokenCount ?? 0;
  const { messages, dropped } = validateMessages(
    result.json,
    ids,
    [...built.labels.keys()],
    built.max,
  );
  for (const m of messages) recent.unshift(m.speaker);
  if (dropped.length)
    report.push(`_Validator dropped: ${dropped.join("; ")}_`, "");
  return toCommentRows(
    messages,
    built.labels,
    thread,
    () => `id${++counter}`,
    (id) => parents.get(id) ?? null,
  );
}

function render(thread: ThreadMessage[], parents: Map<string, string | null>) {
  const who = (m: ThreadMessage) =>
    m.author === "user" ? "You" : name(m.profileId!);
  const byId = new Map(thread.map((m) => [m.id, m]));
  for (const root of thread.filter((m) => !parents.get(m.id))) {
    report.push(`**${who(root)}**: ${root.text}`, "");
    for (const r of thread.filter((m) => parents.get(m.id) === root.id)) {
      const to = r.replyTo ? byId.get(r.replyTo) : null;
      report.push(
        `    ↳ **${who(r)}**${to ? ` (to ${who(to)})` : ""}: ${r.text}`,
        "",
      );
    }
  }
}

function absorb(
  thread: ThreadMessage[],
  parents: Map<string, string | null>,
  rows: Awaited<ReturnType<typeof run>>,
) {
  for (const r of rows) {
    thread.push({
      id: r.id,
      author: "ai",
      profileId: r.profile_id,
      replyTo: r.reply_to,
      text: r.body,
    });
    parents.set(r.id, r.parent_id);
  }
}

report.push("## Automatic comments", "");
for (const id of moments) {
  const index = paragraphs.findIndex((p) => p.id === id);
  report.push(
    `### Paragraph ${index + 1}`,
    "",
    `> ${paragraphs[index].text}`,
    "",
  );
  const thread: ThreadMessage[] = [];
  const parents = new Map<string, string | null>();
  absorb(thread, parents, await run(index, thread, parents));
  if (!dry && thread.length === 0)
    report.push("_(the model chose to stay quiet)_", "");
  render(thread, parents);
  if (!firstThread && thread.length) firstThread = { index, thread, parents };
}

if (replyText && firstThread) {
  const { index, thread, parents } = firstThread;
  // Reply to the first top-level AI comment, the way a reader would on the site.
  const target = thread.find((m) => !parents.get(m.id))!;
  const mine: ThreadMessage = {
    id: "you1",
    author: "user",
    replyTo: target.id,
    text: replyText,
  };
  thread.push(mine);
  parents.set(mine.id, target.id);
  absorb(thread, parents, await run(index, thread, parents, mine.id));
  report.push(
    `## Paragraph ${index + 1} after you reply to ${name(target.profileId!)}`,
    "",
  );
  render(thread, parents);
}

if (!dry) report.push("", `Total tokens used: ${usageTotal}`);
const outDir = join(root, ".readmd-data/ai-readers");
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "prototype-report.md"), report.join("\n"));
writeFileSync(join(outDir, "prototype-prompts.txt"), prompts.join("\n"));
console.log(report.join("\n"));
console.log(
  `\nWrote ${join(outDir, "prototype-report.md")} and prototype-prompts.txt${dry ? " (dry run: set GEMINI_API_KEY to call Gemini)" : ""}`,
);

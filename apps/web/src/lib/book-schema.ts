import Ajv from "ajv";
import schema from "../../../../contracts/book.schema.json";

export type ContentNode = {
  type:
    | "text"
    | "em"
    | "strong"
    | "link"
    | "lineBreak"
    | "listItem"
    | "row"
    | "cell";
  text?: string;
  href?: string;
  children?: ContentNode[];
};
export type SourceRef =
  | { format: "pdf"; page: number; rect?: number[] }
  | { format: "epub"; resource: string; anchor?: string }
  | { format: "markdown"; line: number };
export type Block = {
  id: string;
  type: "paragraph" | "heading" | "list" | "quote" | "pre" | "table" | "figure";
  content: ContentNode[];
  source: SourceRef[];
  level?: number;
  ordered?: boolean;
};
export type Chapter = {
  id: string;
  title: string;
  blocks: Block[];
  words: number;
};
export type Issue = {
  code: string;
  message: string;
  severity: "notice" | "partial" | "unsupported";
  pages?: number[];
};
export type Manifest = {
  schemaVersion: 1;
  id: string;
  title: string;
  source: { format: "pdf" | "epub" | "markdown"; sha256: string };
  converter: { version: string; profile: "fast" | "layout" };
  chapters: {
    id: string;
    title: string;
    path: string;
    words: number;
    depth: number;
  }[];
  words: number;
  issues: Issue[];
};
export type Book = { manifest: Manifest; chapters: Chapter[] };
export type Anchor = { chapterId: string; blockId: string; offset: number };
export type ReadingState = {
  position: Anchor | null;
  bookmark: Anchor | null;
  updated: number;
};
const ajv = new Ajv({ strict: false, allErrors: false });
const manifestValidator = ajv.compile({ ...schema, $ref: "#/$defs/manifest" });
const chapterValidator = ajv.compile({
  ...schema,
  $id: undefined,
  $ref: "#/$defs/chapter",
});
export function nodeText(n: ContentNode): string {
  if (n.type === "text") return n.text || "";
  if (n.type === "lineBreak") return "\n";
  return (
    (n.children || []).map(nodeText).join("") +
    (["listItem", "row"].includes(n.type) ? "\n" : n.type === "cell" ? " " : "")
  );
}
export const blockText = (b: Block) => b.content.map(nodeText).join("");
export const countWords = (s: string) =>
  s.trim() ? s.trim().split(/\s+/u).length : 0;
export function validateManifest(input: unknown): Manifest {
  if (!manifestValidator(input))
    throw new Error(
      "This book has an invalid or unsupported format. " +
        ajv.errorsText(manifestValidator.errors),
    );
  return input as Manifest;
}
export function validateBook(input: unknown, contents: unknown[]): Book {
  const manifest = validateManifest(input);
  if (contents.length !== manifest.chapters.length)
    throw new Error("Chapter content is missing");
  const seen = new Set<string>();
  const chapters = contents.map((raw, i) => {
    if (!chapterValidator(raw)) throw new Error("Invalid chapter content");
    const ch = raw as Chapter,
      desc = manifest.chapters[i];
    if (
      desc.id !== ch.id ||
      desc.title !== ch.title ||
      desc.path !== `chapters/${ch.id}.json`
    )
      throw new Error("Chapter order or identity does not match");
    for (const id of [ch.id, ...ch.blocks.map((b) => b.id)]) {
      if (seen.has(id)) throw new Error("Duplicate chapter or block ID");
      seen.add(id);
    }
    const words = ch.blocks.reduce(
      (sum, b) => sum + countWords(blockText(b)),
      0,
    );
    if (words !== ch.words || words !== desc.words)
      throw new Error("Chapter word count does not match");
    return ch;
  });
  if (chapters.reduce((sum, c) => sum + c.words, 0) !== manifest.words)
    throw new Error("Book word count does not match");
  return { manifest, chapters };
}
export function revisedBook(
  book: Book,
  chapters: Chapter[],
  title = book.manifest.title,
): Book {
  const manifest = {
    ...book.manifest,
    title,
    chapters: chapters.map((c, i) => ({
      id: c.id,
      title: c.title,
      path: `chapters/${c.id}.json`,
      words: c.words,
      depth: book.manifest.chapters.find((d) => d.id === c.id)?.depth ?? 0,
    })),
    words: chapters.reduce((n, c) => n + c.words, 0),
  };
  return validateBook(manifest, chapters);
}

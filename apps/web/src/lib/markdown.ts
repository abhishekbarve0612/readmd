import { sha256 } from "@noble/hashes/sha2.js";
import { randomId } from "./ids";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import {
  type Book,
  type Block,
  type ContentNode,
  type Chapter,
  type ReadingState,
  blockText,
  countWords,
  validateBook,
} from "./book-schema";
import type { BookRepository } from "./repository";
type Ast = {
  type: string;
  value?: string;
  url?: string;
  depth?: number;
  ordered?: boolean;
  children?: Ast[];
  position?: { start: { line: number } };
};
function nodes(children: Ast[] = []): ContentNode[] {
  return children.flatMap((n) => {
    if (n.type === "text" || n.type === "inlineCode")
      return [{ type: "text", text: n.value || "" } as ContentNode];
    if (n.type === "break") return [{ type: "lineBreak" } as ContentNode];
    if (n.type === "strong" || n.type === "emphasis")
      return [
        {
          type: n.type === "strong" ? "strong" : "em",
          children: nodes(n.children),
        } as ContentNode,
      ];
    if (n.type === "link")
      return [
        {
          type: "link",
          href: n.url || "#",
          children: nodes(n.children),
        } as ContentNode,
      ];
    if (n.type === "image")
      return [
        {
          type: "text",
          text: "[Figure available in the original document]",
        } as ContentNode,
      ];
    const children = nodes(n.children);
    if (["paragraph", "list", "listItem", "blockquote"].includes(n.type))
      return [
        ...children,
        { type: "lineBreak" } as ContentNode,
        { type: "lineBreak" } as ContentNode,
      ];
    return children;
  });
}
export async function markdownBook(
  text: string,
  filename: string,
  id?: string,
): Promise<Book> {
  const ast = fromMarkdown(
    text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/, ""),
    { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] },
  ) as Ast;
  const blocks: Block[] = (ast.children || [])
    .filter((n) => n.type !== "definition" && n.type !== "html")
    .map((n): Block => {
      const source = [
          { format: "markdown" as const, line: n.position?.start.line || 1 },
        ],
        bid = randomId();
      if (n.type === "code")
        return {
          id: bid,
          type: "pre",
          content: [{ type: "text", text: n.value || "" }],
          source,
        };
      if (n.type === "list")
        return {
          id: bid,
          type: "list",
          ordered: Boolean(n.ordered),
          content: (n.children || []).map((item) => ({
            type: "listItem",
            children: nodes(item.children),
          })),
          source,
        };
      if (n.type === "table")
        return {
          id: bid,
          type: "table",
          content: (n.children || []).map((row) => ({
            type: "row",
            children: (row.children || []).map((cell) => ({
              type: "cell",
              children: nodes(cell.children),
            })),
          })),
          source,
        };
      return {
        id: bid,
        type:
          n.type === "heading"
            ? "heading"
            : n.type === "blockquote"
              ? "quote"
              : "paragraph",
        content: nodes(n.children),
        source,
        ...(n.type === "heading" ? { level: n.depth || 1 } : {}),
      };
    })
    .filter((b) => blockText(b).trim());
  if (!blocks.length) throw new Error("This document has no readable text");
  const chapters: Chapter[] = [];
  let current: Block[] = [];
  let title = "Section 01";
  const headings = blocks.some(
    (b) => b.type === "heading" && (b.level || 1) <= 2,
  );
  const flush = () => {
    if (current.length) {
      chapters.push({
        id: randomId(),
        title,
        blocks: current,
        words: current.reduce((n, b) => n + countWords(blockText(b)), 0),
      });
      current = [];
      title = `Section ${String(chapters.length + 1).padStart(2, "0")}`;
    }
  };
  for (const b of blocks) {
    if (
      (b.type === "heading" && (b.level || 1) <= 2) ||
      (!headings &&
        current.reduce((n, b) => n + countWords(blockText(b)), 0) >= 4000)
    )
      flush();
    if (b.type === "heading" && (b.level || 1) <= 2) title = blockText(b);
    current.push(b);
  }
  flush();
  const hash = Array.from(sha256(new TextEncoder().encode(text)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const manifest: Book["manifest"] = {
    schemaVersion: 1,
    id: id || hash.slice(0, 32),
    title: blocks.find((b) => b.type === "heading")
      ? blockText(blocks.find((b) => b.type === "heading")!)
      : filename.replace(/\.[^.]+$/, ""),
    source: { format: "markdown", sha256: hash },
    converter: { version: "0.1.0-browser-markdown", profile: "fast" },
    chapters: chapters.map((c) => ({
      id: c.id,
      title: c.title,
      path: `chapters/${c.id}.json`,
      words: c.words,
      depth: 0,
    })),
    words: chapters.reduce((n, c) => n + c.words, 0),
    issues: [],
  };
  return validateBook(manifest, chapters);
}
export function legacyBookmark(book: Book, bm?: { i: number; t?: string }) {
  if (!bm) return null;
  const entries = book.chapters.flatMap((c) =>
    c.blocks.map((b) => ({
      anchor: { chapterId: c.id, blockId: b.id, offset: 0 },
      text: blockText(b).replace(/\s+/g, " ").trim().slice(0, 60),
    })),
  );
  if (!bm.t) return entries[bm.i]?.anchor || null;
  const text = bm.t.replace(/\s+/g, " ").trim();
  if (entries[bm.i]?.text === text) return entries[bm.i].anchor;
  const matches = entries.filter((e) => e.text === text);
  return matches.length === 1 ? matches[0].anchor : null;
}
export async function importLegacy(storage: Storage, repo: BookRepository) {
  const index = JSON.parse(storage.getItem("readmd:index") || "[]") as {
    id: string;
    title: string;
    bm?: { i: number; t?: string };
    pos?: number;
    del?: boolean;
  }[];
  let imported = 0,
    unmapped = 0;
  for (const doc of index) {
    if (doc.del) continue;
    const id = "legacy-" + doc.id.replace(/[^a-zA-Z0-9_-]/g, "");
    if (await repo.getBook(id)) continue;
    const raw = storage.getItem("readmd:doc:" + doc.id);
    if (raw === null) continue;
    const book = await markdownBook(JSON.parse(raw), doc.title, id);
    book.manifest.title = doc.title;
    await repo.putBook(book);
    const blocks = book.chapters.flatMap((c) =>
      c.blocks.map((b) => ({ chapterId: c.id, blockId: b.id, offset: 0 })),
    );
    const bookmark = legacyBookmark(book, doc.bm);
    if (doc.bm && !bookmark) unmapped++;
    await repo.saveState(id, {
      position: blocks[0] || null,
      bookmark,
      updated: Date.now(),
    });
    imported++;
  }
  return { imported, unmapped };
}

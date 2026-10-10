import type { Book, ContentNode, Chapter } from "./book-schema";
import { blockText, validateBook } from "./book-schema";
export function safeFilename(title: string, fallback = "Book") {
  let value =
    title
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, "-")
      .replace(/^[ .]+|[ .]+$/g, "")
      .slice(0, 100) || fallback;
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(value)) value = "_" + value;
  return value;
}
function inline(n: ContentNode, links: Record<string, string> = {}): string {
  if (n.type === "text")
    return (n.text || "").replace(/([\\`*\[\]<>])/g, "\\$1");
  if (n.type === "lineBreak") return "  \n";
  const text = (n.children || []).map((c) => inline(c, links)).join("");
  if (n.type === "strong") return "**" + text + "**";
  if (n.type === "em") return "*" + text + "*";
  if (n.type === "link")
    return (
      "[" +
      text +
      "](" +
      (links[n.href || ""] || safeHref(n.href || "")).replace(/\)/g, "%29") +
      ")"
    );
  return text;
}
export function safeHref(href: string) {
  return /^(https?:|mailto:|#)/i.test(href) ? href : "#";
}
export function chapterMarkdown(
  ch: Chapter,
  links: Record<string, string> = {},
) {
  return (
    ch.blocks
      .map((b) => {
        const text = b.content.map((n) => inline(n, links)).join("");
        if (b.type === "heading") return "#".repeat(b.level || 2) + " " + text;
        if (b.type === "quote")
          return text
            .split("\n")
            .map((t) => "> " + t)
            .join("\n");
        if (b.type === "pre") {
          const raw = blockText(b),
            max = Math.max(
              2,
              ...[...raw.matchAll(/`+/g)].map((m) => m[0].length),
            );
          const fence = "`".repeat(max + 1);
          return fence + "\n" + raw + "\n" + fence;
        }
        if (b.type === "list")
          return b.content
            .map((n, i) => (b.ordered ? `${i + 1}. ` : "- ") + inline(n, links))
            .join("\n");
        if (b.type === "table") {
          const rows = b.content.map((row) =>
            (row.children || []).map((cell) =>
              inline(cell, links).replace(/\|/g, "\\|").replace(/\n/g, " "),
            ),
          );
          if (rows.length)
            rows.splice(
              1,
              0,
              rows[0].map(() => "---"),
            );
          return rows.map((r) => "| " + r.join(" | ") + " |").join("\n");
        }
        return text;
      })
      .map((text, i) => `<a id="block-${ch.blocks[i].id}"></a>\n\n${text}`)
      .join("\n\n") + "\n"
  );
}
export function buildExportEntries(book: Book) {
  const folder =
      safeFilename(book.manifest.title) + "-" + book.manifest.id.slice(0, 8),
    width = Math.max(2, String(book.chapters.length).length);
  const names = book.chapters.map(
    (c, i) =>
      `${String(i + 1).padStart(width, "0")} - ${safeFilename(c.title, "Section")}.md`,
  );
  const links = Object.fromEntries(
    book.chapters.flatMap((c, i) =>
      c.blocks.map((b) => [
        "#" + b.id,
        encodeURIComponent(names[i]) + "#block-" + b.id,
      ]),
    ),
  );
  return [
    {
      path: `markdown/${folder}/00 - Contents.md`,
      content:
        "# " +
        book.manifest.title +
        "\n\n" +
        book.chapters
          .map((c, i) => `- [${c.title}](${encodeURIComponent(names[i])})`)
          .join("\n") +
        "\n",
    },
    ...book.chapters.map((c, i) => ({
      path: `markdown/${folder}/${names[i]}`,
      content: chapterMarkdown(c, links),
    })),
  ];
}
export async function exportBook(book: Book) {
  validateBook(book.manifest, book.chapters);
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  zip.file("manifest.json", JSON.stringify(book.manifest));
  for (const c of book.chapters)
    zip.file(`chapters/${c.id}.json`, JSON.stringify(c));
  for (const e of buildExportEntries(book)) zip.file(e.path, e.content);
  return zip.generateAsync({ type: "blob", compression: "DEFLATE" });
}
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

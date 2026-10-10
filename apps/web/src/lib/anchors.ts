import type { Anchor, Chapter, Manifest } from "./book-schema";
import { blockText, countWords } from "./book-schema";
export function captureAnchor(root: HTMLElement, chapter: Chapter): Anchor {
  const elements = Array.from(
    root.querySelectorAll<HTMLElement>("[data-block-id]"),
  );
  const element =
    elements.find((el) => el.getBoundingClientRect().bottom > 100) ||
    elements.at(-1);
  const block =
    chapter.blocks.find((b) => b.id === element?.dataset.blockId) ||
    chapter.blocks[0];
  let offset = 0;
  if (element) {
    const rect = element.getBoundingClientRect();
    const caret = document.caretRangeFromPoint?.(
      Math.max(rect.left + 4, 0),
      Math.max(101, rect.top + 2),
    );
    if (caret && element.contains(caret.startContainer)) {
      const range = document.createRange();
      range.selectNodeContents(element);
      range.setEnd(caret.startContainer, caret.startOffset);
      offset = range.toString().length;
    }
  }
  return {
    chapterId: chapter.id,
    blockId: block.id,
    offset: Math.min(offset, blockText(block).length),
  };
}
export function restoreAnchor(root: HTMLElement, anchor: Anchor) {
  const el = Array.from(
    root.querySelectorAll<HTMLElement>("[data-block-id]"),
  ).find((el) => el.dataset.blockId === anchor.blockId);
  if (!el) {
    window.scrollTo(0, 0);
    return;
  }
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let offset = Math.max(0, anchor.offset),
    node: Node | null;
  while ((node = walker.nextNode())) {
    const length = node.textContent?.length || 0;
    if (offset <= length) {
      const range = document.createRange();
      range.setStart(node, offset);
      range.collapse(true);
      const r = range.getBoundingClientRect();
      window.scrollTo(
        0,
        window.scrollY +
          (r.height ? r.top : el.getBoundingClientRect().top) -
          100,
      );
      return;
    }
    offset -= length;
  }
  window.scrollTo(0, window.scrollY + el.getBoundingClientRect().top - 100);
}
export function readingProgress(
  manifest: Manifest,
  chapter: Chapter,
  anchor: Anchor,
) {
  const index = chapter.blocks.findIndex((b) => b.id === anchor.blockId);
  const preceding = chapter.blocks
    .slice(0, Math.max(0, index))
    .reduce((n, b) => n + countWords(blockText(b)), 0);
  const active = chapter.blocks[Math.max(0, index)];
  const within =
    preceding + countWords(blockText(active).slice(0, anchor.offset));
  const before = manifest.chapters
    .slice(
      0,
      manifest.chapters.findIndex((c) => c.id === chapter.id),
    )
    .reduce((n, c) => n + c.words, 0);
  return {
    chapter: Math.min(1, within / Math.max(1, chapter.words)),
    book: Math.min(1, (before + within) / Math.max(1, manifest.words)),
  };
}

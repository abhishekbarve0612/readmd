import { randomId } from "./ids";
import {
  type Chapter,
  type ReadingState,
  blockText,
  countWords,
} from "./book-schema";
const recount = (c: Chapter): Chapter => ({
  ...c,
  words: c.blocks.reduce((n, b) => n + countWords(blockText(b)), 0),
});
export function renameChapter(
  chapters: Chapter[],
  id: string,
  title: string,
): Chapter[] {
  if (!title.trim()) throw new Error("Enter a chapter name");
  return chapters.map((c) => (c.id === id ? { ...c, title: title.trim() } : c));
}
export function splitChapter(
  chapters: Chapter[],
  id: string,
  beforeBlockId: string,
  state: ReadingState,
) {
  const index = chapters.findIndex((c) => c.id === id);
  if (index < 0) throw new Error("Chapter not found");
  const ch = chapters[index],
    at = ch.blocks.findIndex((b) => b.id === beforeBlockId);
  if (at <= 0)
    throw new Error("Choose a paragraph after the start of the chapter");
  const newId = randomId(),
    moved = new Set(ch.blocks.slice(at).map((b) => b.id));
  const result = [
    ...chapters.slice(0, index),
    recount({ ...ch, blocks: ch.blocks.slice(0, at) }),
    recount({
      ...ch,
      id: newId,
      title: "New section",
      blocks: ch.blocks.slice(at),
    }),
    ...chapters.slice(index + 1),
  ];
  const move = (a: ReadingState["position"]) =>
    a && moved.has(a.blockId) ? { ...a, chapterId: newId } : a;
  return {
    chapters: result,
    state: {
      ...state,
      position: move(state.position),
      bookmark: move(state.bookmark),
      updated: Date.now(),
    },
  };
}
export function mergeChapters(
  chapters: Chapter[],
  id: string,
  state: ReadingState,
) {
  const at = chapters.findIndex((c) => c.id === id);
  if (at < 0 || at === chapters.length - 1)
    throw new Error("There is no next chapter to merge");
  const next = chapters[at + 1];
  const result = [
    ...chapters.slice(0, at),
    recount({
      ...chapters[at],
      blocks: [...chapters[at].blocks, ...next.blocks],
    }),
    ...chapters.slice(at + 2),
  ];
  const move = (a: ReadingState["position"]) =>
    a?.chapterId === next.id ? { ...a, chapterId: id } : a;
  return {
    chapters: result,
    state: {
      ...state,
      position: move(state.position),
      bookmark: move(state.bookmark),
      updated: Date.now(),
    },
  };
}

import { it, expect } from "vitest";
import { markdownBook, importLegacy } from "./markdown";
import { blockText } from "./book-schema";
import { openRepository } from "./repository";
import "fake-indexeddb/auto";
it("converts old markdown locally with headings and emphasis", async () => {
  const book = await markdownBook(
    "# Letters\n\nMira has **27 letters**.\n\n## Next\n\n- One\n- Two",
    "notes.md",
  );
  expect(book.chapters.map((c) => c.title)).toEqual(["Letters", "Next"]);
  expect(blockText(book.chapters[0].blocks[1])).toBe("Mira has 27 letters.");
  expect(
    book.chapters[0].blocks[1].content.some((n) => n.type === "strong"),
  ).toBe(true);
});
it("copies old local docs idempotently without deleting their data", async () => {
  const values = new Map([
    [
      "readmd:index",
      JSON.stringify([
        { id: "old", title: "Old notes", bm: { i: 1 }, pos: 0.5 },
      ]),
    ],
    ["readmd:doc:old", JSON.stringify("# Old notes\n\nA paragraph.")],
  ]);
  const storage = { getItem: (k: string) => values.get(k) ?? null } as Storage;
  const repo = await openRepository("legacy-" + crypto.randomUUID());
  await importLegacy(storage, repo);
  await importLegacy(storage, repo);
  expect((await repo.list()).length).toBe(1);
  expect(values.has("readmd:doc:old")).toBe(true);
  const m = (await repo.list())[0];
  expect((await repo.getState(m.id)).bookmark?.blockId).toBeTruthy();
});
it("keeps boundaries between quote paragraphs during migration", async () => {
  const book = await markdownBook(
    "> First paragraph.\n>\n> Second paragraph.",
    "quote.md",
  );
  expect(blockText(book.chapters[0].blocks[0])).not.toContain(
    "paragraph.Second",
  );
  expect(blockText(book.chapters[0].blocks[0])).toContain("Second paragraph.");
});

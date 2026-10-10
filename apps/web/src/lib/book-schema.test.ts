import { describe, it, expect } from "vitest";
import { validateBook, type Book } from "./book-schema";
import { splitChapter, mergeChapters, renameChapter } from "./section-editing";
import { buildExportEntries } from "./export";

import { example } from "./test-fixtures";
describe("portable contract", () => {
  it("validates ordered content and counts", () =>
    expect(
      validateBook(example().manifest, example().chapters).manifest.title,
    ).toBe("Letters"));
  it.each(["version", "count", "duplicate", "path", "node"])(
    "rejects %s",
    (kind) => {
      const b = example();
      if (kind === "version")
        (b.manifest as { schemaVersion: number }).schemaVersion = 2;
      if (kind === "count") b.manifest.words = 99;
      if (kind === "duplicate")
        b.chapters[0].blocks.push(b.chapters[0].blocks[0]);
      if (kind === "path") b.manifest.chapters[0].path = "../outside";
      if (kind === "node")
        (b.chapters[0].blocks[0].content[0] as { type: string }).type =
          "script";
      expect(() => validateBook(b.manifest, b.chapters)).toThrow();
    },
  );
});
describe("section correction", () => {
  it("relocates anchors during split and preserves them during merge", () => {
    const book = example();
    const state = {
      position: { chapterId: "ch1", blockId: "p2", offset: 3 },
      bookmark: { chapterId: "ch1", blockId: "p1", offset: 0 },
      updated: 1,
    };
    const split = splitChapter(book.chapters, "ch1", "p2", state);
    expect(split.chapters.map((c) => c.blocks.map((b) => b.id))).toEqual([
      ["p1"],
      ["p2"],
    ]);
    expect(split.state.position?.chapterId).toBe(split.chapters[1].id);
    expect(split.state.bookmark?.chapterId).toBe("ch1");
    const merged = mergeChapters(split.chapters, "ch1", split.state);
    expect(merged.chapters[0].blocks.map((b) => b.id)).toEqual(["p1", "p2"]);
    expect(merged.state.position?.chapterId).toBe("ch1");
  });
  it("renames without changing block IDs and disallows empty splits", () => {
    expect(
      renameChapter(example().chapters, "ch1", "New")[0].blocks[0].id,
    ).toBe("p1");
    expect(() =>
      splitChapter(example().chapters, "ch1", "p1", {
        position: null,
        bookmark: null,
        updated: 0,
      }),
    ).toThrow();
  });
});
describe("export", () => {
  it("uses safe ordered names and preserves emphasis", () => {
    const b = example();
    b.manifest.title = "../Letters";
    b.chapters[0].title = "A/B";
    const entries = buildExportEntries(b);
    expect(entries.every((e) => !e.path.split("/").includes(".."))).toBe(true);
    expect(
      entries.find((e) => e.path.endsWith("01 - A-B.md"))?.content,
    ).toContain("**Two letters**");
    expect(
      entries.find((e) => e.path.endsWith("00 - Contents.md"))?.content,
    ).toContain("01%20-%20A-B.md");
  });
});

import fixtureManifest from "../../../../contracts/examples/minimal/manifest.json";
import fixtureChapter from "../../../../contracts/examples/minimal/chapters/introduction.json";
it("reads the Python-emitted portable example", () =>
  expect(
    validateBook(fixtureManifest, [fixtureChapter]).manifest.source.format,
  ).toBe("markdown"));

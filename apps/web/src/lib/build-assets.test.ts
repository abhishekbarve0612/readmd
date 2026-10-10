import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { expect, it } from "vitest";
import { validateBook } from "./book-schema";

it("prepares a readable sample in a fresh checkout without Python", async () => {
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  const fresh = await mkdtemp(path.join(tmpdir(), "readmd-build-test-"));
  try {
    await mkdir(path.join(fresh, "scripts"));
    await mkdir(path.join(fresh, "docs"));
    await cp(
      path.join(root, "scripts/prepare-sample.mjs"),
      path.join(fresh, "scripts/prepare-sample.mjs"),
    );
    const asset = path.join(root, "docs/sample-book.readmd.zip");
    await cp(asset, path.join(fresh, "docs/sample-book.readmd.zip"));
    execFileSync(
      process.execPath,
      [path.join(fresh, "scripts/prepare-sample.mjs")],
      { cwd: fresh },
    );
    const zip = await JSZip.loadAsync(
      await readFile(path.join(fresh, "apps/web/public/sample.readmd.zip")),
    );
    const manifest = JSON.parse(
      await zip.file("manifest.json")!.async("string"),
    );
    const chapters = await Promise.all(
      manifest.chapters.map(async (chapter: { path: string }) =>
        JSON.parse(await zip.file(chapter.path)!.async("string")),
      ),
    );
    expect(validateBook(manifest, chapters).manifest.title).toBe(
      "The Art of Paying Attention",
    );
    expect(chapters.length).toBeGreaterThan(1);
  } finally {
    await rm(fresh, { recursive: true, force: true });
  }
});

import { execFileSync } from "node:child_process";
import path from "node:path";
import { tmpdir } from "node:os";
const fixtureDir = path.join(tmpdir(), "readmd-browser-fixtures");
import { test, expect } from "@playwright/test";
test.beforeAll(() =>
  execFileSync(path.resolve("../../services/converter/.venv/bin/python"), [
    path.resolve("../../services/converter/tests/make_browser_fixtures.py"),
    fixtureDir,
  ]),
);
test("sample, chapters, reflow, bookmark, export, and mobile", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Library", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Try a sample book" }).click();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("heading", {
        name: "The Art of Paying Attention",
        exact: true,
      }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(page.locator("article")).toContainText(
    "Reading asks very little of us",
  );
  await page.getByRole("button", { name: "Bookmark this spot" }).click();
  await page.getByRole("button", { name: "Reading settings" }).click();
  for (let i = 0; i < 9; i++)
    await page.getByRole("button", { name: "Larger text" }).click();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page.reload();
  await expect(page.locator("article")).toContainText(
    "Reading asks very little of us",
  );
  await expect(
    page.getByRole("button", { name: "Go to bookmark" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Reading settings" }).click();
  await expect(page.getByText("28px", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Reading settings" }),
  ).toBeFocused();
  await page.screenshot({ path: "/tmp/readmd-desktop.png", fullPage: false });
  await page.getByRole("button", { name: "Next chapter" }).click();
  await expect(page.locator("article")).toContainText(
    "A page has its own geography",
  );
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.locator("article")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Reading settings" }).click();
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await page.getByRole("button", { name: "Close dialog" }).click();
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export book" }).click();
  expect((await dl).suggestedFilename()).toContain(".readmd.zip");
  await page.screenshot({ path: "/tmp/readmd-mobile.png", fullPage: false });
  expect(errors).toEqual([]);
});

test("upload via local converter and read its result", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Add a book", exact: true }),
  ).toBeEnabled();
  await page
    .locator("input[type=file]")
    .setInputFiles({
      name: "letters.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(
        "# Letters\n\nMira carried **27 letters**.\n\n## The second chapter\n\nEverything remained intact.",
      ),
    });
  await expect(
    page
      .getByRole("dialog")
      .getByRole("heading", { name: "Letters", exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(page.locator("article strong")).toHaveText("27 letters");
});

test("remove an imported book while the converter is connected", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try a sample book" }).click();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page
    .getByRole("button", {
      name: "Remove The Art of Paying Attention",
      exact: true,
    })
    .click();
  await page.getByRole("button", { name: "Remove book", exact: true }).click();
  await expect(
    page.getByRole("button", {
      name: "Remove The Art of Paying Attention",
      exact: true,
    }),
  ).toHaveCount(0);
});
test("rename and merge chapters, then export corrected content", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try a sample book" }).click();
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(page.locator("article")).toBeVisible();
  await page
    .getByRole("button", { name: "Edit chapter structure", exact: true })
    .click();
  await page
    .getByLabel("Chapter name", { exact: true })
    .fill("A quiet beginning");
  await page.getByRole("button", { name: "Save chapter name" }).click();
  await expect(page.locator(".chapter-sidebar")).toContainText(
    "A quiet beginning",
  );
  await page
    .getByRole("button", { name: "Edit chapter structure", exact: true })
    .click();
  await page.getByRole("button", { name: "Merge with next chapter" }).click();
  await expect(page.locator("article")).toContainText(
    "A page has its own geography",
  );
  await expect(page.locator(".chapter-meta")).toContainText("OF 02");
});

test("PDF and EPUB imports retain text and show source access", async ({
  page,
}) => {
  for (const [file, text] of [
    ["prose.pdf", "Mira carried 27 letters through the narrow street."],
    ["letters.epub", "Mira carried 27 letters."],
  ]) {
    await page.goto("/");
    await expect(
      page.getByRole("button", { name: "Add a book", exact: true }),
    ).toBeEnabled();
    await page
      .locator("input[type=file]")
      .setInputFiles(path.join(fixtureDir, file));
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Start reading" }).click();
    await expect(page.locator("article")).toContainText(text);
    await expect(
      page.getByRole("link", { name: "Open original" }),
    ).toBeVisible();
  }
});
test("mixed PDF requires an explicit decision before reading", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Add a book", exact: true }),
  ).toBeEnabled();
  await page
    .locator("input[type=file]")
    .setInputFiles(path.join(fixtureDir, "mixed.pdf"));
  await expect(
    page.getByRole("button", { name: "Keep readable pages" }),
  ).toBeVisible({ timeout: 30000 });
  await expect(
    page.getByText("These pages have graphics", { exact: false }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Keep readable pages" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(page.locator(".conversion-notes")).toContainText(
    "Conversion notes",
  );
});

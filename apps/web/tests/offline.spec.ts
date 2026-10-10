import { test, expect } from "@playwright/test";
test("production shell supports offline reload, chapters, and bundle import", async ({
  page,
  context,
}) => {
  test.skip(
    process.env.READMD_PRODUCTION_TEST !== "1",
    "Offline caching is enabled in production builds.",
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Try a sample book" }).click();
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(page.locator("article")).toContainText(
    "Reading asks very little of us",
  );
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() =>
      page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
    )
    .toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("article")).toContainText(
    "Reading asks very little of us",
  );
  await page.getByRole("button", { name: "Next chapter" }).click();
  await expect(page.locator("article")).toContainText(
    "A page has its own geography",
  );
  await page.getByRole("button", { name: "Bookmark this spot" }).click();
  await page.reload();
  await expect(page.locator("article")).toContainText(
    "A page has its own geography",
  );
  await page.locator(".reader-header .back-link").click();
  await expect(
    page.getByRole("heading", { name: "Library", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add a book", exact: true }),
  ).toBeEnabled();
  await page
    .locator("input[type=file]")
    .setInputFiles("public/sample.readmd.zip");
  await expect(page.getByRole("dialog")).toContainText(
    "The Art of Paying Attention",
  );
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(page.locator("article")).toContainText(
    "A page has its own geography",
  );
});

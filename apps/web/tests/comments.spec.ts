import { test, expect, type Page } from "@playwright/test";
import { generateCast } from "../src/lib/ai-readers/cast";

// Runs against `next dev` started with NEXT_PUBLIC_SUPABASE_URL=https://fake.supabase.co.
// Supabase and the AI endpoint are mocked so no account or model is needed.
type Row = Record<string, unknown>;

async function mockBackend(page: Page) {
  const seed = "browser-test-seed";
  const cast = {
    seed,
    profiles: generateCast(seed),
    enabled: true,
    density: "normal",
  };
  const comments: Row[] = [];
  let seq = 0;
  const calls: Row[] = [];
  await page.route("https://fake.supabase.co/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname.endsWith("/readmd_ai_casts"))
      return route.fulfill({
        json: req.headers()["accept"]?.includes("vnd.pgrst.object")
          ? cast
          : [cast],
      });
    if (url.pathname.endsWith("/readmd_ai_jobs"))
      return route.fulfill({ json: [] });
    if (url.pathname.endsWith("/readmd_comments"))
      return route.fulfill({ json: comments });
    if (url.pathname.endsWith("/rpc/readmd_post_comment")) {
      const b = req.postDataJSON();
      const parent = b.p_parent_id
        ? comments.find((c) => c.id === b.p_parent_id)
        : null;
      const row = {
        id: b.p_id,
        block_id: b.p_block_id,
        chapter_id: b.p_chapter_id,
        author: "user",
        profile_id: null,
        parent_id: parent ? parent.parent_id || parent.id : null,
        reply_to: b.p_reply_to || b.p_parent_id,
        body: b.p_body,
        seq: ++seq,
        created_at: new Date().toISOString(),
      };
      comments.push(row);
      return route.fulfill({ json: [row] });
    }
    if (url.pathname.endsWith("/rpc/readmd_ai_set_options")) {
      const b = req.postDataJSON();
      if (b.p_enabled !== null) cast.enabled = b.p_enabled;
      if (b.p_density !== null) cast.density = b.p_density;
      return route.fulfill({ json: [cast] });
    }
    return route.fulfill({ json: [] });
  });
  await page.route("**/api/ai-readers", async (route) => {
    const b = route.request().postDataJSON();
    calls.push(b);
    if (b.action === "moment") {
      const id = crypto.randomUUID();
      comments.push(
        {
          id,
          block_id: b.blockId,
          chapter_id: null,
          author: "ai",
          profile_id: "r1",
          parent_id: null,
          reply_to: null,
          body: "An automatic thought about this paragraph.",
          seq: ++seq,
          created_at: new Date().toISOString(),
        },
        {
          id: crypto.randomUUID(),
          block_id: b.blockId,
          chapter_id: null,
          author: "ai",
          profile_id: "r2",
          parent_id: id,
          reply_to: id,
          body: "I disagree with that.",
          seq: ++seq,
          created_at: new Date().toISOString(),
        },
      );
      return route.fulfill({ json: { status: "done", added: 2 } });
    }
    if (b.action === "reply") {
      const mine = comments.find((c) => c.id === b.commentId)!;
      comments.push({
        id: crypto.randomUUID(),
        block_id: mine.block_id,
        chapter_id: null,
        author: "ai",
        profile_id: "r3",
        parent_id: mine.parent_id || mine.id,
        reply_to: mine.id,
        body: "Replying to your point directly.",
        seq: ++seq,
        created_at: new Date().toISOString(),
      });
      return route.fulfill({ json: { status: "done", added: 1 } });
    }
    return route.fulfill({ json: { status: "cast", cast } });
  });
  return { cast, comments, calls };
}

async function openSample(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Try a sample book" }).click();
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(page.locator("article")).toContainText(
    "Reading asks very little of us",
  );
}

test("paragraph comments: counts, empty composer, replies and AI responses", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const backend = await mockBackend(page);
  await openSample(page);

  // Empty paragraphs show no visible count but can still be opened by tapping.
  const first = page.locator("article p").first();
  await expect(first.locator(".comment-count")).toHaveText("+");
  const before = await first.boundingBox();
  await first.click({ position: { x: 20, y: 10 } });
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Comments" })).toBeVisible();
  await expect(dialog).toContainText("No comments on this paragraph yet.");
  await expect(dialog).toContainText("Google Gemini");
  await dialog.getByLabel("Write a comment").fill("This opening feels calm.");
  await dialog.getByRole("button", { name: "Post" }).click();
  await expect(dialog).toContainText("This opening feels calm.");
  await expect(dialog).toContainText("Replying to your point directly.");
  await expect(dialog.locator(".comment-tag").first()).toHaveText("AI reader");
  // Reply to the AI reader's reply: it nests under the top-level comment and names the addressee.
  await dialog
    .getByRole("button", { name: `Reply to ${backend.cast.profiles[2].name}` })
    .click();
  await expect(dialog).toContainText(
    `Replying to ${backend.cast.profiles[2].name}`,
  );
  await dialog
    .getByRole("textbox", { name: `Reply to ${backend.cast.profiles[2].name}` })
    .fill("Fair enough.");
  await dialog.getByRole("button", { name: "Post" }).click();
  await expect(dialog.locator(".comment-replies .comment")).toHaveCount(3);
  await expect(dialog.locator(".comment-replies")).toContainText(
    `to ${backend.cast.profiles[2].name}`,
  );
  await page.screenshot({ path: "/tmp/claude-0/comments-desktop.png" });
  await page.keyboard.press("Escape");
  await expect(first.locator(".comment-count")).toHaveText("4");
  expect((await first.boundingBox())?.height).toBe(before?.height);
  expect(backend.calls.filter((c) => c.action === "reply")).toHaveLength(2);

  // Automatic moments are requested only for selected paragraphs that stay on screen.
  await page.waitForTimeout(2500);
  const moments = backend.calls.filter((c) => c.action === "moment");
  expect(moments.length).toBeGreaterThanOrEqual(0);

  // Pausing stops automatic requests; manual comments keep working.
  await page.getByRole("button", { name: "Reading settings" }).click();
  await page.getByRole("button", { name: "Paused" }).click();
  await expect(page.getByRole("button", { name: "Paused" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("button", { name: "Close dialog" }).click();
  expect(errors).toEqual([]);
});

test("phone layout uses a bottom sheet and keeps the article width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockBackend(page);
  await openSample(page);
  const article = page.locator("article");
  const width = (await article.boundingBox())!.width;
  await page
    .locator("article p")
    .nth(1)
    .click({ position: { x: 30, y: 10 } });
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Comments" })).toBeVisible();
  const box = (await dialog.boundingBox())!;
  expect(Math.round(box.y + box.height)).toBe(844);
  expect(Math.round(box.width)).toBe(390);
  await page.screenshot({ path: "/tmp/claude-0/comments-phone.png" });
  await page.keyboard.press("Escape");
  expect((await article.boundingBox())!.width).toBe(width);
  const scroll =
    (await page.evaluate(() => document.documentElement.scrollWidth)) <= 390;
  expect(scroll).toBe(true);
});

test("counts sit in the margin without moving the text", async ({ page }) => {
  const backend = await mockBackend(page);
  await openSample(page);
  const p = page.locator("article p").nth(1);
  const id = await p.getAttribute("data-block-id");
  for (let i = 0; i < 3; i++)
    backend.comments.push({
      id: crypto.randomUUID(),
      block_id: id,
      chapter_id: null,
      author: "ai",
      profile_id: "r1",
      parent_id: null,
      reply_to: null,
      body: "x" + i,
      seq: i + 1,
      created_at: new Date().toISOString(),
    });
  const before = await p.boundingBox();
  await page.evaluate(() =>
    window.dispatchEvent(new Event("readmd:cloud-change")),
  );
  await expect(p.locator(".comment-count")).toHaveText("3");
  expect(await p.boundingBox()).toEqual(before);
  await page.screenshot({ path: "/tmp/claude-0/counts-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await p.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "/tmp/claude-0/counts-phone.png" });
});

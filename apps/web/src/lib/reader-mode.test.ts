import "fake-indexeddb/auto";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { openRepository } from "./repository";
import { applyRemoteBook } from "./sync-store";
import { example } from "./test-fixtures";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("hosted mode refuses converter requests without contacting Python", async () => {
  vi.stubEnv("NEXT_PUBLIC_READMD_MODE", "reader");
  const fetch = vi.fn(async () => new Response("[]"));
  vi.stubGlobal("fetch", fetch);
  const { GET, POST, DELETE } = await import("../app/api/[...path]/route");
  for (const [method, handler] of [
    ["GET", GET],
    ["POST", POST],
    ["DELETE", DELETE],
  ] as const) {
    const response = await handler(
      new Request("http://localhost/api/books", { method }) as NextRequest,
      { params: Promise.resolve({ path: ["books"] }) },
    );
    expect(response.status).toBe(404);
  }
  expect(fetch).not.toHaveBeenCalled();
});

it("hosted books accept cloud downloads and progress but reject content mutations", async () => {
  vi.stubEnv("NEXT_PUBLIC_READMD_MODE", "reader");
  const repo = await openRepository("reader-mode-" + crypto.randomUUID(), {
    sync: true,
  });
  try {
    const book = example();
    await applyRemoteBook(repo.db, book, 1);
    const state = {
      position: { chapterId: "ch1", blockId: "p1", offset: 0 },
      bookmark: null,
      updated: 1,
    };
    await repo.saveState("book1", state);
    expect((await repo.getState("book1")).position).toEqual(state.position);
    await expect(repo.putBook(book)).rejects.toThrow(/local app/i);
    await expect(repo.saveRevision(book, state)).rejects.toThrow(/local app/i);
    await expect(repo.remove("book1")).rejects.toThrow(/local app/i);
    expect(await repo.getBook("book1")).toEqual(book);
  } finally {
    repo.db.close();
  }
});

it("hosted sign-in cannot adopt local book content", async () => {
  vi.stubEnv("NEXT_PUBLIC_READMD_MODE", "reader");
  const { copyLocalBooks } = await import("./cloud");
  await expect(copyLocalBooks()).rejects.toThrow(/local app/i);
});

it("hosted library omits import and conversion controls", async () => {
  vi.stubEnv("NEXT_PUBLIC_READMD_MODE", "reader");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://shared-test.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubGlobal("React", React);
  const { Library } = await import("../components/library");
  const html = renderToStaticMarkup(React.createElement(Library));
  expect(html).not.toContain("Add a book");
  expect(html).not.toContain("Conversion method");
  expect(html).not.toContain("Copy old readmd library");
  expect(html).not.toContain("Original reader");
  expect(html).not.toContain('type="file"');
  expect(html).not.toContain("Sign in");
  expect(html).not.toContain('type="password"');
  expect(html).toContain("Refresh library");
});

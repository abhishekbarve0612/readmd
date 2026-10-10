import { it, expect, vi } from "vitest";
import type { NextRequest } from "next/server";
import { GET, POST } from "../app/api/[...path]/route";
const context = (path: string[]) => ({ params: Promise.resolve({ path }) });
it("proxy forwards only local reader paths and preserves download metadata", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        new Response("book-data", {
          headers: {
            "content-type": "application/zip",
            "content-disposition": "attachment; filename=book.zip",
          },
        }),
      ),
  );
  try {
    const response = await GET(
      new Request("http://localhost:3000/api/books/id/bundle") as NextRequest,
      context(["books", "id", "bundle"]),
    );
    expect(await response.text()).toBe("book-data");
    expect(response.headers.get("content-disposition")).toContain("book.zip");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(
      (
        await GET(
          new Request("http://localhost:3000/api/private") as NextRequest,
          context(["private"]),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await POST(
          new Request("http://localhost:3000/api/conversions", {
            method: "POST",
            headers: {
              origin: "https://other.example",
              host: "localhost:3000",
            },
          }) as NextRequest,
          context(["conversions"]),
        )
      ).status,
    ).toBe(403);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("proxy reports service failure and refuses remote converter configuration", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unavailable")));
  try {
    expect(
      (
        await GET(
          new Request("http://localhost:3000/api/books") as NextRequest,
          context(["books"]),
        )
      ).status,
    ).toBe(503);
    vi.stubEnv("CONVERTER_URL", "http://remote.example");
    expect(
      (
        await GET(
          new Request("http://localhost:3000/api/books") as NextRequest,
          context(["books"]),
        )
      ).status,
    ).toBe(500);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

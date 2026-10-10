import type { NextRequest } from "next/server";
import { readerOnly } from "../../../lib/app-mode";
export const dynamic = "force-dynamic";
async function proxy(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  if (readerOnly())
    return Response.json(
      { detail: "Book conversion is available in the local app." },
      { status: 404 },
    );
  const { path } = await context.params;
  if (
    !["health", "books", "conversions"].includes(path[0]) ||
    path.some((p) => !/^[-a-zA-Z0-9_]+$/.test(p))
  )
    return Response.json({ detail: "Not found" }, { status: 404 });
  if (!["GET", "HEAD"].includes(req.method)) {
    const origin = req.headers.get("origin");
    if (origin && new URL(origin).host !== req.headers.get("host"))
      return Response.json(
        { detail: "This request must come from the reader app" },
        { status: 403 },
      );
  }
  const base = process.env.CONVERTER_URL || "http://127.0.0.1:8000";
  let target: URL;
  try {
    target = new URL(base);
    if (
      target.protocol !== "http:" ||
      !["127.0.0.1", "localhost", "[::1]"].includes(target.hostname)
    )
      throw new Error();
  } catch {
    return Response.json(
      {
        detail:
          "Configure CONVERTER_URL with the local loopback service address.",
      },
      { status: 500 },
    );
  }
  try {
    const headers = new Headers();
    const type = req.headers.get("content-type");
    if (type) headers.set("content-type", type);
    const options: RequestInit & { duplex?: string } = {
      method: req.method,
      headers,
      cache: "no-store",
      signal: req.signal,
    };
    if (!["GET", "HEAD"].includes(req.method)) {
      options.body = req.body;
      options.duplex = "half";
    }
    const response = await fetch(base + "/api/" + path.join("/"), options);
    const out = new Headers();
    for (const key of ["content-type", "content-disposition"]) {
      const value = response.headers.get(key);
      if (value) out.set(key, value);
    }
    out.set("cache-control", "no-store");
    return new Response(response.body, {
      status: response.status,
      headers: out,
    });
  } catch {
    return Response.json(
      {
        detail:
          "The local converter is unavailable. Start it on your computer, or open a downloaded book.",
      },
      { status: 503 },
    );
  }
}
export const GET = proxy;
export const POST = proxy;
export const DELETE = proxy;

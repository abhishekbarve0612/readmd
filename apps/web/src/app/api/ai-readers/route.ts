import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { handleAi, parseRequest } from "../../../lib/ai-readers/server";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== req.headers.get("host"))
    return Response.json(
      {
        status: "error",
        message: "This request must come from the reader app",
      },
      { status: 403 },
    );
  const parsed = parseRequest(await req.json().catch(() => null));
  if (!parsed)
    return Response.json(
      { status: "error", message: "Invalid request" },
      { status: 400 },
    );
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "";
  // Only a salted hash is stored, for the per-visitor daily limit.
  const ipHash = ip
    ? createHash("sha256")
        .update(
          ip +
            ":" +
            (process.env.SUPABASE_SERVICE_ROLE_KEY ||
              process.env.SUPABASE_SECRET_KEY ||
              ""),
        )
        .digest("hex")
        .slice(0, 24)
    : null;
  try {
    const result = await handleAi(parsed, ipHash);
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    console.error("ai-readers", (err as Error).message);
    return Response.json(
      { status: "error", message: "The AI readers are unavailable right now." },
      { status: 500 },
    );
  }
}

// Minimal Gemini REST client with structured JSON output. Runs in Deno and Node 18+.

export type GeminiResult = {
  json: unknown;
  usage?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
  model: string;
};

export class GeminiError extends Error {
  status: number;
  retryable: boolean;
  constructor(message: string, status: number, retryable: boolean) {
    super(message);
    this.status = status;
    this.retryable = retryable;
  }
}

/** Retries overload and rate-limit errors a few times with backoff before giving up. */
export async function generateJson(
  opts: Parameters<typeof generateOnce>[0] & { attempts?: number },
): Promise<GeminiResult> {
  const attempts = opts.attempts ?? 3;
  for (let i = 1; ; i++) {
    try {
      return await generateOnce(opts);
    } catch (err) {
      if (!(err instanceof GeminiError) || !err.retryable || i >= attempts)
        throw err;
      await new Promise((r) => setTimeout(r, 1500 * 2 ** (i - 1)));
    }
  }
}

async function generateOnce(opts: {
  apiKey: string;
  model: string;
  prompt: string;
  schema: unknown;
  temperature?: number;
  maxOutputTokens?: number;
}): Promise<GeminiResult> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(opts.model)}:generateContent`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": opts.apiKey,
    },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: opts.prompt }] }],
      generationConfig: {
        temperature: opts.temperature ?? 1.0,
        // Thinking models spend output tokens on reasoning, so leave headroom and keep thinking low.
        maxOutputTokens: opts.maxOutputTokens ?? 4096,
        ...(/gemini-[3-9]/.test(opts.model)
          ? { thinkingConfig: { thinkingLevel: "low" } }
          : {}),
        responseMimeType: "application/json",
        responseSchema: opts.schema,
      },
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new GeminiError(
      `Gemini ${res.status}: ${body.slice(0, 300)}`,
      res.status,
      res.status === 429 || res.status >= 500,
    );
  }
  const data = await res.json();
  const finish = data?.candidates?.[0]?.finishReason;
  const text =
    data?.candidates?.[0]?.content?.parts
      ?.map((p: { text?: string }) => p.text ?? "")
      .join("") ?? "";
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new GeminiError(
      `Gemini returned non-JSON output (finish ${finish}): ${text.slice(0, 200)}`,
      200,
      false,
    );
  }
  return {
    json,
    usage: data?.usageMetadata,
    model: data?.modelVersion ?? opts.model,
  };
}

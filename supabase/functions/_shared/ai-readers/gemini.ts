// Minimal Gemini REST client with structured JSON output. Runs in Deno and Node 18+.

export type GeminiResult = {
  json: unknown;
  usage?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
  model: string;
};

export class GeminiError extends Error {
  constructor(message: string, public status: number, public retryable: boolean) {
    super(message);
  }
}

export async function generateJson(opts: {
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
    headers: { "content-type": "application/json", "x-goog-api-key": opts.apiKey },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: opts.prompt }] }],
      generationConfig: {
        temperature: opts.temperature ?? 1.0,
        maxOutputTokens: opts.maxOutputTokens ?? 1024,
        responseMimeType: "application/json",
        responseSchema: opts.schema,
      },
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new GeminiError(`Gemini ${res.status}: ${body.slice(0, 300)}`, res.status, res.status === 429 || res.status >= 500);
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new GeminiError(`Gemini returned non-JSON output: ${text.slice(0, 200)}`, 200, false);
  }
  return { json, usage: data?.usageMetadata, model: data?.modelVersion ?? opts.model };
}

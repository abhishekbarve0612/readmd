import {
  type Book,
  type Manifest,
  validateBook,
  type Issue,
} from "./book-schema";
export type Job = {
  id: string;
  status:
    | "queued"
    | "running"
    | "ready"
    | "failed"
    | "cancelled"
    | "interrupted"
    | "needs_acceptance";
  filename: string;
  bookId: string | null;
  issues: Issue[];
  progress: { phase: string; completed: number; total: number };
  error?: { code: string; message: string };
};
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch("/api/" + path, { cache: "no-store", ...init });
  if (!response.ok) {
    let detail = "";
    try {
      const body = await response.json();
      detail = typeof body.detail === "string" ? body.detail : "";
    } catch {}
    throw new ApiError(
      detail ||
        `The local converter could not complete this request (${response.status}).`,
      response.status,
    );
  }
  return response.json();
}
export async function fetchBook(id: string): Promise<Book> {
  const manifest = await request<Manifest>(`books/${id}/manifest`);
  const chapters: unknown[] = [];
  for (let i = 0; i < manifest.chapters.length; i += 6)
    chapters.push(
      ...(await Promise.all(
        manifest.chapters
          .slice(i, i + 6)
          .map((c) => request(`books/${id}/chapters/${c.id}`)),
      )),
    );
  return validateBook(manifest, chapters);
}

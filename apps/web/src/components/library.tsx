"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { type Book, type Manifest } from "../lib/book-schema";
import { importBundle, type BookRepository } from "../lib/repository";
import { fetchBook, request, ApiError, type Job } from "../lib/api";
import { Dialog } from "./dialog";
import { SyncControls } from "./sync-controls";
import { openAppRepository } from "../lib/cloud";
import { conversionStatus, restoredConversion } from "../lib/conversion-status";
import { readerOnly } from "../lib/app-mode";
export function Library() {
  const readOnly = readerOnly();
  const input = useRef<HTMLInputElement>(null),
    repo = useRef<BookRepository | null>(null);
  const [books, setBooks] = useState<Manifest[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [connected, setConnected] = useState(false),
    [job, setJob] = useState<Job | null>(null),
    [profile, setProfile] = useState("fast"),
    [layoutAvailable, setLayoutAvailable] = useState(false),
    [selected, setSelected] = useState<Manifest | null>(null),
    [deleteBook, setDeleteBook] = useState<Manifest | null>(null),
    [busy, setBusy] = useState(false),
    [pastJobs, setPastJobs] = useState<Job[]>([]);
  const alive = useRef(true);
  async function refresh() {
    const local = await repo.current!.list();
    if (readOnly) {
      if (alive.current) setBooks(local.reverse());
      return;
    }
    let remote: Manifest[] = [];
    try {
      remote = await request<Manifest[]>("books");
      if (repo.current?.syncEnabled) {
        const hidden = new Set(
          (await repo.current.db.getAll("sync"))
            .filter((m) => m.deleted)
            .map((m) => m.id),
        );
        remote = remote.filter((m) => !hidden.has(m.id));
      }
      if (alive.current) setConnected(true);
      try {
        const health = await request<{ layoutAvailable: boolean }>("health");
        if (alive.current) setLayoutAvailable(health.layoutAvailable);
      } catch {}
    } catch {
      if (alive.current) setConnected(false);
    }
    const merged = new Map(remote.map((m) => [m.id, m]));
    for (const b of local) merged.set(b.id, b);
    if (alive.current) setBooks([...merged.values()].reverse());
  }
  useEffect(() => {
    alive.current = true;
    (async () => {
      try {
        repo.current = await openAppRepository();
        await refresh();
        if (readOnly) return;
        try {
          const jobs = await request<Job[]>("conversions");
          if (alive.current) {
            setJob(restoredConversion(jobs));
            setPastJobs(
              jobs.filter((j) =>
                [
                  "interrupted",
                  "needs_acceptance",
                  "running",
                  "queued",
                ].includes(j.status),
              ),
            );
          }
        } catch {}
      } catch (e) {
        if (alive.current) setError((e as Error).message);
      } finally {
        if (alive.current) setLoading(false);
      }
    })();
    if (
      "serviceWorker" in navigator &&
      window.isSecureContext &&
      process.env.NODE_ENV === "production"
    )
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!job || !["queued", "running"].includes(job.status)) return;
    let stopped = false,
      timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await request<Job>(`conversions/${job!.id}`);
        if (!stopped) {
          setJob(next);
          if (["queued", "running"].includes(next.status))
            timer = setTimeout(poll, 600);
        }
      } catch (e) {
        if (!stopped) {
          setError((e as Error).message);
          timer = setTimeout(poll, 3000);
        }
      }
    }
    timer = setTimeout(poll, 300);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [job?.id, job?.status]);
  useEffect(() => {
    if (job?.status === "ready" && job.bookId) {
      let stopped = false;
      (async () => {
        setBusy(true);
        try {
          const book = await fetchBook(job.bookId!);
          if (!(await repo.current!.getBook(book.manifest.id)))
            await repo.current!.putBook(book);
          await refresh();
          if (!stopped) {
            setSelected(book.manifest);
            setJob(null);
            setNotice("Your book is ready to read.");
          }
        } catch (e) {
          if (!stopped) setError((e as Error).message);
        } finally {
          if (!stopped) setBusy(false);
        }
      })();
      return () => {
        stopped = true;
      };
    }
  }, [job?.id, job?.status]);
  async function add(file: File) {
    if (!repo.current) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      if (file.name.endsWith(".readmd.zip")) {
        const b = await importBundle(file, repo.current);
        await refresh();
        setSelected(b.manifest);
      } else if (file.name.endsWith(".json")) {
        const data = JSON.parse(await file.text());
        if (
          data.format !== "readmd-legacy-v1" ||
          !Array.isArray(data.documents)
        )
          throw new Error("Choose a readmd library backup");
        const { markdownBook, legacyBookmark } =
          await import("../lib/markdown");
        let count = 0,
          unmapped = 0;
        for (const doc of data.documents) {
          if (typeof doc.text !== "string" || typeof doc.title !== "string")
            continue;
          const b = await markdownBook(
            doc.text,
            doc.title,
            "legacy-" + String(doc.id).replace(/[^a-zA-Z0-9_-]/g, ""),
          );
          b.manifest.title = doc.title;
          if (!(await repo.current.getBook(b.manifest.id))) {
            await repo.current.putBook(b);
            const blocks = b.chapters.flatMap((c) =>
              c.blocks.map((p) => ({
                chapterId: c.id,
                blockId: p.id,
                offset: 0,
              })),
            );
            await repo.current.saveState(b.manifest.id, {
              position: blocks[0],
              bookmark: legacyBookmark(b, doc.bm),
              updated: Date.now(),
            });
            if (doc.bm && !legacyBookmark(b, doc.bm)) unmapped++;
            count++;
          }
        }
        await refresh();
        setNotice(
          `${count} documents copied. Your original library is unchanged.${unmapped ? " Some bookmarks need to be reset." : ""}`,
        );
      } else {
        const form = new FormData();
        form.append("file", file);
        form.append("profile", profile);
        setJob(
          await request<Job>("conversions", { method: "POST", body: form }),
        );
      }
      if (navigator.storage?.persist)
        navigator.storage.persist().catch(() => {});
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }
  async function sample() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/sample.readmd.zip");
      if (!response.ok) throw new Error("The sample book is unavailable");
      const b = await importBundle(await response.blob(), repo.current!);
      await refresh();
      setSelected(b.manifest);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function openBook(m: Manifest, chapter?: string) {
    setBusy(true);
    setError("");
    try {
      if (!(await repo.current!.getBook(m.id)))
        if (readOnly)
          throw new Error(
            "This book has not downloaded yet. Sync your library and try again.",
          );
        else await repo.current!.putBook(await fetchBook(m.id));
      window.location.assign(
        `/reader?book=${m.id}${chapter ? `&chapter=${chapter}` : ""}`,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function migrate() {
    setBusy(true);
    setError("");
    try {
      const { importLegacy } = await import("../lib/markdown");
      const result = await importLegacy(localStorage, repo.current!);
      await refresh();
      setNotice(
        result.imported
          ? `${result.imported} documents copied. ${result.unmapped ? "Some bookmarks need to be reset." : ""}`
          : "No unread local documents were found at this address. You can export a backup from the original reader and import it here.",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    const refreshed = () => {
      if (repo.current) refresh().catch((e) => setError(e.message));
    };
    window.addEventListener("readmd:cloud-change", refreshed);
    return () => window.removeEventListener("readmd:cloud-change", refreshed);
  }, []);
  const active =
    job && ["queued", "running", "needs_acceptance"].includes(job.status);
  return (
    <main
      className="library"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (!readOnly && !busy && !active && e.dataTransfer.files[0])
          add(e.dataTransfer.files[0]);
      }}
    >
      <header className="brand-row">
        <Link href="/" className="brand">
          readmd<span className="brand-dot">.</span>
        </Link>
        <span className="connection">
          <i className={connected ? "online" : ""} />
          {readOnly
            ? "Your synced reading room"
            : connected
              ? "Local converter connected"
              : "Downloaded books available"}
        </span>
      </header>
      <header className="library-heading">
        <div>
          <span className="eyebrow">YOUR READING ROOM</span>
          <h1>Library</h1>
          <p className="muted">Good words. A little more room to read them.</p>
        </div>
        {!readOnly ? (
          <button
            className="button primary"
            disabled={loading || busy || Boolean(active)}
            onClick={() => input.current?.click()}
          >
            <span aria-hidden="true">＋</span> Add a book
          </button>
        ) : null}
      </header>
      {!readOnly ? (
        <input
          ref={input}
          type="file"
          accept=".pdf,.epub,.md,.markdown,.txt,.readmd.zip,.json"
          hidden
          onChange={(e) => {
            if (e.target.files?.[0]) add(e.target.files[0]);
          }}
        />
      ) : null}
      <SyncControls />
      <div className="library-tools">
        <span>
          {books.length} {books.length === 1 ? "book" : "books"}
        </span>
        {!readOnly ? (
          <label>
            Conversion{" "}
            <select
              aria-label="Conversion method"
              value={profile}
              onChange={(e) => setProfile(e.target.value)}
              disabled={Boolean(active)}
            >
              <option value="fast">Standard</option>
              {layoutAvailable ? (
                <option value="layout">Detailed layout (experimental)</option>
              ) : null}
            </select>
          </label>
        ) : null}
      </div>
      {error ? (
        <div className="message error" role="alert">
          {error}
          <button onClick={() => setError("")} aria-label="Dismiss error">
            ×
          </button>
        </div>
      ) : null}
      {notice ? (
        <p className="message" role="status">
          {notice}
        </p>
      ) : null}
      {job ? (
        <section className="import-status" aria-live="polite">
          <div>
            <strong>{job.filename}</strong>
            <p>{conversionStatus(job)}</p>
          </div>
          {["running", "queued"].includes(job.status) ? (
            <>
              <progress
                value={job.progress.completed}
                max={Math.max(1, job.progress.total)}
              />
              <button
                className="button"
                onClick={async () => {
                  try {
                    setJob(
                      await request<Job>(`conversions/${job.id}/cancel`, {
                        method: "POST",
                      }),
                    );
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
              >
                Cancel
              </button>
            </>
          ) : null}
          {job.status === "needs_acceptance" ? (
            <div className="partial">
              <ul>
                {job.issues.map((issue, i) => (
                  <li key={i}>
                    {issue.message}
                    {issue.pages ? ` Pages: ${issue.pages.join(", ")}.` : ""}
                  </li>
                ))}
              </ul>
              <div className="actions">
                <button
                  className="button"
                  onClick={async () => {
                    try {
                      setJob(
                        await request<Job>(`conversions/${job.id}/cancel`, {
                          method: "POST",
                        }),
                      );
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                >
                  Cancel
                </button>
                <button
                  className="button primary"
                  onClick={async () => {
                    try {
                      setJob(
                        await request<Job>(`conversions/${job.id}/accept`, {
                          method: "POST",
                        }),
                      );
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                >
                  Keep readable pages
                </button>
              </div>
            </div>
          ) : null}
          {["failed", "cancelled", "interrupted"].includes(job.status) ? (
            <button className="button" onClick={() => setJob(null)}>
              Dismiss
            </button>
          ) : null}
        </section>
      ) : null}
      {pastJobs
        .filter((j) => j.id !== job?.id)
        .map((j) => (
          <div className="recovery" key={j.id}>
            <span>
              {j.filename} ·{" "}
              {j.status === "needs_acceptance"
                ? "Text extracted · Finish import"
                : j.status.replace("_", " ")}
            </span>
            <button
              className="button small"
              onClick={async () => {
                try {
                  setJob(
                    j.status === "interrupted"
                      ? await request<Job>(`conversions/${j.id}/retry`, {
                          method: "POST",
                        })
                      : j,
                  );
                  setPastJobs((prev) => prev.filter((p) => p.id !== j.id));
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              {j.status === "interrupted"
                ? "Retry"
                : j.status === "needs_acceptance"
                  ? "Review skipped pages"
                  : "View progress"}
            </button>
          </div>
        ))}
      {loading ? (
        <p className="loading" role="status">
          Opening your library…
        </p>
      ) : books.length ? (
        <div className="book-list">
          {books.map((book, i) => (
            <div className="book-row" key={book.id}>
              <button
                className="book-open"
                disabled={busy}
                onClick={() => setSelected(book)}
              >
                <div className={`book-spine spine-${i % 3}`} aria-hidden="true">
                  <span>{book.source.format.toUpperCase()}</span>
                  <b>{book.title.slice(0, 1)}</b>
                </div>
                <div className="book-info">
                  <h2>{book.title}</h2>
                  <p>
                    {book.chapters.length}{" "}
                    {book.chapters.length === 1 ? "section" : "chapters"}{" "}
                    <span>·</span> {Math.max(1, Math.round(book.words / 230))}{" "}
                    min read
                  </p>
                  <span className="book-format">
                    {book.source.format.toUpperCase()} · Reflowable text
                  </span>
                </div>
                <span className="row-arrow" aria-hidden="true">
                  ↗
                </span>
              </button>
              {!readOnly ? (
                <button
                  className="icon-button delete-row"
                  aria-label={`Remove ${book.title}`}
                  onClick={() => setDeleteBook(book)}
                >
                  ×
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <section className="empty-library">
          <div className="empty-book" aria-hidden="true">
            <span />
            <span />
          </div>
          <h2>A place for your next good read.</h2>
          <p>
            {readOnly
              ? "Sign in to read the books you saved on your computer."
              : "Add a PDF, EPUB, or Markdown file."}
            <br />
            {readOnly
              ? "Your library will appear here after syncing."
              : "We’ll make room for the words."}
          </p>
          {!readOnly ? (
            <button className="button" disabled={busy} onClick={sample}>
              Try a sample book <span aria-hidden="true">→</span>
            </button>
          ) : null}
          <small>
            {readOnly
              ? "Add and edit books in the local app. Your progress and bookmarks sync as you read."
              : "Conversion stays on your computer. Sign in to sync your library and progress."}
          </small>
        </section>
      )}
      <footer className="library-footer">
        <span>Made for reading, at your pace.</span>
        {!readOnly ? (
          <div>
            {books.length ? (
              <button disabled={busy} onClick={sample}>
                Try a sample book
              </button>
            ) : null}
            <button onClick={migrate} disabled={busy}>
              Copy old readmd library
            </button>
            <Link href="/legacy/index.html">Original reader ↗</Link>
          </div>
        ) : null}
      </footer>
      {selected ? (
        <Dialog title={selected.title} onClose={() => setSelected(null)}>
          <p className="muted">
            {selected.chapters.length} sections ·{" "}
            {Math.max(1, Math.round(selected.words / 230))} minutes of reading
          </p>
          <ol className="contents-list">
            {selected.chapters.map((c) => (
              <li key={c.id}>
                <button
                  onClick={async () => {
                    await openBook(selected, c.id);
                  }}
                >
                  <span>{c.title}</span>
                  <small>{Math.max(1, Math.round(c.words / 230))} min</small>
                </button>
              </li>
            ))}
          </ol>
          <button
            className="button primary full"
            disabled={busy}
            onClick={() => openBook(selected)}
          >
            Start reading
          </button>
        </Dialog>
      ) : null}
      {deleteBook && !readOnly ? (
        <Dialog title="Remove this book?" onClose={() => setDeleteBook(null)}>
          <p>
            Remove “{deleteBook.title}” and its saved reading position from this{" "}
            {repo.current?.syncEnabled
              ? "synced library on all devices"
              : "library"}
            ? Keep an export if you want to restore your edits later.
          </p>
          <div className="actions">
            <button className="button" onClick={() => setDeleteBook(null)}>
              Keep book
            </button>
            <button
              className="button danger"
              onClick={async () => {
                try {
                  if (connected && !repo.current!.syncEnabled)
                    await request(`books/${deleteBook.id}`, {
                      method: "DELETE",
                    }).catch((e) => {
                      if (!(e instanceof ApiError && e.status === 404)) throw e;
                    });
                  await repo.current!.remove(deleteBook.id);
                  setDeleteBook(null);
                  await refresh();
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Remove book
            </button>
          </div>
        </Dialog>
      ) : null}
    </main>
  );
}

"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  type Book,
  type Chapter,
  type Anchor,
  type ReadingState,
  revisedBook,
  blockText,
} from "../lib/book-schema";
import { type BookRepository } from "../lib/repository";
import { fetchBook } from "../lib/api";
import { captureAnchor, restoreAnchor, readingProgress } from "../lib/anchors";
import {
  renameChapter,
  splitChapter,
  mergeChapters,
} from "../lib/section-editing";
import { exportBook, download, safeFilename } from "../lib/export";
import { ContentBlock } from "./content";
import { Dialog } from "./dialog";
import { SyncControls } from "./sync-controls";
import { openAppRepository, syncNow } from "../lib/cloud";
import { remapState } from "../lib/sync-store";
import { readerOnly } from "../lib/app-mode";
import {
  CommentCount,
  CommentsDialog,
  commentable,
  useParagraphComments,
} from "./comments";
type Prefs = {
  size: number;
  font: string;
  theme: string;
  lineHeight: number;
  width: number;
};
const defaults: Prefs = {
  size: 19,
  font: "serif",
  theme: "light",
  lineHeight: 1.62,
  width: 38,
};
export function Reader() {
  const params = useSearchParams(),
    id = params.get("book") || "",
    requested = params.get("chapter");
  const [book, setBook] = useState<Book | null>(null),
    [chapterId, setChapterId] = useState(""),
    [state, setState] = useState<ReadingState>({
      position: null,
      bookmark: null,
      updated: 0,
    }),
    [prefs, setPrefs] = useState(defaults),
    [panel, setPanel] = useState<"settings" | "contents" | "edit" | null>(null),
    [error, setError] = useState(""),
    [status, setStatus] = useState(""),
    [renamed, setRenamed] = useState(""),
    [progress, setProgress] = useState({ chapter: 0, book: 0 }),
    [exporting, setExporting] = useState(false),
    [original, setOriginal] = useState(false);
  const repo = useRef<BookRepository | null>(null),
    article = useRef<HTMLElement>(null),
    current = useRef<{
      book: Book;
      chapter: Chapter;
      state: ReadingState;
    } | null>(null),
    pending = useRef<Anchor | null>(null),
    restoring = useRef(false),
    prefsLoaded = useRef(false);
  const chapter = book?.chapters.find((c) => c.id === chapterId) || null;
  const comments = useParagraphComments(id, book ? chapter : null, article);
  const [openBlock, setOpenBlock] = useState<string | null>(null);
  useEffect(() => {
    let stopped = false;
    (async () => {
      try {
        repo.current = await openAppRepository();
        let b = await repo.current.getBook(id);
        if (!b && repo.current.syncEnabled) {
          await syncNow();
          b = await repo.current.getBook(id);
        }
        if (!b) {
          if (readerOnly())
            throw new Error(
              "This book is not downloaded. Refresh your library, then open it again.",
            );
          b = await fetchBook(id);
          await repo.current.putBook(b);
        }
        const saved = await repo.current.getState(id);
        if (stopped) return;
        const cid =
          requested && b.chapters.some((c) => c.id === requested)
            ? requested
            : saved.position?.chapterId &&
                b.chapters.some((c) => c.id === saved.position?.chapterId)
              ? saved.position.chapterId
              : b.chapters[0].id;
        pending.current =
          saved.position?.chapterId === cid ? saved.position : null;
        setBook(b);
        setState(saved);
        setChapterId(cid);
        try {
          setPrefs({
            ...defaults,
            ...JSON.parse(localStorage.getItem("readmd:reader-prefs") || "{}"),
          });
        } catch {}
        prefsLoaded.current = true;
      } catch (e) {
        if (!stopped) setError((e as Error).message);
      }
    })();
    return () => {
      stopped = true;
    };
  }, [id]);
  useEffect(() => {
    if (
      requested &&
      book?.chapters.some((c) => c.id === requested) &&
      requested !== chapterId
    ) {
      pending.current = null;
      setChapterId(requested);
    }
  }, [requested, book]);
  useEffect(() => {
    if (!prefsLoaded.current) return;
    document.documentElement.dataset.theme = prefs.theme;
    document.documentElement.dataset.font = prefs.font;
    try {
      localStorage.setItem("readmd:reader-prefs", JSON.stringify(prefs));
    } catch {}
  }, [prefs]);
  useEffect(() => {
    if (!book || !chapter || !article.current) return;
    current.current = { book, chapter, state };
    restoring.current = true;
    const frame = requestAnimationFrame(() => {
      if (pending.current) {
        restoreAnchor(article.current!, pending.current);
        pending.current = null;
      } else window.scrollTo(0, 0);
      setProgress(
        readingProgress(
          book.manifest,
          chapter,
          captureAnchor(article.current!, chapter),
        ),
      );
      restoring.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [chapterId, book]);
  useEffect(() => {
    if (book && chapter) current.current = { book, chapter, state };
  }, [state, chapter, book]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function save() {
      const ctx = current.current;
      if (!ctx || !article.current || restoring.current) return;
      const position = captureAnchor(article.current, ctx.chapter);
      const next = { ...ctx.state, position, updated: Date.now() };
      ctx.state = next;
      setProgress(readingProgress(ctx.book.manifest, ctx.chapter, position));
      repo.current
        ?.saveState(ctx.book.manifest.id, next, ["position"])
        .catch((e) => setError("Could not save your position: " + e.message));
    }
    const scroll = () => {
      clearTimeout(timer);
      timer = setTimeout(save, 200);
    };
    const visibility = () => {
      if (document.hidden) save();
    };
    window.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      clearTimeout(timer);
      save();
      window.removeEventListener("scroll", scroll);
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);
  useEffect(() => {
    if (readerOnly()) return;
    let stopped = false;
    fetch(`/api/books/${id}/manifest`)
      .then((r) => {
        if (!stopped) setOriginal(r.ok);
      })
      .catch(() => {});
    return () => {
      stopped = true;
    };
  }, [id]);
  useEffect(() => {
    const refreshed = async () => {
      const ctx = current.current;
      if (!repo.current || !ctx) return;
      const [saved, latest] = await Promise.all([
        repo.current.getState(id),
        repo.current.getBook(id),
      ]);
      if (!latest) {
        setError(
          "This book was removed on another device. Return to your library.",
        );
        return;
      }
      if (JSON.stringify(ctx.book) !== JSON.stringify(latest)) {
        const position = article.current
          ? captureAnchor(article.current, ctx.chapter)
          : ctx.state.position;
        const mapped = remapState(latest, { ...saved, position });
        pending.current = mapped.position;
        ctx.book = latest;
        ctx.state = mapped;
        setBook(latest);
        setState(mapped);
        setChapterId(mapped.position?.chapterId || latest.chapters[0].id);
        setPanel(null);
        setStatus("Updated chapter changes from your other device.");
      } else {
        ctx.state = { ...ctx.state, bookmark: saved.bookmark };
        setState(ctx.state);
      }
    };
    const listener = () => {
      refreshed().catch((e) => setError(e.message));
    };
    window.addEventListener("readmd:cloud-change", listener);
    return () => window.removeEventListener("readmd:cloud-change", listener);
  }, [id]);
  function place() {
    return chapter && article.current
      ? captureAnchor(article.current, chapter)
      : null;
  }
  async function persist(position = place()) {
    if (!book || !repo.current) return;
    const next = {
      ...(current.current?.state || state),
      position,
      updated: Date.now(),
    };
    current.current && (current.current.state = next);
    await repo.current.saveState(id, next, ["position"]);
    setState(next);
  }
  async function navigate(cid: string, anchor: Anchor | null = null) {
    if (!book) return;
    await persist();
    pending.current = anchor;
    setChapterId(cid);
    setPanel(null);
    window.history.replaceState(null, "", `/reader?book=${id}&chapter=${cid}`);
    if (cid === chapterId && anchor)
      requestAnimationFrame(() => restoreAnchor(article.current!, anchor));
  }
  function changePrefs(patch: Partial<Prefs>) {
    const anchor = place();
    restoring.current = true;
    setPrefs((p) => ({ ...p, ...patch }));
    requestAnimationFrame(() => {
      if (anchor && article.current) restoreAnchor(article.current, anchor);
      restoring.current = false;
    });
  }
  async function bookmark() {
    const anchor = place();
    if (!anchor) return;
    const next = {
      ...(current.current?.state || state),
      bookmark: anchor,
      position: anchor,
      updated: Date.now(),
    };
    await repo.current!.saveState(id, next);
    setState(next);
    setStatus("Bookmark saved");
  }
  async function edited(kind: "rename" | "split" | "merge") {
    if (!book || !chapter) return;
    try {
      const saved = { ...(current.current?.state || state), position: place() };
      let result = { chapters: book.chapters, state: saved };
      if (kind === "rename")
        result.chapters = renameChapter(book.chapters, chapter.id, renamed);
      if (kind === "split")
        result = splitChapter(
          book.chapters,
          chapter.id,
          saved.position?.blockId || "",
          saved,
        );
      if (kind === "merge")
        result = mergeChapters(book.chapters, chapter.id, saved);
      const updated = revisedBook(book, result.chapters);
      await repo.current!.saveRevision(updated, result.state, book);
      pending.current = result.state.position;
      setBook(updated);
      setState(result.state);
      setChapterId(result.state.position?.chapterId || chapterId);
      setPanel(null);
      setStatus("Chapter updated");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function exportCurrent() {
    if (!book) return;
    setExporting(true);
    try {
      download(
        await exportBook(book),
        safeFilename(book.manifest.title) + ".readmd.zip",
      );
      setStatus("Book exported with your chapter edits");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }
  if (!book || !chapter)
    return (
      <main className="library">
        <Link href="/" className="back-link">
          ← Library
        </Link>
        <p
          role={error ? "alert" : "status"}
          className={error ? "message error" : "loading"}
        >
          {error || "Opening your book…"}
        </p>
      </main>
    );
  const index = book.chapters.findIndex((c) => c.id === chapter.id);
  const pages = [
    ...new Set(
      chapter.blocks.flatMap((b) =>
        b.source
          .filter((s) => s.format === "pdf")
          .map((s) => (s.format === "pdf" ? s.page : 0)),
      ),
    ),
  ].sort((a, b) => a - b);
  const contents = (
    <ol className="contents-list">
      {book.chapters.map((c, i) => (
        <li key={c.id}>
          <button
            style={{
              paddingLeft: Math.min(3, book.manifest.chapters[i].depth) * 12,
            }}
            aria-current={c.id === chapter.id ? "page" : undefined}
            onClick={() => navigate(c.id)}
          >
            <span className="chapter-number">
              {String(i + 1).padStart(2, "0")}
            </span>
            <span>{c.title}</span>
            <small>{Math.max(1, Math.round(c.words / 230))}m</small>
          </button>
        </li>
      ))}
    </ol>
  );
  return (
    <div
      className="reader-page"
      style={
        {
          "--reading-size": `${prefs.size}px`,
          "--reading-width": `${prefs.width}rem`,
          "--reading-leading": prefs.lineHeight,
        } as CSSProperties
      }
    >
      <div
        className="reading-progress"
        style={{ transform: `scaleX(${progress.book})` }}
        aria-hidden="true"
      />
      <header className="reader-header">
        <a className="back-link" href="/" onClick={() => persist()}>
          ← <span>Library</span>
        </a>
        <span className="reader-book-title">{book.manifest.title}</span>
        <div className="reader-actions">
          <SyncControls />
          <button
            className="button ghost mobile-contents"
            onClick={() => setPanel("contents")}
          >
            Contents
          </button>
          <button
            className={`icon-button bookmark-button ${state.bookmark ? "selected" : ""}`}
            aria-label="Bookmark this spot"
            onClick={() => bookmark().catch((e) => setError(e.message))}
          >
            <svg
              width="20"
              height="23"
              viewBox="0 0 20 23"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M4 3h12v17l-6-4-6 4V3Z"
                stroke="currentColor"
                strokeWidth="1.5"
                fill={state.bookmark ? "currentColor" : "none"}
              />
            </svg>
          </button>
          <button
            className="icon-button type-button"
            aria-label="Reading settings"
            onClick={() => setPanel("settings")}
          >
            Aa
          </button>
        </div>
      </header>
      <aside className="chapter-sidebar">
        <Link href="/" className="brand">
          readmd<span className="brand-dot">.</span>
        </Link>
        <span className="eyebrow">CONTENTS</span>
        <h2>{book.manifest.title}</h2>
        {contents}
        <div className="sidebar-bottom">
          <span>
            {Math.max(1, Math.round(book.manifest.words / 230))} minutes of
            reading
          </span>
          {!readerOnly() ? (
            <button
              onClick={() => {
                setRenamed(chapter.title);
                setPanel("edit");
              }}
            >
              Edit chapter structure
            </button>
          ) : null}
          <button disabled={exporting} onClick={exportCurrent}>
            Export book
          </button>
          {original ? (
            <a
              href={`/api/books/${id}/original`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open original ↗
            </a>
          ) : (
            <span>Original kept separately</span>
          )}
        </div>
      </aside>
      <main className="reading-main">
        <div className="chapter-meta">
          <span className="eyebrow">
            CHAPTER {String(index + 1).padStart(2, "0")} OF{" "}
            {String(book.chapters.length).padStart(2, "0")}
          </span>
          <span>{Math.max(1, Math.round(chapter.words / 230))} min read</span>
        </div>
        {error ? (
          <div className="message error" role="alert">
            {error}
            <button onClick={() => setError("")} aria-label="Dismiss error">
              ×
            </button>
          </div>
        ) : null}
        {book.manifest.issues.length ? (
          <details className="conversion-notes">
            <summary>Conversion notes ({book.manifest.issues.length})</summary>
            {book.manifest.issues.map((issue, i) => (
              <p key={i}>
                {issue.message}
                {issue.pages ? " Pages " + issue.pages.join(", ") : ""}
              </p>
            ))}
          </details>
        ) : null}
        <article
          ref={article}
          className="prose"
          onClick={(e) => {
            const a = (e.target as HTMLElement).closest("a");
            if (a?.getAttribute("href")?.startsWith("#")) {
              e.preventDefault();
              const bid = a.getAttribute("href")!.slice(1);
              const target = book.chapters.find((c) =>
                c.blocks.some((b) => b.id === bid),
              );
              if (target)
                navigate(target.id, {
                  chapterId: target.id,
                  blockId: bid,
                  offset: 0,
                });
              return;
            }
            // Tapping a paragraph opens its comments, unless the reader is selecting text or using a control.
            const el = (e.target as HTMLElement).closest<HTMLElement>(
              "p[data-block-id], blockquote[data-block-id]",
            );
            if (
              comments.available &&
              el &&
              !a &&
              !(e.target as HTMLElement).closest("button") &&
              (window.getSelection()?.isCollapsed ?? true)
            )
              setOpenBlock(el.dataset.blockId!);
          }}
        >
          {chapter.blocks[0].type !== "heading" ? (
            <h1>{chapter.title}</h1>
          ) : null}
          {chapter.blocks.map((block) => (
            <ContentBlock
              key={block.id}
              block={block}
              marked={state.bookmark?.blockId === block.id}
              extra={
                comments.available && commentable(block) ? (
                  <CommentCount
                    count={comments.counts.get(block.id) || 0}
                    onOpen={() => setOpenBlock(block.id)}
                  />
                ) : undefined
              }
            />
          ))}
        </article>
        {pages.length ? (
          <p className="source-reference">
            Source {pages.length === 1 ? "page" : "pages"}{" "}
            {pages.length === 1 ? pages[0] : `${pages[0]}–${pages.at(-1)}`}
            {original ? (
              <>
                {" "}
                ·{" "}
                <a
                  href={`/api/books/${id}/original#page=${pages[0]}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View original ↗
                </a>
              </>
            ) : null}
          </p>
        ) : null}
        <div className="chapter-end">
          <span aria-hidden="true">✦</span>
          <p>
            {index === book.chapters.length - 1
              ? "You’ve reached the end."
              : "A good place to pause."}
          </p>
          <nav className="chapter-navigation">
            <button
              className="button"
              aria-label="Previous chapter"
              disabled={index === 0}
              onClick={() => navigate(book.chapters[index - 1].id)}
            >
              ← Previous
            </button>
            <button
              className="button primary"
              aria-label="Next chapter"
              disabled={index === book.chapters.length - 1}
              onClick={() => navigate(book.chapters[index + 1].id)}
            >
              Next chapter →
            </button>
          </nav>
        </div>
        <footer className="reader-footer">
          <span>{Math.round(progress.book * 100)}% of book</span>
          {state.bookmark ? (
            <button
              onClick={() =>
                navigate(state.bookmark!.chapterId, state.bookmark)
              }
              aria-label="Go to bookmark"
            >
              Go to bookmark
            </button>
          ) : null}
          <button
            className="mobile-export"
            disabled={exporting}
            onClick={exportCurrent}
            aria-label="Export book"
          >
            Export book
          </button>
        </footer>
        <p className="sr-only" role="status">
          {status}
        </p>
      </main>
      {panel === "contents" ? (
        <Dialog title="Contents" onClose={() => setPanel(null)}>
          {contents}
          {original ? (
            <a
              className="button full"
              href={`/api/books/${id}/original`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open original ↗
            </a>
          ) : null}
          {!readerOnly() ? (
            <button
              className="button full"
              onClick={() => {
                setRenamed(chapter.title);
                setPanel("edit");
              }}
            >
              Edit chapter structure
            </button>
          ) : null}
        </Dialog>
      ) : null}
      {panel === "settings" ? (
        <Dialog title="Reading settings" onClose={() => setPanel(null)}>
          <div className="settings-group">
            <label>
              Text size <span>{prefs.size}px</span>
            </label>
            <div className="segmented">
              <button
                aria-label="Smaller text"
                disabled={prefs.size <= 14}
                onClick={() =>
                  changePrefs({ size: Math.max(14, prefs.size - 1) })
                }
              >
                A−
              </button>
              <button
                aria-label="Larger text"
                disabled={prefs.size >= 28}
                onClick={() =>
                  changePrefs({ size: Math.min(28, prefs.size + 1) })
                }
              >
                A＋
              </button>
            </div>
          </div>
          <div className="settings-group">
            <label>Typeface</label>
            <div className="segmented">
              {["serif", "sans"].map((font) => (
                <button
                  key={font}
                  aria-pressed={prefs.font === font}
                  onClick={() => changePrefs({ font })}
                >
                  {font === "serif" ? "Serif" : "Sans serif"}
                </button>
              ))}
            </div>
          </div>
          <div className="settings-group">
            <label>Theme</label>
            <div className="segmented">
              {["light", "sepia", "dark"].map((theme) => (
                <button
                  key={theme}
                  aria-pressed={prefs.theme === theme}
                  onClick={() => changePrefs({ theme })}
                >
                  {theme[0].toUpperCase() + theme.slice(1)}
                </button>
              ))}
            </div>
          </div>
          <div className="settings-group">
            <label>Line spacing</label>
            <div className="segmented">
              {[1.45, 1.62, 1.85].map((lineHeight, i) => (
                <button
                  key={lineHeight}
                  aria-pressed={prefs.lineHeight === lineHeight}
                  onClick={() => changePrefs({ lineHeight })}
                >
                  {["Close", "Balanced", "Open"][i]}
                </button>
              ))}
            </div>
          </div>
          <div className="settings-group">
            <label>Reading width</label>
            <div className="segmented">
              {[30, 38, 46].map((width, i) => (
                <button
                  key={width}
                  aria-pressed={prefs.width === width}
                  onClick={() => changePrefs({ width })}
                >
                  {["Narrow", "Balanced", "Wide"][i]}
                </button>
              ))}
            </div>
          </div>
          {comments.cast ? (
            <div className="settings-group">
              <label>AI readers</label>
              <div className="segmented">
                {[
                  ["On", true],
                  ["Paused", false],
                ].map(([label, enabled]) => (
                  <button
                    key={String(label)}
                    aria-pressed={comments.cast!.enabled === enabled}
                    onClick={() =>
                      comments
                        .setOptions({ enabled: enabled as boolean })
                        .catch((e) => setError(e.message))
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
              {comments.cast.enabled ? (
                <div className="segmented">
                  {(["sparse", "normal"] as const).map((density) => (
                    <button
                      key={density}
                      aria-pressed={comments.cast!.density === density}
                      onClick={() =>
                        comments
                          .setOptions({ density })
                          .catch((e) => setError(e.message))
                      }
                    >
                      {density === "sparse"
                        ? "Fewer comments"
                        : "More comments"}
                    </button>
                  ))}
                </div>
              ) : null}
              <p className="muted">
                AI readers send nearby passages and comments to Google Gemini.
                Your own comments work either way.
              </p>
            </div>
          ) : null}
          {state.bookmark ? (
            <button
              className="button full"
              onClick={async () => {
                const next = {
                  ...(current.current?.state || state),
                  bookmark: null,
                  updated: Date.now(),
                };
                await repo.current!.saveState(id, next);
                setState(next);
              }}
            >
              Clear bookmark
            </button>
          ) : null}
        </Dialog>
      ) : null}
      {openBlock && chapter.blocks.some((b) => b.id === openBlock) ? (
        <CommentsDialog
          key={openBlock}
          block={chapter.blocks.find((b) => b.id === openBlock)!}
          state={comments}
          onClose={() => setOpenBlock(null)}
        />
      ) : null}
      {panel === "edit" && !readerOnly() ? (
        <Dialog title="Edit chapter structure" onClose={() => setPanel(null)}>
          <p className="muted">
            Changes stay in this browser and are included when you export.
          </p>
          <label className="field-label" htmlFor="chapter-name">
            Chapter name
          </label>
          <input
            id="chapter-name"
            className="field"
            value={renamed}
            onChange={(e) => setRenamed(e.target.value)}
          />
          <button
            className="button primary full"
            onClick={() => edited("rename")}
          >
            Save chapter name
          </button>
          <div className="edit-divider" />
          <p>
            Split this chapter before the paragraph at your current reading
            position.
          </p>
          <button className="button full" onClick={() => edited("split")}>
            Split at current paragraph
          </button>
          <button
            className="button full"
            disabled={index === book.chapters.length - 1}
            onClick={() => edited("merge")}
          >
            Merge with next chapter
          </button>
        </Dialog>
      ) : null}
    </div>
  );
}

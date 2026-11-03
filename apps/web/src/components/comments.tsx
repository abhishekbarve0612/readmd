"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { blockText, type Block, type Chapter } from "../lib/book-schema";
import { cloudClient, syncConfigured } from "../lib/cloud";
import { isMoment, type Density } from "../lib/ai-readers/moments";
import {
  asPending,
  cacheComments,
  cachedComments,
  callAi,
  type Cast,
  type Comment,
  countByBlock,
  finishedMoments,
  flushOutbox,
  groupThread,
  loadCast,
  loadComments,
  mergeComments,
  newCommentId,
  postComment,
  readOutbox,
} from "../lib/ai-comments";
import { Dialog } from "./dialog";

export const commentable = (b: Block) =>
  b.type === "paragraph" || b.type === "quote";
const paragraphText = (b: Block) => blockText(b).replace(/\s+/g, " ").trim();

type Responding = { blockId: string; since: number } | null;

/** Loads a chapter's comments, triggers automatic AI moments, and posts the reader's comments. */
export function useParagraphComments(
  bookId: string,
  chapter: Chapter | null,
  article: RefObject<HTMLElement | null>,
) {
  const [cast, setCast] = useState<Cast | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [responding, setResponding] = useState<Responding>(null);
  const [notice, setNotice] = useState("");
  const client = useRef<SupabaseClient | null>(null);
  const finished = useRef(new Set<string>());
  const stopped = useRef<"" | "chapter" | "day">("");
  const queue = useRef<string[]>([]);
  const running = useRef(false);
  const castRef = useRef<Cast | null>(null);
  castRef.current = cast;

  const blockIds = chapter
    ? chapter.blocks.filter(commentable).map((b) => b.id)
    : [];
  const blockKey = blockIds.join(",");

  const reload = useCallback(async () => {
    if (!client.current || !chapter) return;
    const ids = chapter.blocks.filter(commentable).map((b) => b.id);
    const fresh = await loadComments(client.current, bookId, ids);
    const pending = readOutbox()
      .filter((o) => o.bookId === bookId)
      .map(asPending);
    setComments((prev) => {
      const others = cachedComments(bookId).filter(
        (c) => !ids.includes(c.block_id),
      );
      const merged = mergeComments(fresh, pending);
      cacheComments(
        bookId,
        mergeComments(
          others,
          merged.filter((c) => !c.pending),
        ),
      );
      // Keep local pending copies the server has not confirmed yet.
      return mergeComments(
        merged,
        prev.filter(
          (c) =>
            c.pending &&
            !fresh.some((f) => f.id === c.id) &&
            pending.some((p) => p.id === c.id),
        ),
      );
    });
  }, [bookId, chapter]);

  // A different book has its own cast.
  useEffect(() => {
    castRef.current = null;
    setCast(null);
  }, [bookId]);

  // Open: cached comments first, then the server.
  useEffect(() => {
    if (!syncConfigured || !chapter) return;
    let gone = false;
    const ids = new Set(blockIds);
    setComments(
      mergeComments(
        cachedComments(bookId).filter((c) => ids.has(c.block_id)),
        readOutbox()
          .filter((o) => o.bookId === bookId && ids.has(o.blockId))
          .map(asPending),
      ),
    );
    stopped.current = stopped.current === "day" ? "day" : "";
    queue.current = [];
    (async () => {
      const c = await cloudClient();
      if (!c || gone) return;
      client.current = c;
      try {
        const loaded = castRef.current ?? (await loadCast(c, bookId));
        if (gone) return;
        setCast(loaded);
        if (!loaded) return;
        await flushOutbox(c);
        finished.current = await finishedMoments(c, bookId, chapter.id);
        if (!gone) await reload();
      } catch {
        // Comments are optional; reading continues without them.
      }
    })();
    return () => {
      gone = true;
    };
  }, [bookId, chapter?.id, blockKey]);

  // Pick up comments written on another device when returning to the tab.
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden && castRef.current) reload().catch(() => {});
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("readmd:cloud-change", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("readmd:cloud-change", refresh);
    };
  }, [reload]);

  const pump = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      while (queue.current.length && !stopped.current) {
        const blockId = queue.current.shift()!;
        if (finished.current.has(blockId)) continue;
        finished.current.add(blockId);
        const res = await callAi({ action: "moment", bookId, blockId });
        if (res.status === "done" && res.added) await reload().catch(() => {});
        if (res.status === "limited")
          stopped.current = res.reason === "chapter_cap" ? "chapter" : "day";
        if (res.status === "paused" || res.status === "unconfigured")
          stopped.current = "chapter";
        if (res.status === "error" || res.status === "busy")
          finished.current.delete(blockId);
        if (res.status === "error") break;
      }
    } finally {
      running.current = false;
    }
  }, [bookId, reload]);

  // Automatic moments: a selected paragraph that stays on screen briefly asks for comments.
  useEffect(() => {
    const root = article.current;
    if (!root || !chapter || !cast?.enabled) return;
    const chosen = chapter.blocks.filter(
      (b) =>
        commentable(b) &&
        isMoment(cast.seed, { id: b.id, text: paragraphText(b) }, cast.density),
    );
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = (e.target as HTMLElement).dataset.blockId!;
          if (e.isIntersecting) {
            if (!timers.has(id) && !finished.current.has(id))
              timers.set(
                id,
                setTimeout(() => {
                  timers.delete(id);
                  if (!queue.current.includes(id)) queue.current.push(id);
                  pump();
                }, 1500),
              );
          } else {
            clearTimeout(timers.get(id));
            timers.delete(id);
          }
        }
      },
      { threshold: 0.6 },
    );
    for (const b of chosen) {
      const el = root.querySelector(`[data-block-id="${CSS.escape(b.id)}"]`);
      if (el) observer.observe(el);
    }
    return () => {
      observer.disconnect();
      for (const t of timers.values()) clearTimeout(t);
    };
  }, [chapter?.id, blockKey, cast?.enabled, cast?.density, cast?.seed, pump]);

  async function post(blockId: string, body: string, parent: Comment | null) {
    if (!client.current || !chapter)
      throw new Error(
        "Comments are unavailable offline until this book has synced.",
      );
    const item = {
      id: newCommentId(),
      bookId,
      blockId,
      chapterId: chapter.id,
      parentId: parent ? parent.parent_id || parent.id : null,
      replyTo: parent ? parent.id : null,
      body: body.trim(),
      created: Date.now(),
    };
    setComments((prev) => mergeComments(prev, [asPending(item)]));
    let saved: Comment | null = null;
    try {
      saved = await postComment(client.current, item);
    } catch (e) {
      if (!readOutbox().some((o) => o.id === item.id)) {
        setComments((prev) => prev.filter((c) => c.id !== item.id));
        throw e;
      }
      setNotice(
        "Saved on this device. It will be sent when the connection returns.",
      );
      return;
    }
    if (!saved) return;
    setComments((prev) => mergeComments(prev, [saved!]));
    if (castRef.current?.enabled) respond(blockId, saved.id);
  }

  async function respond(blockId: string, commentId: string) {
    setResponding({ blockId, since: Date.now() });
    const res = await callAi({ action: "reply", commentId });
    setResponding(null);
    if (res.status === "limited")
      setNotice(
        "The AI readers have reached today's limit. Your comment is saved.",
      );
    else if (res.status === "error" || res.status === "unconfigured")
      setNotice(res.message || "The AI readers could not respond.");
    await reload().catch(() => {});
  }

  async function setOptions(patch: { enabled?: boolean; density?: Density }) {
    if (!client.current || !cast) return;
    const { data, error } = await client.current.rpc("readmd_ai_set_options", {
      p_book_id: bookId,
      p_enabled: patch.enabled ?? null,
      p_density: patch.density ?? null,
    });
    if (error) throw new Error(error.message);
    const row = (data as Cast[])[0];
    if (row) {
      setCast({ ...cast, enabled: row.enabled, density: row.density });
      if (row.enabled) stopped.current = stopped.current === "day" ? "day" : "";
    }
  }

  return {
    available: !!cast,
    cast,
    comments,
    counts: countByBlock(comments),
    responding,
    notice,
    clearNotice: () => setNotice(""),
    post,
    setOptions,
    reload,
  };
}

export type ParagraphComments = ReturnType<typeof useParagraphComments>;

export function CommentCount({
  count,
  onOpen,
}: {
  count: number;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className={"comment-count" + (count ? "" : " empty")}
      aria-label={
        count
          ? `${count} ${count === 1 ? "comment" : "comments"}`
          : "Comment on this paragraph"
      }
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
    >
      {count ? count : "+"}
    </button>
  );
}

const firstUseKey = "readmd:ai-readers-note";

export function CommentsDialog({
  block,
  state,
  onClose,
}: {
  block: Block;
  state: ParagraphComments;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [firstUse, setFirstUse] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const thread = state.comments.filter((c) => c.block_id === block.id);
  const groups = groupThread(thread);
  const byId = new Map(thread.map((c) => [c.id, c]));
  const profiles = new Map(
    (state.cast?.profiles || []).map((p) => [p.id, p.name]),
  );
  const nameOf = (c: Comment) =>
    c.author === "user" ? "You" : profiles.get(c.profile_id || "") || "Reader";
  const excerpt = paragraphText(block);

  useEffect(() => {
    try {
      if (state.cast?.enabled && !localStorage.getItem(firstUseKey)) {
        setFirstUse(true);
        localStorage.setItem(firstUseKey, "1");
      }
    } catch {}
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body || saving) return;
    setSaving(true);
    setError("");
    try {
      setDraft("");
      setReplyTo(null);
      await state.post(block.id, body, replyTo);
    } catch (err) {
      setDraft(body);
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const item = (c: Comment) => {
    const addressed =
      c.reply_to && c.reply_to !== c.parent_id ? byId.get(c.reply_to) : null;
    return (
      <article
        className={"comment" + (c.author === "user" ? " mine" : "")}
        key={c.id}
      >
        <header>
          <span className="comment-name">{nameOf(c)}</span>
          {c.author === "ai" ? (
            <span className="comment-tag">AI reader</span>
          ) : null}
          {addressed ? (
            <span className="comment-to">to {nameOf(addressed)}</span>
          ) : null}
          {c.pending ? <span className="comment-tag">Sending…</span> : null}
        </header>
        <p>{c.body}</p>
        {!c.pending ? (
          <button
            type="button"
            className="comment-reply"
            aria-label={`Reply to ${nameOf(c)}`}
            onClick={() => {
              setReplyTo(c);
              input.current?.focus();
            }}
          >
            Reply
          </button>
        ) : null}
      </article>
    );
  };

  return (
    <Dialog title="Comments" onClose={onClose} className="comments-dialog">
      <blockquote className="comment-excerpt">
        {excerpt.length > 220 ? excerpt.slice(0, 217) + "…" : excerpt}
      </blockquote>
      {firstUse ? (
        <p className="muted comment-note">
          AI readers send nearby passages and comments to Google Gemini to write
          their replies. You can pause them in Reading settings.
        </p>
      ) : null}
      <div className="comment-thread">
        {groups.length ? (
          <ol className="comment-list">
            {groups.map((g) => (
              <li key={g.root.id}>
                {item(g.root)}
                {g.replies.length ? (
                  <ol className="comment-replies">
                    {g.replies.map((r) => (
                      <li key={r.id}>{item(r)}</li>
                    ))}
                  </ol>
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted comment-empty">
            No comments on this paragraph yet.
          </p>
        )}
        <p className="muted comment-status" role="status">
          {state.responding?.blockId === block.id
            ? "Readers are responding…"
            : state.notice}
        </p>
      </div>
      <form className="comment-composer" onSubmit={submit}>
        {replyTo ? (
          <div className="comment-replying">
            <span>Replying to {nameOf(replyTo)}</span>
            <button type="button" onClick={() => setReplyTo(null)}>
              Cancel
            </button>
          </div>
        ) : null}
        <label className="sr-only" htmlFor="comment-input">
          {replyTo ? `Reply to ${nameOf(replyTo)}` : "Write a comment"}
        </label>
        <textarea
          id="comment-input"
          ref={input}
          className="field"
          rows={2}
          maxLength={2000}
          placeholder={
            replyTo ? "Write a reply" : "Share a thought about this paragraph"
          }
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(e);
          }}
        />
        {error ? (
          <p className="message error" role="alert">
            {error}
          </p>
        ) : null}
        <button className="button primary" disabled={!draft.trim() || saving}>
          {saving ? "Posting…" : "Post"}
        </button>
      </form>
    </Dialog>
  );
}

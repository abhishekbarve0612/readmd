"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  copyLocalBooks,
  openAppRepository,
  serverSyncSnapshot,
  signIn,
  signOut,
  startSync,
  subscribeSync,
  syncConfigured,
  syncNow,
  syncSnapshot,
} from "../lib/cloud";
import { Dialog } from "./dialog";
import { readerOnly } from "../lib/app-mode";
export function SyncControls() {
  const state = useSyncExternalStore(
    subscribeSync,
    syncSnapshot,
    serverSyncSnapshot,
  );
  const [open, setOpen] = useState(false),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [copy, setCopy] = useState(!readerOnly()),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    let stop: (() => void) | undefined,
      stopped = false;
    openAppRepository()
      .then(() => {
        if (!stopped) stop = startSync();
      })
      .catch((e) => setError(e.message));
    return () => {
      stopped = true;
      stop?.();
    };
  }, []);
  if (!syncConfigured)
    return readerOnly() ? (
      <p className="message">The library connection is not configured yet.</p>
    ) : null;
  if (readerOnly())
    return (
      <div className="sync-account">
        <button
          className="button ghost sync-trigger"
          disabled={state.mode === "syncing"}
          onClick={() => void syncNow()}
        >
          {state.mode === "syncing" ? "Syncing…" : "Refresh library"}
        </button>
        <p
          className={state.message ? "message error" : "muted"}
          role={state.message ? "alert" : "status"}
        >
          {state.message ||
            (state.pending
              ? "Saving your reading place…"
              : "Your library, progress, and bookmarks sync automatically.")}
        </p>
      </div>
    );
  const signedIn = Boolean(state.email),
    label =
      state.mode === "syncing"
        ? "Syncing…"
        : state.mode === "error"
          ? "Sync needs attention"
          : signedIn
            ? state.pending
              ? "Changes waiting"
              : "Synced"
            : "Sign in to sync";
  async function action(fn: () => Promise<unknown>) {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPassword("");
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="button ghost sync-trigger"
        onClick={() => setOpen(true)}
      >
        {label}
      </button>
      {state.notice ? (
        <p className="sync-notice" role="status">
          {state.notice}
        </p>
      ) : null}
      {open ? (
        <Dialog
          title="Your library, on every device"
          onClose={() => {
            setOpen(false);
            setPassword("");
          }}
        >
          <p className="muted">
            Books, reading progress, bookmarks, and chapter edits stay together.
            Downloaded books remain available offline.
          </p>
          {error || state.message ? (
            <p id="sync-error" className="message error" role="alert">
              {error || state.message}
            </p>
          ) : null}
          {signedIn ? (
            <div className="sync-account">
              <p>
                Signed in as <strong>{state.email}</strong>.
              </p>
              <p role="status">
                {state.mode === "syncing"
                  ? "Syncing your library…"
                  : state.mode === "error"
                    ? "Your changes are saved here. Try again when the connection is ready."
                    : state.pending
                      ? "Some changes are waiting to sync."
                      : "Your library is up to date."}
              </p>
              <div className="actions">
                <button
                  className="button primary"
                  disabled={busy || state.mode === "syncing"}
                  onClick={() => action(syncNow)}
                >
                  Sync now
                </button>
                {!readerOnly() ? (
                  <button
                    className="button"
                    disabled={busy}
                    onClick={() =>
                      action(async () => {
                        const count = await copyLocalBooks();
                        await syncNow();
                        if (count)
                          window.dispatchEvent(
                            new Event("readmd:cloud-change"),
                          );
                      })
                    }
                  >
                    Copy local books
                  </button>
                ) : null}
              </div>
              <p className="muted">
                Signing out keeps this account’s downloads and pending changes
                on this browser, separate from other accounts.
              </p>
              <button
                className="button"
                disabled={busy}
                onClick={() => action(signOut)}
              >
                Sign out on this device
              </button>
            </div>
          ) : (
            <form
              className="sync-form"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                const invalid =
                  e.currentTarget.querySelector<HTMLInputElement>(
                    "input:invalid",
                  );
                if (invalid) {
                  setError(
                    invalid.name === "email"
                      ? "Enter a valid email address."
                      : "Enter your password.",
                  );
                  invalid.focus();
                  return;
                }
                void action(() => signIn(email.trim(), password, copy));
              }}
            >
              <label>
                Email
                <input
                  type="email"
                  name="email"
                  autoComplete="username"
                  aria-describedby={error ? "sync-error" : undefined}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  disabled={busy}
                />
              </label>
              <label>
                Password
                <input
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  aria-describedby={error ? "sync-error" : undefined}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  disabled={busy}
                />
              </label>
              {!readerOnly() ? (
                <label className="sync-checkbox">
                  <input
                    type="checkbox"
                    checked={copy}
                    onChange={(e) => setCopy(e.target.checked)}
                    disabled={busy}
                  />
                  Copy this browser’s local books to my private synced library
                </label>
              ) : null}
              <p className="muted">
                {readerOnly()
                  ? "Use the same account as the local app to read your saved books. Progress and bookmarks sync between devices."
                  : "Original PDF and EPUB files stay on your computer. Use the account set up for your private library."}
              </p>
              <button
                type="submit"
                className="button primary full"
                disabled={busy}
              >
                {busy ? "Connecting…" : "Sign in and sync"}
              </button>
            </form>
          )}
        </Dialog>
      ) : null}
    </>
  );
}

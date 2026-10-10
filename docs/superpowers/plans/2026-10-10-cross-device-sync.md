# Cross-device sync implementation plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan inline, preserving the current staged original-reader changes.

**Goal:** Synchronize converted books, corrected chapters, reading position, and bookmarks through the user's separate Supabase project while retaining offline reading.

**Architecture:** Account-scoped IndexedDB repositories keep local data and durable pending changes. Immutable reading bundles live in private Storage; Postgres compare-and-set functions publish content and state revisions independently. An optional shared sync controller connects library and reader saves to the provider.

**Tech stack:** Next.js/React, IndexedDB/idb, official Supabase JavaScript client, Vitest/fake-indexeddb, local PGlite for policy/function checks.

**Spec:** docs/superpowers/specs/2026-10-10-cross-device-sync-design.md

## Global constraints

- Keep original reader configuration/tables/source unchanged; no cloud originals or conversion execution.
- Use the supplied public connection settings only; no admin credential is required by the app.
- Account caches and pending work never cross account boundaries; local saves remain atomic and usable offline.
- Preserve both versions of concurrent chapter changes as separately named books and explain this in sync status.
- Keep work in this authorized checkout, uncommitted, to preserve pre-existing staged changes.
- Hosted UI generation previously rejected for unauthorized third-party charges; reuse the existing Dialog/buttons/tokens without another hosted request.

## Review focus

- Local save while an upload is running must remain queued.
- Expired/offline authentication must not switch a reader into another account's cache.
- Cloud deletion must not resurrect from an old offline cache.
- Reading position updates must not clear a bookmark set on another device.
- A failed or racing metadata write must not publish a missing file or overwrite newer chapter edits.

## Task 1: Durable repository and bundle decoding

Files: repository.ts, new sync-store.ts and sync-store.test.ts.

- [x] Add failing tests for account isolation, atomic pending changes, remote application without echo, acknowledgements racing local saves, and bundle decode without cached-version substitution.
- [x] Observe failures, then migrate databases to version 2 with a sync metadata store. Add explicit optional tracking and transactional local writes; export pure readBundle.
- [x] Verify existing repository tests and new focused tests.

## Task 2: Cloud protocol and synchronization

Files: new sync-engine.ts, sync-engine.test.ts, supabase-sync.ts, cloud.ts.

Interfaces: syncOnce(repository, provider) returns notices; provider exposes listBooks/listStates, download/upload, saveBook(expectedRevision), saveState(expectedRevision). Repository sync metadata carries dirty operation tokens and independent content/state revisions.

- [x] Write two-device failing tests covering initial transfer, offline retry, progress/bookmark independence, concurrent chapter edits, deletion, upload failure, and concurrent local saves.
- [x] Implement serial runs, immutable uploads, conditional publication, safe remote application, conflict copies, and account session selection.
- [x] Verify engine tests and adapter error/configuration handling.

## Task 3: SQL migration and policy checks

Files: supabase/002_readmd_books_sync.sql, new sync-sql.test.ts.

- [x] Test absent schema, owner access, anonymous/cross-account denial, optimistic concurrency, storage object immutability, and deletion tombstones in local Postgres.
- [x] Implement tables, private bucket, policies, and narrowly granted compare-and-set RPCs.
- [x] Provide the concrete migration to the user; public keys cannot execute administrative SQL.

## Task 4: Reader integration and setup

Files: library.tsx, reader.tsx, new sync-controls.tsx, globals.css, usage/design/interaction docs, environment example.

- [x] Connect the active account repository to library/reader, with deliberate adoption of existing local books on sign-in.
- [x] Add sign-in, sync status/retry, local-library copying, sign-out, and clearly scoped removal using shared controls.
- [x] Keep remote pulls from resetting an active reading session; explicitly refresh content when returning to the library.
- [x] Run all web tests, typecheck, production build, and applicable local integration checks. Record provider setup and user-reported sign-in; leave device-to-device verification explicitly pending.

## Execution ledger

Configuration saved in ignored apps/web/.env.local. The initial read-only probe found the schema absent (PGRST205). After the user ran the complete migration, both readmd_books and readmd_reading_state returned 200 with no anonymously visible rows. The user subsequently reported successful sign-in. Device-to-device transfer has not yet been confirmed.

All four implementation tasks are complete. Fresh verification: 48 web tests across 10 files, 32 Python tests, typecheck, production build, and strict static UI audit (zero findings). Python retains one upstream Starlette/httpx deprecation warning. The development server was restarted after building; existing runtime books and originals were preserved.

Independent review led to transaction guards against stale reader edits and deleted-book resurrection, tombstone-aware local adoption, per-field bookmark acknowledgements, account-switch reloads, pinned session tokens, and rejection of stale remote revisions. The focused regression cases were observed failing before their fixes and then passing. Adapter tests use the actual Supabase SDK with a controlled transport; SQL tests execute the migration in local PostgreSQL and check owner isolation, write restrictions, revision checks, and immutable private storage policies.

Live browser automation remains blocked by the browser URL policy recorded during the earlier PDF investigation. No alternate browser surface was used. User-reported sign-in and direct anonymous schema checks do not establish successful signed-in book transfer; the remaining manual check is opening a synchronized book and progress on the phone using the same account.

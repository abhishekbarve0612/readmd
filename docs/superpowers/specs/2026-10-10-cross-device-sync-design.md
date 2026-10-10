# Supabase sync for the Next.js book reader

Status: implemented and locally verified. User supplied connection settings, ran the migration, and reported successful sign-in. Live device-to-device transfer verification remains pending.

## Intended outcome

The same personal library, reading position, bookmark, and corrected chapter structure should be available in the computer and phone browsers. Existing local books remain usable offline. PDF/EPUB extraction continues on the computer; reading a synchronized book does not require running extraction again. A separate Supabase project is used, independently of the original Markdown reader's configuration and tables.

## Scope and defaults

- Sync converted book content, chapter names/splits/merges, position, and bookmark.
- Retain original PDFs/EPUBs on the converter computer; do not upload originals by default.
- Keep font, size, theme, and reading width local to each device.
- Use explicit sign-in and show connection, pending changes, and retry states.
- Keep local-only use functional when configuration is absent or the service is unreachable.
- Scope cached cloud libraries and pending changes to the signed-in account. Signing out must not expose one account's cached books to another account or upload them to that other account.
- Do not alter `config.js`, `sync.js`, or `public.readmd_docs` from the original reader.

## Connection and identity

Use `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in `apps/web/.env.local`; accept a legacy anon key as the publishable-key value. The browser uses Supabase Auth sessions and owner-restricted database/storage policies. The application needs no service-role key or database password.

For the initial personal version, sign in with email/password to an account the owner provisions in the Supabase dashboard. Do not add public account registration. Keep passwords out of repository files and chat. The user's actual project and Auth configuration must be checked before live verification.

## Data layout

Use a private `readmd-books` Storage bucket for immutable, compressed reading bundles. Each object path is `<user-id>/<book-id>/<content-hash>.readmd.zip`. Upload book content once, then upload a new immutable object only when chapter content or structure changes. A scrolling event never uploads a book file.

Use `readmd_books` metadata rows keyed by `(user_id, book_id)`, containing the validated manifest, content hash, object path, monotonically increasing content revision, server update time, and optional deletion time. Use `readmd_reading_state` rows keyed by the same pair for paragraph anchors and bookmark state, with independent revisions. Index owner and change ordering. The first personal version scans paginated metadata and downloads only changed content revisions.

Owner predicates are enforced by Row Level Security for every operation. Storage policies verify the account prefix and bucket. The bucket remains private, including downloads. No anonymous access to book records or objects is needed.

## Local persistence and synchronization

Extend the browser repository with account-scoped sync metadata and a durable outbox. Save the local edit and its pending operation in one IndexedDB transaction. Failed network calls must never undo a successful local save. Adopt a local-only book into the selected account deliberately when enabling sync; preserve its chapter/block identifiers so bookmarks remain meaningful.

Sync on sign-in, initial load, reconnect, return to the tab, explicit retry, and after debounced local changes. Serialize overlapping runs. Batch progress updates; avoid Realtime subscriptions for the first personal version. Keep reading responsive while network work proceeds.

For each run, pull remote revisions before publishing pending local changes. Download and validate changed bundles before replacing local content. Upload an immutable bundle first, then publish its metadata reference using an atomic compare-and-set against the last observed revision. A failed metadata publication must leave the previous cloud book readable. Never acknowledge an outbox entry if the local operation changed during the upload.

Use server revision checks rather than trusting device clocks. A clean local copy can adopt a newer remote version. If both devices edit the chapter structure from the same base revision, preserve the local version as a clearly named conflict-copy book and adopt the cloud version for the original ID; show a persistent notice and do not silently overwrite either version. Remap reading anchors by stable block identifiers after a chapter split or merge, and fall back safely if an anchor is unavailable. Reading-position and bookmark changes must not replace chapter content; preserve an explicit bookmark removal as a change.

Propagate removal using tombstones. An offline device must not recreate a deleted cloud book merely because its cache still contains the old version. The initial removal action clearly deletes the synchronized library item on all devices; a separate remove-download-only action is deferred. Storage cleanup can be deferred; do not eagerly delete a bundle referenced by an outstanding or conflicting revision.

## Integration points

- `apps/web/src/lib/repository.ts`: transactional outbox, account-scoped caches, remote application without echoing a local change.
- New sync modules: provider connection, Supabase adapter, synchronization engine, revision/conflict handling.
- Library: sign-in/sync controls, remote book discovery, download/open, conflict and failure messages.
- Reader: existing position/bookmark/structure saves queue changes; apply pulled content without resetting the active reading session unexpectedly.
- New Supabase migration: tables, indexes, compare-and-set operations, private bucket, owner policies, explicit grants.
- Usage documentation and an environment example: local configuration, SQL installation, account provisioning, and device setup.

## Verification before completion

Cover two independent repositories representing two devices: initial book upload/download, no duplicate uploads on scroll, position and bookmark changes, reconnect after offline edits, reload with queued work, interrupted upload, expired sessions, revision races, concurrent chapter edits, tombstone propagation, invalid bundle rejection, and account switching.

Verify database and storage allow owner access and deny anonymous/cross-account access against the configured project or an isolated local Supabase instance. Then check real sign-in and book/progress transfer between separate browser contexts. Mocked network checks alone do not establish that the live Supabase policies and Auth configuration work.

The phone still needs a reachable frontend URL. Supabase sync does not host the Next.js interface or expose the Python converter. Existing LAN access can be used first; a separate HTTPS frontend deployment can be handled later. Reliable service-worker offline reload on the phone requires HTTPS.

## Documentation checked

- [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys)
- [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Private storage buckets](https://supabase.com/docs/guides/storage/buckets/fundamentals)
- [Storage access control](https://supabase.com/docs/guides/storage/security/access-control)
- [Password authentication](https://supabase.com/docs/guides/auth/passwords)

## Single-user hosted reading amendment

The user subsequently chose no sign-in and automatic shared reading state, superseding account selection for the hosted reader. Migration 003 designates the sole existing library owner. Anonymous readers can fetch that library’s metadata/current bundles and use a revision-checked, validated shared-state RPC for the same owner’s active books. Anyone with site access can read and update the shared progress/bookmark. Hosted readers use a dedicated shared cache and a session-free SDK client; no password or privileged key is embedded. Content publication and local conversion remain owner operations using the already saved local connection. This migration must be applied in the Supabase SQL Editor before live verification.

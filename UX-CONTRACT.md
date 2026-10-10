# Reader interaction contract

Canonical owners: `apps/web/src/components/dialog.tsx` for modal focus/Escape/return; `globals.css` for controls, colors, scrollbars, and focus; `library.tsx` for import lifecycle/recovery; `reader.tsx` for chapter navigation/settings; `repository.ts` for atomic browser writes; `anchors.ts` for reading state. Visual intent is in DESIGN.md.

Library→book contents→reader. Previous/next changes chapters; library return retains reading position. Font/theme/spacing changes retain a block anchor. Manual chapter edits are saved locally and included in exports; signed-in account libraries queue them for cloud synchronization. Native select geometry is intentionally platform-owned. No date inputs or searchable tables are present.

Imports show progress and cancellation. Mixed documents require explicit acceptance of unavailable pages. Failures keep existing books and actionable text. Interrupted jobs can retry. Reading cached content does not require an available converter. Destructive book removal uses an app-owned modal naming the consequence. Export and bundle import do not involve cloud services.

Source originals belong to the local service; imported standalone bundles may not have an original available. Optional account sync synchronizes converted books, paragraph anchors, bookmarks, and chapter corrections. SyncControls owns sign-in/status/retry/sign-out; account-scoped repositories and the sync engine own durable queues, revision conflicts, and tombstones. Keyboard focus is visible, dialogs retain focus, and errors/status are announced. English UI, native publication text, no automatic locale transformation.

| Capability | Canonical owner | Source of truth | Allowed variants | Verification |
| --- | --- | --- | --- | --- |
| Select/Listbox | Native conversion select | Library conversion profiles | Platform-owned popup geometry | Browser import checks |
| Form | Chapter-name field, file input, and SyncControls sign-in | Reader edit/import and sign-in functions | App-owned inline errors; sign-in uses noValidate and focuses the invalid field | Chapter correction/upload tests; static UI audit |
| Scrollbar | globals.css | Runtime semantic tokens | System colors in forced-colors mode | Browser narrow-width checks |
| Toast | Inline live status/message | Library and reader state | Persistent errors, polite status | Browser errors and import feedback |
| CRUD | Library/Reader shared Dialog | Local API and BookRepository | Browser-local edits, service originals | Reader browser suite and API tests |

Sync requirements: `docs/superpowers/specs/2026-10-10-cross-device-sync-design.md` extends the original local-only scope with optional private account sync. Original baseline requirements: `docs/superpowers/specs/2026-10-10-reflow-reader-design.md` defines local-only data, absence of billing/accounts/OCR/sync, and original preservation. The API/storage implementations define published-artifact removal while retaining historical job originals for retry. No legal or payment policy is introduced by this UI.

Deployment capability: Vercel sets NEXT_PUBLIC_READMD_MODE=reader at build time. app-mode.ts owns content-write guards; Library/Reader/SyncControls omit editor actions. The API proxy returns 404 before contacting Python. The repository accepts remote downloads and state saves but rejects local content mutations. Sync skips content publication while retaining reading-state updates. Local mode remains the full editor. The legacy editor is excluded from hosted build assets.

Single-user hosted reading: cloud.ts opens a dedicated shared cache and a session-free SDK client. shared-library.ts reads the designated owner library and uses readmd_save_shared_state for revision-checked progress. Hosted SyncControls has no sign-in form; the local publisher retains its existing owner session and content permissions. Migration 003 grants shared metadata/current bundle access and progress updates, while keeping upload/content mutation restricted.

# Local book reader

Next.js provides the library and reading interface. An independent Python service converts embedded-text PDFs, EPUBs, Markdown, and text into portable book bundles. Conversion runs on your computer, with no required LLMs. Optional Supabase sync transfers converted reading bundles and reading state between devices.

## Setup and launch

Requirements: Node.js 20.9+ (tested on 24.13), Python 3.12+, and [uv](https://docs.astral.sh/uv/).

From this repository:

```sh
uv sync --project services/converter --extra dev --locked --python 3.12
npm --prefix apps/web ci
npm run dev
```

Open <http://localhost:3000>. Use **Add a book** or try the sample. Stop both services with Ctrl+C. The Python API listens only on `127.0.0.1:8000`; Next.js exposes port 3000 and proxies conversion requests. `PORT`, `CONVERTER_PORT`, and `READMD_DATA_DIR` can be set before launching.

For production mode, including offline support:

```sh
npm run build
npm start
```

The build also prepares a copy of the original reader and a bundled original sample book. Frontend builds do not require Python; the converter environment is needed only for local conversion and the combined local launcher.

## Read on a phone

Keep the computer running, connect both devices to the same Wi-Fi, and open `http://<computer-wifi-address>:3000` on the phone. Allow local-network access if your firewall asks. Importing a document uploads it to your computer’s converter. This personal version assumes a trusted local network. Optional library sync has account sign-in, but the local conversion API remains unauthenticated and should not be exposed to the internet.

Font size, typeface, line spacing, reading width, and light/sepia/dark themes are adjustable. Contents and previous/next chapters work locally. A bookmark, reading position, and chapter edits can synchronize through Supabase. The hosted reader uses one shared library and progress automatically, without sign-in; local book management retains its owner connection. Only the active chapter is rendered. Books are cached when opened. Local-only mode keeps edits and progress in that browser. Hosted shared reading syncs automatically; the local publisher uses its saved owner connection. Successful sync makes updates available to your other devices; changes still waiting to sync can be lost if browser storage is cleared.

Offline reload is supported by the production build on secure origins: `localhost` or HTTPS. Ordinary phone LAN HTTP can read while the server runs and stores books locally, but browsers do not permit its offline service worker. Offline availability also depends on browser storage retention. Export important books and edits as backups.

## Conversion and corrections

Standard processing uses PDF text coordinates and fonts, or the EPUB’s publication spine and navigation. It removes recurring PDF page furniture, rejoins wrapped prose, keeps semantic EPUB emphasis/lists/quotes/preformatted text/tables, and conservatively joins clear artificial EPUB line wraps. It never paraphrases the book. PDF typography and complex structures may need manual checking.

Native outlines/navigation and detected headings create chapters. Unstructured content falls back to sections of roughly 4,000 words at block boundaries. Converted EPUBs remain heuristic: chapter edits let you rename, split before the current paragraph, or merge with the next chapter. Edits are saved in this browser and included in its exports. When signed in, they also queue for cloud sync. Reimporting an existing book preserves its cached version and anchors; remove it first if you intentionally want a different revision.

Entirely scanned/image-only PDFs are rejected. Mixed PDFs disclose unavailable page numbers and require **Keep readable pages** before appearing in the library. Cancelling prevents publication; service restarts retain the original and mark unfinished jobs interrupted for retry. Originals are accessible for service-converted books and remain separate from exported reading bundles.

## Standalone converter

No web server is needed:

```sh
services/converter/.venv/bin/python -m readmd_converter convert "/path/to/book.pdf" --output ./books
```

Output contains a `.readmd.zip` bundle and a safely named book folder with `00 - Contents.md` and ordered chapter files. A short book identifier prevents same-title folder collisions. Repeated conversion with the same source/profile/converter version reuses validated output. `--accept-partial` explicitly permits mixed-page output. Exit codes: 0 success, 2 unsupported/invalid, 3 partial acceptance needed, 4 conversion/storage failure, 130 interrupted.

Import a `.readmd.zip` with **Add a book**, even when the converter is unavailable. The ZIP contains `manifest.json`, structured `chapters/*.json`, and `markdown/<book-title-id>/` with a contents index. Browser export includes chapter corrections, but excludes the original, bookmarks, and reading position. The Markdown folder also works with the original readmd interface.

## Existing readmd library

The original app remains at `/legacy/index.html`; its source files and optional sync configuration are unchanged. **Copy old readmd library** copies documents from the same origin into the new browser library without deleting originals. For another origin, open the retained reader there, use its generated **Export local library** bridge, and import the JSON backup here. Legacy scroll percentages cannot map exactly into reflowed chapters; bookmark mapping is best effort. New book data never enters the old sync keys or Supabase path.

## Optional detailed layout processing

This experimental adapter is excluded from the default installation and has not been benchmarked in this environment. Standard prose extraction is the verified default. To evaluate it yourself:

```sh
uv sync --project services/converter --extra dev --extra layout --locked
services/converter/.venv/bin/docling-tools models download --output-dir ./local-models
READMD_LAYOUT_MODELS="$PWD/local-models" npm run dev
```

The installed CLI’s `--help` describes model selection. Model downloads can be large and are a separate explicit setup step. The service shows Detailed layout only when the optional package and model directory exist. OCR, picture descriptions, remote services, and external plugins are disabled. Missing models fail clearly; the app does not silently download them during conversion. See [Docling offline setup](https://docling-project.github.io/docling/usage/advanced_options/).

## Storage and backups

Service uploads, retained originals, SQLite job records, and book artifacts live under ignored `.readmd-data/` by default. Back up that folder for server-side originals/books. Export browser-corrected books separately. Removing a service book deletes its published copy; historical jobs retain their original for recovery. Browser-only imports are removed only from that browser.

See [extraction evaluation](reflow-extraction-evaluation.md), [dependencies](reflow-dependencies.md), and [implementation ledger](implementation-progress.md).

## Optional cross-device sync

Use a separate Supabase project for this Next.js reader. Its tables and private bucket are independent of the original Markdown reader's `readmd_docs` and `config.js`.

1. Run the complete [sync migration](../supabase/002_readmd_books_sync.sql) in the new project's SQL Editor.
2. Copy `apps/web/.env.example` to `apps/web/.env.local`, then enter the project URL and publishable key (a legacy anon key is also accepted). This local file is ignored by Git. Rebuild a production deployment after changing public environment settings.
3. In Supabase → Authentication → Users → Add user, provision your email/password account. Enter its password only in the app. The reader has sign-in rather than public registration; you may disable new signups in Supabase after provisioning your personal account.
4. Open **Sign in to sync** in the library. Leave **Copy this browser's local books** selected to adopt the current local library. Originals remain local. An existing cloud book or tombstone is not replaced by this adoption.
5. For the hosted reader, run `supabase/003_readmd_public_reader.sql` after the local app has synced at least one book. It selects the sole library owner and enables shared reading/progress without sign-in. The phone downloads that library and reading state automatically. Local full-editor browsers use the owner account to manage books. **Sync now** retries pending work; local book reading and saves continue during a connection failure.

Account libraries have separate browser caches. Signing out returns to the local-only library without removing the account's cached downloads or pending work. Account changes in another tab reload the selected library. A cached account opens without waiting for an expired session to refresh offline; signing in again is needed to resume cloud sync.

Book content is stored as immutable compressed reading bundles in a private bucket, capped at 50 MB per bundle. Font/theme/size preferences remain device-local. Progress and bookmarks use small independent state updates; scrolling does not upload the book again. Changes sync after a short pause, on reconnect, on returning to the tab, and periodically while visible. A page closed before a network request completes retains the pending change in IndexedDB for the next visit; background sync while the browser is closed is not promised.

Concurrent chapter edits preserve both versions: the cloud version keeps the original book ID, and the independently edited version becomes a separately named **(conflict copy)**. Progress and bookmarks merge separately; a successfully sent bookmark is not resent by a later queued scroll. If both devices deliberately change the same state field before syncing, the last successful sync of that field wins. Device clocks do not decide content revisions.

Removing a signed-in book removes it from the synchronized library on all devices using a tombstone, while retaining server bundle versions and the computer's original. An offline cache or automatic local-library copy does not recreate a tombstoned ID. Reimporting that book manually is an explicit restoration. Export a backup before intentional removal. There is no separate “remove download only” control in this initial sync interface.

Supabase sync does not host the frontend. The phone still needs the existing LAN URL while the computer is running, or a separately hosted frontend. Reliable phone service-worker offline reload requires HTTPS. Cloud reading does not require the Python converter, which remains local and unavailable on a frontend-only host. Do not expose the current unauthenticated converter proxy to the public internet.

Setup does not require a service-role key or database password. The application uses user sessions, owner policies, and revision-checked database functions. See [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys) and [private storage](https://supabase.com/docs/guides/storage/buckets/fundamentals).

## Vercel frontend deployment

In the Vercel project's Build and Deployment settings, set **Root Directory** to `apps/web`, enable **Include source files outside of the Root Directory in the Build Step**, and use the **Next.js** framework preset. Keep the output directory at the Next.js default. The app's `vercel.json` specifies `npm ci` and `npm run build`. Remove any conflicting project-level install/build/output overrides.

Add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to the deployment's environment variables, then redeploy. Your ignored `.env.local` is intentionally absent from Git and Vercel.

Vercel automatically enables reader-only mode. Run the complete [shared-reader migration](../supabase/003_readmd_public_reader.sql) in the same Supabase project after syncing a book locally. It requires exactly one existing library owner and preserves that selection on reruns. The hosted reader opens that library automatically; no account selection, password, or sign-in is needed to read or sync progress/bookmarks. All reader devices share the same reading state. Anyone who can access the site can read this library and update its progress; content/file writes remain owner-only. Adding/importing/removing books, local-library copying, chapter edits, converter requests, and the legacy editor are unavailable there. Previously queued book-content changes are not published from reader-only mode. Exporting a downloaded book remains available. Python PDF/EPUB conversion and book management stay on your computer: add or edit there, wait for sync, and read the updated book on the hosted frontend. There is no Python deployment to maintain.

To enable the same reader-only mode on another host, set `NEXT_PUBLIC_READMD_MODE=reader` before building. Local development defaults to the full editor. Reader-only mode is an application capability setting; it does not create a separate Supabase read-only role. The existing owner account can edit books through the local app. Its saved session refreshes automatically; do not put account passwords or service-role keys in browser configuration. Shared readers use the publishable key and narrowly scoped database policies/functions, including revision-checked progress writes.

The shipped sample bundle is generated from `docs/sample-book.md`. If the sample text changes, regenerate it locally with `services/converter/.venv/bin/python -m readmd_converter convert docs/sample-book.md --output /tmp/readmd-sample`, copy the resulting `.readmd.zip` to `docs/sample-book.readmd.zip`, and commit both files. Normal builds only copy this small distributable asset.

For AI reader comments, run `supabase/004_readmd_ai_readers.sql` and add the server keys described in [AI reader comments setup](ai-readers-setup.md).

See [Vercel monorepo configuration](https://vercel.com/docs/monorepos/monorepo-faq) for the root-directory source option.

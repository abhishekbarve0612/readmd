# Personal Reflow Reader Implementation Plan

> **SUPERSEDED — DO NOT EXECUTE.** On 2026-10-10 the user clarified that the reader should use a framework such as Next.js and conversion should be an independent local Python/Java component. The revised design selects Next.js plus Python. This browser-only plan is retained as historical context and needs replacement before implementation.

Replacement: [Next.js reader and local Python converter plan](2026-10-10-nextjs-python-reader.md).

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extend readmd with local PDF/EPUB imports, faithful reflow, ordered book sections, durable reading anchors, and Markdown folder export.

**Architecture:** Keep the static app and existing Markdown library. New books use a separate IndexedDB repository, format adapters, a pure normalization layer, and a dedicated reader controller. Extract on-device; verify representative extraction before integrating the full interface.

**Tech Stack:** Native JavaScript modules, PDF.js and its worker, JSZip, existing DOMPurify and Markdown renderer, IndexedDB, service worker, Node 24 built-in test runner, browser interaction tests. No production build tool or backend is required.

**Spec:** `docs/superpowers/specs/2026-10-10-reflow-reader-design.md` (approved by the user on 2026-10-10).

## Global Constraints

- “Cross-device synchronization and OCR are excluded from this version.”
- “AI is optional and is not required in the first implementation.”
- “Images are secondary.”
- “Import and conversion do not upload books or call paid APIs.”
- “Preserve existing Markdown documents, bookmarks, and the user's current uncommitted project changes.”
- “Load one section at a time instead of inserting an entire long book into the page.”
- “If chapter boundaries cannot be established, create neutrally named sections at paragraph boundaries around a target of 4,000 words.”
- Publishing is outside the approved implementation scope. Verify locally; do not deploy automatically.
- The repository already has staged changes to app.js, index.html, style.css, sw.js, sync/config files, and Supabase assets. Record their baseline before editing. Never reset these changes or commit them incidentally. Do not use blanket staging or create implementation commits until pre-existing changes can be excluded safely.

## Review Focus

1. Mixed image/text PDFs: unavailable pages must be disclosed and partial import explicitly accepted (Tasks 1 and 4).
2. Converted EPUBs and duplicate navigation targets: preserve spine order and content exactly once (Task 3).
3. Interrupted imports or quota failure: no incomplete ready books and no lost prior library (Tasks 2 and 4).
4. Rapid navigation or font changes: stale async reads must not replace the selected section; anchors must survive reflow (Task 5).
5. Existing signed-in Markdown users: the old reader still works and new books never enter legacy sync writes (Task 5).

## Files and boundaries

Create `src/books/model.mjs` (shared contracts, IDs, counts), `normalize.mjs` (pure layout cleanup/sectioning), `pdf.mjs` (PDF.js adapter), `epub.mjs` (package/navigation/XHTML adapter), `repository.mjs` (IndexedDB), `importer.mjs` (staging/cancellation), `controller.mjs` (public integration and routing), `library.mjs` (book library/contents UI), `reader.mjs` (section rendering/navigation), `position.mjs` (anchors/progress), `editing.mjs` (section edits), `export.mjs` (Markdown ZIP), and `preferences.mjs` (book reading settings).

Modify `app.js`, `index.html`, `style.css`, and `sw.js` only at integration boundaries. Do not rewrite sync.js or migrate old Markdown content. Add `DESIGN.md` documenting the existing warm-paper palette, serif prose, quiet chrome, and mobile sheets after applying the required UI skills at execution time.

Vendor PDF.js distribution files and JSZip under `vendor/pdfjs/` and `vendor/jszip/`, including licenses and a dependency manifest with exact versions/checksums. Resolve current compatible versions from official releases during Task 1 and pin the library and PDF worker to the same release. Bundle required fonts/CMaps/WASM assets locally; no runtime CDN imports.

Create `package.json` for development checks, with `test` executing `node --test tests/*.test.mjs`; use fake-indexeddb for repository tests, pdf-lib for fixture generation, and linkedom as a development-only DOM adapter for semantic export tests. Browser tests exercise DOM, EPUB parsing, actual PDF workers, IndexedDB persistence, and offline behavior. Use the available Browser plugin workflow; choose a standalone test runner only if its required skill permits the fallback.

## Shared contracts

All public APIs below are exported native modules. JSDoc types live in `model.mjs`:

- `SourceRef`: `{format:'pdf', page:number, rect?:number[]}` or `{format:'epub', resource:string, anchor?:string}`.
- `Block`: `{id:string, kind:'paragraph'|'heading'|'list'|'quote'|'pre'|'table'|'figure', text:string, html:string, source:SourceRef[], headingLevel?:number}`. HTML is an allowed semantic subset; rendering sanitizes again.
- `Section`: `{id:string, title:string, blocks:Block[], words:number}`.
- `Issue`: `{code:string, message:string, pages?:number[], severity:'notice'|'partial'|'unsupported'}`.
- `Extracted`: `{title:string, blocks:Block[], boundaries:{blockId:string,title:string,depth:number}[], issues:Issue[]}`.
- `Book`: `{id:string,title:string,format:'pdf'|'epub',sourceHash:string,importerVersion:string,status:'staging'|'ready',sectionIds:string[],words:number,added:number,issues:Issue[]}`.
- `Anchor`: `{sectionId:string,blockId:string,offset:number}`. Offset is a UTF-16 text offset, clamped to the normalized block's text length.
- `ReadingState`: `{position:Anchor|null,bookmark:Anchor|null,updated:number}`.
- `ImportOptions`: `{signal:AbortSignal,onProgress:({phase:string,completed:number,total:number})=>void,acceptPartial:(issues:Issue[])=>Promise<boolean>,force?:boolean}`.

HTML/text consistency is an invariant: block text equals its rendered semantic text after the documented whitespace normalization. Import IDs are generated once; rename and merge do not change block IDs. No later task creates a separate competing content model.

### Task 1: Validate PDF extraction and conservative normalization

**Files:** Create `model.mjs`, `normalize.mjs`, `pdf.mjs`, the development package/lockfile, pinned vendor assets, `tests/normalize.test.mjs`, `tests/fixtures/generate.mjs`, and `docs/reflow-extraction-evaluation.md`.

**Interfaces:** `extractPdf(bytes:Uint8Array, options:Pick<ImportOptions,'signal'|'onProgress'>):Promise<Extracted>`; `normalizeBlocks(blocks:Block[]):Block[]`; `buildSections(extracted:Extracted, options?:{targetWords:number}):Section[]`; `countWords(text:string):number`; `makeId():string`.

- [ ] Write failing pure tests for wrapped prose, a paragraph crossing pages, recurring top/bottom furniture, and meaningful repeated body text. Assert preserved names/numbers, no duplicated words, stable source references, and preserved list/verse/preformatted boundaries. Assert fallback sections use `Section 01`, `Section 02` and split near 4,000 words only at safe block boundaries.
- [ ] Run `npm test` and confirm these tests fail because the new modules/functions do not exist.
- [ ] Implement the shared model and pure cleanup/sectioning functions. Prefer explicit semantic EPUB boundaries over geometric heuristics. Remove soft hyphens; retain ambiguous visible hyphens. Reject empty blocks as chapter anchors. Combine duplicate boundaries at the same block.
- [ ] Vendor the compatible PDF.js release and implement sequential extraction with worker parsing, cancellation, outline destination-to-block mapping, and page-level source references. Use positions to reconstruct lines, indentation and likely blocks; record difficult-layout issues instead of interleaving columns blindly. Do not render pages during ordinary extraction.
- [ ] Generate fixtures for prose, page furniture/cross-page paragraph, columns, image-only content, and mixed content. In a browser, assert worker extraction completes and an image-only file produces an unsupported issue; a mixed file produces a partial issue identifying the unavailable page. Test damaged/encrypted PDF errors with clear outcomes and no ready import.
- [ ] Run `npm test`; compare the browser output to fixture text and record extraction fidelity, timing, and limitations in the evaluation document. If safe prose reconstruction fails, stop full UI integration, report the concrete failing input, and revise the extractor design. Synthetic fixture results do not establish real-book quality; explicitly record any unavailable real-book coverage.

**Deliverable:** A verified extraction/normalization core and an explicit decision that the browser path is adequate for the supported prose scope.

### Task 2: Add isolated book storage

**Files:** Create `repository.mjs`, `tests/repository.test.mjs`.

**Interfaces:** `openRepository():Promise<Repository>`. Repository methods: `listBooks():Promise<Book[]>`, `findReady(hash:string,version:string):Promise<Book|null>`, `begin(book:Book,original:Blob):Promise<void>`, `saveSections(bookId:string,sections:Section[]):Promise<void>`, `complete(bookId:string,patch:Partial<Book>):Promise<void>`, `getBook(id:string):Promise<Book|null>`, `getSection(bookId:string,sectionId:string):Promise<Section|null>`, `getOriginal(id:string):Promise<Blob|null>`, `getState(id:string):Promise<ReadingState>`, `saveState(id:string,state:ReadingState):Promise<void>`, `editSections(id:string,sections:Section[],state:ReadingState):Promise<void>`, `renameBook(id:string,title:string):Promise<void>`, `removeBook(id:string):Promise<void>`, `listInterrupted():Promise<Book[]>`.

- [ ] Write failing repository tests using fake-indexeddb: staging is excluded from `listBooks`; completion publishes ordered sections; original/state survive reopening; failure to complete leaves a recoverable staging record. Inject a transaction/quota failure and assert a pre-existing ready book remains unchanged. Removing a book removes only its sections/original/state.
- [ ] Run `node --test tests/repository.test.mjs`; confirm failure before implementation.
- [ ] Implement database `readmd-books` with versioned stores for books, sections, originals, and state. Publish ready status only after section writes complete. Apply section edits and relocated state in one transaction. Keep all legacy `readmd:*` localStorage keys untouched.
- [ ] Run the repository tests and verify reopen/persistence in an actual browser. Handle blocked/open failures with an actionable message rather than falling back silently to ephemeral storage.

**Deliverable:** Durable, isolated books with atomic publication and recovery metadata.

### Task 3: Import semantic EPUB content

**Files:** Create `epub.mjs`, `tests/fixtures/epub-fixtures.mjs`; add browser fixture checks and EPUB-specific normalization tests.

**Interfaces:** `extractEpub(bytes:Uint8Array, options:Pick<ImportOptions,'signal'|'onProgress'>):Promise<Extracted>`; consume Task 1's section builder and block contract.

- [ ] Create failing browser cases for EPUB 3 navigation, EPUB 2 NCX, navigation targets sharing a spine file, duplicate targets, and fragmented PDF-converted XHTML. Assert spine content appears once in order, anchor targets map correctly, paragraphs and emphasis survive, and verse/pre/code retain their structure.
- [ ] Verify the checks fail without `extractEpub`.
- [ ] Vendor JSZip and parse the container/package/spine/navigation with DOMParser. Resolve paths relative to their owning resource, decode anchors, and map them to block IDs. Handle missing navigation with headings/fallback sections. Reject malformed packages, encrypted/DRM content, and unsupported fixed-layout/image-only publications clearly.
- [ ] Normalize semantic XHTML to the allowed block markup. Remove scripts, event handlers, fixed dimensions, publisher fonts, and remote assets; preserve figure/caption source references. Do not let hidden decorative publication markup introduce duplicate readable text. Bound decompression by declared entry size/count and report an oversized package clearly; record selected limits from evaluation.
- [ ] Re-run browser checks, including a fixture with script/remote-image content that must neither execute nor trigger external requests. Re-run `npm test` for shared normalization.

**Deliverable:** Ordered, sanitized EPUB sections that preserve existing structure and conservatively repair fragmentation.

### Task 4: Build the cancellable import lifecycle

**Files:** Create `importer.mjs`, `tests/importer.test.mjs`; add import status/partial-acceptance/recovery UI in `index.html` and `library.mjs`.

**Interfaces:** `importBook(file:File,repository:Repository,options:ImportOptions):Promise<{book:Book,reused:boolean}>`; public errors have `code` values `unsupported`, `cancelled`, `partial-declined`, `invalid`, or `storage`. Adapters are injectable in tests.

- [ ] Write failing tests: same hash/version reuses a ready book; forced reimport retains the old book until success; cancellation never publishes ready content; partial issues invoke acceptance and declining never publishes; adapter or storage failure leaves existing books intact. Test cancellation while awaiting partial acceptance.
- [ ] Run `node --test tests/importer.test.mjs` and confirm failure.
- [ ] Implement format identification, SHA-256 hashing, adapter selection, normalization, staging writes, ready publication, and abort checks before each publication. Request persistent storage after a user import where supported; refusal does not prevent use. Release worker resources on success, failure, and cancellation.
- [ ] Add status UI with phase/progress, Cancel, explicit partial-page disclosure with accept/cancel, and interrupted-import retry/remove controls. Retry uses the stored original and a fresh staging record; it does not trust half-written content. Mark recovered stale staging jobs visibly rather than treating them as active.
- [ ] Run import tests and a browser quota-failure/cancellation/reload check. Verify the UI remains responsive while extracting a multi-page fixture.

**Deliverable:** Imports are observable and recoverable, and incomplete books cannot masquerade as ready books.

### Task 5: Integrate book contents and anchored reading

**Files:** Create `controller.mjs`, `library.mjs`, `reader.mjs`, `position.mjs`, `preferences.mjs`, `tests/position.test.mjs`, and `DESIGN.md`; modify `app.js`, `index.html`, and `style.css`.

**Interfaces:** `createBookController({repository,getLegacyPreferences,setLegacyPreferences,onLibraryChanged}):Promise<BookController>` where the preference callbacks read `{size:number,theme:string,font:string}` and apply a partial object of that shape, and `onLibraryChanged():void` requests a library rerender. Controller exposes `importFiles(files:File[]):Promise<Book[]>`, `listLibraryEntries():Promise<Book[]>`, `handleRoute(hash:string):Promise<boolean>`, `leave():Promise<void>`. Position module exposes `captureAnchor(article:HTMLElement,section:Section):Anchor`, `restoreAnchor(article:HTMLElement,anchor:Anchor):void`, `progressFor(sections:Section[],anchor:Anchor):{chapter:number,book:number}`. Preferences module exposes `getBookPreferences():{lineHeight:number,widthRem:number}` and `setBookPreferences(patch:Partial<{lineHeight:number,widthRem:number}>):void`.

- [ ] Apply the required UI design skills before interface implementation, retaining the existing quiet reader direction. Record the accepted typography, spacing, colors, interaction patterns, and mobile behavior in `DESIGN.md`.
- [ ] Write failing pure tests for progress weighting with unequal section lengths, clamped offsets, and missing-anchor fallback to the section start. Add failing browser cases for contents ordering, previous/next, resume after reload, bookmark after font/width changes, stale navigation reads, internal EPUB links, and a legacy Markdown document's bookmark/read/settings flow.
- [ ] Verify the checks fail before integration.
- [ ] Implement separate book reader/contents DOM views and controls to avoid legacy listeners mutating a book. Route books at `#/b/<bookId>` for contents and `#/b/<bookId>/<sectionId>` for reading; preserve `#/d/<id>` and `#/new`. Guard async route reads with a navigation token. Internal EPUB links must navigate normalized anchors rather than inherit the existing external-link target hook.
- [ ] Extend file selection/drop routing for PDF/EPUB without passing binary formats to the old `f.text()` loop. Unsupported file types receive a clear message. Merge book entries into the library with guarded async rendering; preserve the empty state and legacy sync-triggered rerenders. Keep all new book IDs out of the legacy index and sync dirty queue.
- [ ] Render one sanitized section at a time. Capture/restore block text anchors around font/spacing/width changes, debounce reading-state saves, and flush on navigation/visibility changes. Settings default to existing prose styling (line height 1.62, width 38rem); offer line-height choices 1.45/1.62/1.85 and widths 30/38/46rem. Reuse current font/theme/size preferences through the adapter; persist book-specific spacing settings separately.
- [ ] Run `npm test` and browser checks at 375px and desktop widths. At 28px font size, prose must not overflow horizontally. Test keyboard access, focus return from sheets, tap targets, and loading/error announcements. Verify legacy sync writes contain no new book IDs/content when signed-in behavior is simulated.

**Deliverable:** A usable local book reader integrated with the current library without breaking Markdown.

### Task 6: Add section correction and source access

**Files:** Create `editing.mjs`, `tests/editing.test.mjs`; modify book contents/reader controls.

**Interfaces:** `renameSection(sections:Section[],id:string,title:string):Section[]`; `splitSection(sections:Section[],id:string,atBlockId:string,state:ReadingState):{sections:Section[],state:ReadingState}`; `mergeSections(sections:Section[],firstId:string,state:ReadingState):{sections:Section[],state:ReadingState}`.

- [ ] Write failing tests: rename preserves IDs/order/state; splitting before a selected nonfirst block moves that block and later blocks to a new section and relocates affected position/bookmark section IDs; merge joins only adjacent sections and preserves block IDs/order; first-block/empty splits and merging the final section fail clearly without modifying input.
- [ ] Run `node --test tests/editing.test.mjs` and confirm failure.
- [ ] Implement immutable section transformations. The first section keeps its ID on merge; anchors in the second adopt the first section's ID. Split creates one new section ID and a neutral editable title. Persist transformed sections and state through the repository transaction.
- [ ] Add rename, split-before-block, merge-with-next, and book-delete controls with clear consequences and minimal reading interruption. Provide source-page labels and download/open-original access; source comparison uses the retained original, not a reconstructed approximation. Warn before deleting an entire book and its local original.
- [ ] Run editing tests and browser checks that reload after corrections and restore anchors correctly.

**Deliverable:** Incorrect automatic section boundaries can be repaired without losing text or reading state.

### Task 7: Export ordered Markdown folders

**Files:** Create `export.mjs`, `tests/export.test.mjs`; modify book actions.

**Interfaces:** `safeFilename(title:string,fallback:string):string`; `buildExportEntries(book:Book,sections:Section[]):{path:string,content:string}[]`; `exportBook(book:Book,sections:Section[]):Promise<Blob>` returning a ZIP Blob.

- [ ] Write failing tests for numbering, duplicate titles, path separators/control characters, heading/emphasis/list preservation, verse/pre/table preservation, and contents links to the exact generated filenames. Assert every readable block appears once and local book URLs become valid export links where possible.
- [ ] Run `node --test tests/export.test.mjs` and confirm failure.
- [ ] Implement allowed-semantic-markup-to-Markdown conversion; preserve complex tables as sanitized HTML if conversion would lose structure. Use numbered collision-safe filenames, `00 - Contents.md`, and a safe book folder. ZIP through the pinned JSZip bundle. Original-file download is a separate action; clearly label Markdown export as the reading version.
- [ ] Run export tests and open/reimport exported chapters in the existing Markdown reader. Confirm browser download creates a valid ZIP with ordered readable files.

**Deliverable:** A portable reading version with correct book/chapter naming and navigation.

### Task 8: Verify offline behavior and complete the application

**Files:** Modify `sw.js`; update dependency manifest and `docs/reflow-extraction-evaluation.md`; add `docs/reflow-reader-usage.md` and browser regression checks.

**Interfaces:** Consume the completed app and importer; no new content or storage APIs.

- [ ] Create a failing offline browser check: load online, await successful worker installation, reload offline, import PDF and EPUB fixtures, navigate sections, and reload again. Assert all required module/worker/font/ZIP requests resolve locally and no book content leaves the origin.
- [ ] Update the service-worker cache version and include all required local modules/dependencies. Distinguish navigation fallbacks from asset requests: missing scripts/workers must not receive index.html. Cache only same-origin app resources needed for offline operation; do not cache optional remote sync/API responses as shell assets. Preserve the old working cache if new installation fails.
- [ ] Run `npm test`, the completed browser regression checks, and the offline check. Verify malformed/encrypted/partial inputs, cancellation, interrupted recovery, storage failures, duplicate import, edited anchors, export, and legacy Markdown in the integrated app.
- [ ] Re-run the representative corpus after integration. Record actual conversion time, tested device/browser, and the largest fixture tested; state any missing physical-phone or real-book verification. Do not present desktop emulation as physical-phone evidence.
- [ ] Document local serving, static-host compatibility, device-local storage, backup/export, supported formats, partial-import behavior, and known complex-layout limitations. Provide the user a working local preview through the app browser panel. Do not publish without a separate request.
- [ ] Before claiming completion, apply verification-before-completion and requesting-code-review. Use the execution method selected at handoff; do not start unrequested parallel implementation agents. Fix material review findings and rerun only affected checks plus necessary integration checks.

**Deliverable:** A locally previewable, tested personal reader with documented limits and no conversion backend or required AI service.

## Self-review and execution handoff

Spec coverage: extraction/cleanup and chapter fallback (1, 3); isolated persistence/source originals (2); import lifecycle and cost constraints (4); mobile reflow/navigation/progress (5); manual correction/source comparison (6); named folder export (7); offline/dependencies/regression evidence (8). All five Review Focus conditions have owning tests above. Shared signatures and property names are defined once and used consistently.

This plan is ready for user review. Recommended execution method: native implementation in this chat, because storage, adapters, and reader integration share a small number of tightly coupled contracts and the user values cost control. A final independent review is still valuable. The alternative is a separate implementer/reviewer agent for each task, with higher context overhead.

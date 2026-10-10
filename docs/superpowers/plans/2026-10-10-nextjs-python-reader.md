# Next.js Reader and Local Python Converter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a personal Next.js reading app backed by an independently usable local Python PDF/EPUB/Markdown converter.

**Architecture:** Python extracts and normalizes documents into validated version-1 book bundles, exposed through a CLI and local FastAPI job service. Next.js proxies service access and renders portable book content; browser-local IndexedDB stores cached books, manual revisions, bookmarks, and reading position. Conversion runs once on the computer; the reader can consume its output independently.

**Tech Stack:** Python 3.12+, pdfplumber/pdfminer, lxml, optional Docling with OCR disabled, FastAPI, SQLite, pytest; Next.js App Router, React, TypeScript, IndexedDB, JSON Schema validation, Markdown rendering, ZIP bundle support, Vitest, and browser verification. Pin compatible stable dependency versions at implementation time against official documentation and commit lockfiles without changing the user's pre-existing staged work.

**Spec:** `docs/superpowers/specs/2026-10-10-reflow-reader-design.md`, revised architecture approved by the user on 2026-10-10. This plan replaces `2026-10-10-reflow-reader.md`.

## Global Constraints

- “Cross-device synchronization and OCR are excluded from this version.”
- “AI is optional and is not required in the first implementation.”
- “Images are secondary.”
- “The CLI and API call the same conversion functions.”
- “Original documents are sent only to the user's local service for conversion, never to a cloud conversion service or paid model API.”
- “Progress/bookmark state is not automatically synchronized.”
- “Preserve existing Markdown documents, bookmarks, and the user's current uncommitted project changes.”
- “Load one section at a time instead of inserting an entire long book into the page.”
- Fallback sections target 4,000 words at safe paragraph/block boundaries and use names “Section 01”, “Section 02”, etc.
- Keep the current root static application available during migration. Do not reset, blanket-stage, or incidentally commit the pre-existing staged app/config/sync/Supabase changes. Record a baseline before implementation and use an isolated checkout only if it preserves that baseline.
- No cloud account work, paid model calls, OCR, automatic deployment, or guaranteed scientific/table-heavy PDF reconstruction.

## Review Focus

1. A mixed PDF has readable and image-only pages: identify unavailable pages and require explicit partial-result acceptance (Tasks 2, 4, 6).
2. EPUB navigation repeats targets or shares one XHTML file: include content once, in spine order, with correct chapter boundaries (Task 2).
3. Cancellation, service restart, disk/quota failure: never publish incomplete books or lose existing ready artifacts (Tasks 3, 4, 5).
4. Reflow or rapid navigation: preserve block anchors and prevent stale section responses from replacing the active section (Tasks 5, 6).
5. Existing Markdown data and optional sync: retain access to the old reader and never send new book content to its sync path (Tasks 5, 6).

## Repository layout and shared interfaces

Create `contracts/book.schema.json` and `contracts/examples/` as the cross-language contract. Python lives under `services/converter/` with `pyproject.toml`, a lockfile, `src/readmd_converter/`, and `tests/`. Next.js lives under `apps/web/` with its own package/lockfile, app routes, components, domain types, tests, public assets, and `DESIGN.md`. Root `scripts/dev.mjs` and a root development package start the local app/service together. Keep runtime uploads, SQLite databases, caches, and generated bundles outside tracked source under an ignored `.readmd-data/` directory configurable through `READMD_DATA_DIR`.

The bundle contract is engine-independent:

- `manifest.json`: `{schemaVersion:1,id,title,source:{format,sha256},converter:{version,profile},chapters:[{id,title,path,words,depth}],words,issues}`.
- `chapters/<id>.json`: `{id,title,blocks:[{id,type,content,source}],words}`.
- `Block.type`: `paragraph|heading|list|quote|pre|table|figure`. `content` is a structured tree with `text`, `em`, `strong`, `link`, `lineBreak`, `heading`, `listItem`, and table nodes as appropriate; do not use arbitrary executable HTML as the interchange format. Node properties and allowed nesting are fixed by the schema in Task 1.
- Source locations: PDF `{format:'pdf',page,rect?}`; EPUB `{format:'epub',resource,anchor?}`; Markdown `{format:'markdown',line}`.
- Issues: `{code,message,severity:'notice'|'partial'|'unsupported',pages?}`. Schema paths and ZIP entries are relative and must not traverse outside the bundle.
- `markdown/` contains `00 - Contents.md` and ordered, collision-safe chapter filenames in a safely named book folder.
- Browser `Anchor`: `{chapterId,blockId,offset}` where offset is a clamped UTF-16 text offset. `ReadingState`: `{position:Anchor|null,bookmark:Anchor|null,updated:number}`.
- Progress events: `{phase,completed,total}`. Conversion profiles: `fast|layout`; default `fast` until the evaluation supports an automatic policy. `layout` is explicitly selectable and reports unavailable local models rather than silently changing engines or calling an API.

Python `convert(source:Path, *, profile:str, progress:Callable, cancelled:Callable[[],bool])->ConversionResult` returns validated manifest/chapters/issues; `write_bundle(result:ConversionResult, destination:Path)->Path` atomically publishes the ZIP. `ConversionResult` and typed errors are defined in `models.py`. CLI and worker use these functions.

The local API binds loopback by default. Next.js server routes proxy to a configured loopback service URL; client code uses only same-origin paths. Define `/api/conversions` POST, `/api/conversions/<id>` GET, `/api/conversions/<id>/cancel` POST, `/api/conversions/<id>/accept` POST, `/api/books` GET, `/api/books/<id>/manifest` GET, `/api/books/<id>/chapters/<chapterId>` GET, `/api/books/<id>/bundle` GET, and `/api/books/<id>/original` GET. Job states are `queued|running|needs_acceptance|ready|failed|cancelled|interrupted`; ready responses include `bookId`, failures include a stable error code and readable message.

### Task 1: Establish the portable book contract

**Files:** Create `contracts/book.schema.json`, `contracts/examples/minimal/manifest.json`, `contracts/examples/minimal/chapters/introduction.json`; Python `models.py`, `bundle.py`, `tests/test_bundle.py`; web `src/lib/book-schema.ts`, `src/lib/book-schema.test.ts`. Setup package metadata only as needed to run these checks.

**Interfaces:** Python `validate_book(manifest:dict, chapters:list[dict])->None`, `write_bundle(...)`; TypeScript `validateBook(manifest:unknown,chapters:unknown[]):Book` throws a typed validation error. `Book`, `Chapter`, `Block`, and content-node types derive from or are checked against the shared schema.

- [ ] Write failing tests in both languages: the minimal book validates; schema version 2, duplicate block/chapter IDs, missing chapter files, invalid source references, unsupported tree nodes, and traversal paths fail. Assert counts/order are consistent and valid emphasis/list structures survive a round trip.
- [ ] Run `python -m pytest tests/test_bundle.py` in the converter project and `npm test -- book-schema` in the web project; verify failure before implementation.
- [ ] Define the schema, typed models, safe ZIP loader/writer, and atomic temporary-file publication. Store paragraph text as structured inline nodes; headings carry a level, lists carry ordered/items, preformatted blocks preserve whitespace, and tables use rows/cells. Reject unsupported schema versions rather than coercing them silently.
- [ ] Run both contract test sets and verify the Python-written fixture validates in TypeScript. Record pinned dependency versions/licenses in `docs/reflow-dependencies.md`.

**Deliverable:** Both sides agree on a portable, independently validated book format.

### Task 2: Implement and evaluate extraction and cleanup

**Files:** Python `extractors/base.py`, `extractors/pdf.py`, `extractors/epub.py`, `extractors/markdown.py`, `extractors/layout.py`, `normalize.py`, `chapters.py`, `pipeline.py`; `tests/test_extractors.py`, `tests/test_normalize.py`, `tests/fixtures/`; `docs/reflow-extraction-evaluation.md`.

**Interfaces:** Each adapter exposes `extract(source:Path,progress:Callable,cancelled:Callable)->ExtractedDocument`; `normalize(document:ExtractedDocument)->ExtractedDocument`; `sectionize(document:ExtractedDocument,target_words:int=4000)->list[Chapter]`; implement shared `convert(...)` from the contract section.

- [ ] Write failing fixtures/tests for prose PDFs, recurring headers/footers, cross-page paragraphs, names/numbers, distinct dialogue/list/verse/code boundaries, EPUB 2/3 navigation, duplicated targets, targets within a shared XHTML file, fragmented converted EPUB, and Markdown input. Assert meaningful tokens are not lost/duplicated, navigation follows source order, and fallback sections split only at safe blocks near 4,000 words.
- [ ] Run `python -m pytest tests/test_extractors.py tests/test_normalize.py` and verify failure.
- [ ] Implement the PDF fast path with pdfplumber/pdfminer positions, fonts and outlines; infer lines, paragraphs and recurring page furniture conservatively. Preserve uncertain hyphens/boundaries. Use explicit layout-region ordering where reliable; flag ambiguous multicolumn pages. Classify image-only/mixed pages using text and page content evidence, not a text-count threshold alone. Return partial issues and reject wholly unsupported documents.
- [ ] Implement EPUB package/spine/nav/NCX parsing with zipfile and lxml: preserve semantic content, normalize resource paths and anchors, deduplicate navigation boundaries, ignore scripts/remote publication assets, and remove fixed layout styling. Reject unsupported fixed-layout/image-only or encrypted publications clearly. Bound archive expansion and validate XML without external entities/network resolution.
- [ ] Implement Markdown conversion into the same semantic nodes. Add the local Docling adapter with OCR and generative enrichment disabled; local model setup is explicit. Benchmark `fast` and `layout` on the same fixtures and any available real documents, recording fidelity, time, memory where measurable, and initial model-download needs.
- [ ] Run the extractor tests and manually compare representative output with originals. If reconstruction is inadequate, fix or narrow the supported case before full reader integration. Keep `fast` as the default unless the evaluation gives a concrete basis for an automatic routing rule. Label synthetic-only or unavailable real-book coverage clearly.

**Deliverable:** Faithful local conversion with known limits and evidence for the selected extraction policy.

### Task 3: Ship the standalone converter CLI

**Files:** Python `cli.py`, `__main__.py`, `export.py`, `tests/test_cli.py`, `tests/test_export.py`; update converter package entry points.

**Interfaces:** `python -m readmd_converter convert INPUT --output DIRECTORY --profile fast|layout [--accept-partial]`; successful output is a `.readmd.zip` file and a safely named readable Markdown folder. Exit codes: 0 success, 2 invalid/unsupported input, 3 partial acceptance required, 4 conversion/storage failure, 130 cancellation. `export_markdown(result:ConversionResult,destination:Path)->list[Path]`.

- [ ] Write failing CLI/export tests: conversion works without either web server; filenames are numbered and collision-safe; unsafe titles cannot escape the output directory; contents links target actual filenames; emphasis/lists/verse/pre/tables retain meaning; output remains unchanged on failed reconversion. A partial document requires `--accept-partial` and lists unavailable pages.
- [ ] Run `python -m pytest tests/test_cli.py tests/test_export.py` and confirm failure.
- [ ] Implement CLI dispatch, readable progress/errors, source hash/profile/version deduplication, Markdown export, and atomic output publication. Retain original documents separately. Preserve complex structures as documented safe Markdown/HTML export where plain Markdown cannot express them faithfully; the JSON bundle stays structured.
- [ ] Run CLI/export tests and convert the corpus through the actual command. Open the Markdown output with the existing readmd renderer and verify the exported ZIP validates through Task 1.

**Deliverable:** A useful converter the user can run independently of the reader.

### Task 4: Expose durable local conversion jobs

**Files:** Python `api.py`, `jobs.py`, `worker.py`, `storage.py`, `tests/test_jobs.py`, `tests/test_api.py`; root `scripts/dev.mjs` and development launch configuration.

**Interfaces:** Implement the API/state machine above. `submit_conversion(source:Path,profile:str)->Job`; `cancel_job(id:str)->Job`; `accept_partial(id:str)->Job`; `recover_jobs()->list[Job]`. SQLite persists jobs, source hashes, profiles, artifact paths, and issue summaries. One child process converts at a time; the service process remains responsive.

- [ ] Write failing tests for progress/state transitions, same-input reuse, bounded concurrency, cancellation during extraction and immediately before publication, explicit partial acceptance, worker crash/restart recovery, missing artifact, malformed/encrypted files, and injected disk-full failures. Assert no failed/cancelled job exposes a ready book and existing bundles remain untouched.
- [ ] Run `python -m pytest tests/test_jobs.py tests/test_api.py` and verify failure.
- [ ] Implement streamed local uploads, worker-process isolation, durable progress, validated atomic publication, list/read/download endpoints, and original access by generated IDs. Cancellation must terminate a stuck extractor process after a bounded grace period and prevent late publication. Restart marks abandoned running jobs interrupted; retry uses the retained original and a new job.
- [ ] Implement explicit `needs_acceptance` handling for partial output: keep artifacts staged until accepted; declining/cancelling removes staging, not unrelated originals/books. Deduplication includes source hash, converter version, and profile. Deleting a conversion/book must operate on stored generated IDs, never arbitrary client paths.
- [ ] Add one-command development startup with clear ports/data directory and clean shutdown of both servers/worker. Run the API tests and manually submit a conversion while polling another job to verify responsiveness.

**Deliverable:** The standalone pipeline is also usable from a browser, with durable jobs and safe publication.

### Task 5: Build the Next.js shell and isolated browser library

**Files:** Web `src/app/layout.tsx`, `page.tsx`, `reader/page.tsx`, `api/[...path]/route.ts`, `src/components/library/`, `src/lib/api.ts`, `repository.ts`, `legacy-import.ts`, their tests, `src/app/globals.css`, `DESIGN.md`; `scripts/prepare-legacy.mjs`.

**Interfaces:** `BookRepository` exposes `list()`, `putBook(book:Book)`, `getBook(id)`, `getChapter(bookId,chapterId)`, `saveState(bookId,state)`, `getState(bookId)`, `saveRevision(bookId,chapters,state)`, `remove(bookId)` as Promises. `importBundle(file:File,repository:BookRepository):Promise<Book>` validates/stages before publication. `importLegacy(storage:Storage,repository:BookRepository):Promise<ImportSummary>` is non-destructive and idempotent. API client methods mirror Task 4's endpoints.

- [ ] Apply the required UI and React/Next.js skills before building UI; keep the current warm-paper/serif/quiet-chrome direction and record it in `DESIGN.md`. Set up App Router routes/components without replacing root legacy files.
- [ ] Write failing repository/proxy tests: malformed or future-version bundles fail without affecting saved books; quota failure publishes no partial book; reopening preserves state; proxy targets only configured loopback service paths and forwards streamed files/download errors correctly. Imported legacy text remains readable and reimport does not duplicate it.
- [ ] Run the focused web tests and confirm failure.
- [ ] Implement IndexedDB staging/publication and the same-origin API proxy. Cache selected server books locally. Browser revisions win over subsequently fetched base chapters until the user explicitly discards them; do not overwrite corrections on refresh. Keep book data/state out of all old `readmd:*` sync keys.
- [ ] Preserve a working `/legacy/index.html` copy generated from the current root app/assets/config during setup/build, with no destructive source moves. Same-origin old localStorage can be copied into new book records while originals remain untouched; map legacy block bookmarks to normalized blocks where unambiguous and report any unmappable bookmark. For a different prior origin, provide a local JSON export/import bridge in the legacy copy; do not imply cross-origin storage is readable.
- [ ] Implement library views for local service books and downloaded/imported books, add-file/bundle import, conversion progress/cancel/partial acceptance, and interrupted-job retry/remove. Describe conversion availability plainly when the local service is unavailable; already cached books remain readable. Run tests and verify legacy reading/sign-in/sync still operate only in the retained legacy app.

**Deliverable:** A framework-based library that preserves access to old documents and connects to local conversion.

### Task 6: Add reflowable chapter reading and corrections

**Files:** Web `src/components/reader/`, `src/lib/anchors.ts`, `progress.ts`, `section-editing.ts`, `preferences.ts`, and their tests; reader/contents routes and styles.

**Interfaces:** `captureAnchor(root:HTMLElement,chapter:Chapter):Anchor`, `restoreAnchor(root:HTMLElement,anchor:Anchor):void`, `readingProgress(book:Book,chapter:Chapter,anchor:Anchor):{chapter:number,book:number}`; `renameChapter(chapters:Chapter[],chapterId:string,title:string):Chapter[]`; `splitChapter(chapters:Chapter[],chapterId:string,beforeBlockId:string,state:ReadingState):{chapters:Chapter[],state:ReadingState}`; `mergeChapters(chapters:Chapter[],chapterId:string,state:ReadingState):{chapters:Chapter[],state:ReadingState}`. Split occurs before a selected nonfirst block; merge joins the selected chapter with its next sibling. Existing block IDs survive both operations.

- [ ] Write failing tests for uneven chapter lengths, heading hierarchy/contents targets, previous/next, EPUB internal links, renamed sections, split/merge anchor relocation, invalid first-block splits/final-chapter merges, and async navigation races. Add browser cases for reload/resume/bookmark after font/spacing/width changes and partial-page disclosure before acceptance.
- [ ] Run focused tests and confirm failure.
- [ ] Implement semantic React rendering from validated content nodes, with one chapter in the DOM. Route the reader using a stable `/reader` shell plus book/chapter query parameters, permitting local-only books. Normalize internal links to chapter/block IDs. Prevent stale requests from changing the current view; save position on navigation/visibility transitions.
- [ ] Implement font family, themes, 14–28px font size, line heights 1.45/1.62/1.85, and reading widths 30/38/46rem. Capture/restore UTF-16 block anchors around reflow. Add contents, progress, bookmark/go-to/clear, previous/next, source references/original access, and rename/split/merge controls. Store corrections per browser; exports include that browser's corrected version.
- [ ] Implement export of the current edited book as a validated bundle and ordered Markdown folder ZIP using the shared contract. Reuse converter export rules in matching TypeScript tests rather than re-running document extraction. Explain that the original is separate from the readable export.
- [ ] Run tests and browser checks at desktop and 375px widths with 28px prose: no horizontal prose scrolling, usable tap targets, keyboard navigation, focus return, and announced import/errors. Check legacy Markdown reads/bookmarks and verify no new book content enters its optional cloud writes.

**Deliverable:** Comfortable chapter-based reading with stable progress, manual structure repair, and portable corrected output.

### Task 7: Verify the integrated app, offline reading, and phone workflow

**Files:** Web `public/sw.js`, offline registration and production asset preparation; integration/browser checks; `docs/reflow-reader-usage.md`; update extraction evaluation and dependency documentation.

**Interfaces:** Consume the completed converter/API/reader; no new content model. Offline support applies to the cached `/reader` shell, cached books, and processed-bundle import on supported secure origins, not remote access to a stopped computer's conversion service.

- [ ] Add failing production-build browser checks: open/cache a book online, go offline, reload the reader shell, navigate cached chapters, import a processed bundle, and resume after another reload. Missing service/API requests must fail clearly while cached reading still works. Verify ordinary LAN HTTP is not advertised as equivalent to secure-origin offline support.
- [ ] Implement versioned same-origin shell/runtime caching that includes required built JS/CSS assets. Never return HTML for missing script/worker requests or cache conversion uploads/job mutations as static assets. Keep the previous valid shell if the new cache installation fails.
- [ ] Run the full Python suite, `npm test`, TypeScript checks, and `npm run build` in the web project. Run integrated browser checks with the actual local service: PDF/EPUB/Markdown conversion, cancellation/restart, partial acceptance, read/resume/corrections, export/reimport, original access, and retained legacy behavior.
- [ ] Verify same-network phone-sized access through the Next.js app to the loopback Python service. If a physical phone is unavailable, state that responsive/browser tests are complete but physical-device connectivity remains unverified. Record actual fixture sizes/timings and real-book coverage; do not claim universal extraction quality.
- [ ] Document one-command startup, independent CLI use, output folder/bundle structure, model setup for the layout profile, same-Wi-Fi phone access, browser-local progress, offline origin requirements, backups, and unsupported inputs. Open a working preview in Codex; do not publish the app.
- [ ] Apply verification-before-completion and requesting-code-review. Use the execution method selected by the user, fix material findings, and rerun affected checks. Preserve all pre-existing staged work in the final diff and report remaining limitations explicitly.

**Deliverable:** A locally running, verified personal reader and independently useful converter, with documented processing and device limits.

## Self-review and handoff

Spec coverage: versioned contract/source metadata (1); PDF/EPUB/Markdown extraction, chapter fallback, and optional local layout models without OCR (2); independent conversion and named Markdown folders (3); durable API/worker/cost control (4); Next.js migration, browser storage, and legacy isolation (5); reflow, anchors, editing, source access, and corrected exports (6); phone, offline, integration evidence, and usage (7). All five Review Focus inputs have owning tests. Both languages use one schema; converter internals do not leak into reader components.

Recommended execution method: implement directly in the current chat, then obtain an independent final review. The tasks share a book contract and job lifecycle, so sequential implementation avoids repeated context setup. Alternative: a fresh implementation/review agent per task, with higher context overhead. User review of this replacement plan and execution-method selection precede implementation.

# Personal PDF and EPUB reflow reader

Date: 2026-10-10
Status: Revised Next.js reader and independent local Python converter architecture approved by the user on 2026-10-10. The previous browser-only implementation plan is superseded. Replacement plan: `../plans/2026-10-10-nextjs-python-reader.md`. Implementation has not started.

## Intended outcome

Extend readmd into a personal browser reader for Markdown, EPUB, and PDFs with usable embedded text. The main outcome is faithful, reflowable prose that is comfortable on a phone: text wraps to the available width and responds to font size and spacing settings. Repair conversion artifacts while preserving content and reading order.

The user explicitly wants book-level organization, named chapters or sections, navigation, low processing cost, and use on a computer or phone. Cross-device synchronization and OCR are excluded from this version. Images are secondary. AI is optional and is not required in the first implementation.

## Recommended approach and alternatives

Build the reader with Next.js, React, and TypeScript, retaining readmd's quiet reading experience. Build document conversion as an independent Python package that runs locally and produces a versioned portable book bundle. A thin local FastAPI service exposes the same converter to the web app; the conversion package must also work through a command-line interface without either web framework.

Use pdfplumber/pdfminer-based positioned text extraction as the initial PDF baseline, direct ZIP/XML/XHTML parsing for EPUB, and a selectable local layout-analysis adapter such as Docling for difficult PDFs. Benchmark both extraction paths on the same representative inputs before fixing the automatic routing policy. Explicitly disable OCR, generative rewriting, image descriptions, and paid APIs. Layout models may consume local CPU/memory and require an initial model download; they are not assumed to be costless or always faster.

Python is selected for its document-processing ecosystem and the ability to swap extraction engines independently of the reader. Java remains possible behind the same output contract, but a second converter implementation is unnecessary in version one. Library choice alone does not guarantee reliable reconstruction: a representative extraction evaluation remains the first implementation milestone.

## Converter/reader contract

The converter accepts PDF, EPUB, or Markdown through a format-adapter interface. Additional formats can be added later without changing reader components, but are not promised in version one.

It emits a `.readmd.zip` bundle containing `manifest.json`, ordered `chapters/<stable-id>.json` files, and a readable `markdown/` folder with numbered chapter files and a contents file. The manifest declares schema version 1, book metadata, source hash/format, converter version and extraction profile, ordered chapter descriptors, counts, and conversion issues. Chapter JSON contains semantic blocks, inline formatting, stable IDs, and source references. Define and validate one JSON Schema shared by Python and TypeScript; unsupported schema versions must fail clearly.

The reader consumes this contract, not PDF coordinates or engine-specific output. It can open a processed bundle without running Python again. Exports retain book/chapter names, while internal IDs remain independent of editable names. Original files remain separately available from local conversion storage; the portable reading bundle need not contain them.

The local API accepts uploads, creates cancellable conversion jobs, returns progress/issues, and provides completed bundles. A single local worker and SQLite job metadata are sufficient initially. Persist originals and completed artifacts on the computer, with atomic publication. Expose service calls through the Next.js server so a phone does not have to connect to a separately configured Python origin. The CLI and API call the same conversion functions.

## Device use and storage

- Run Next.js and the Python service on the computer. A phone on the same network can open the app and use its local conversion/library service while the computer is running. This is access to one local service, not automatic synchronization between device libraries. Do not promise remote access away from that network.
- Reading progress and bookmarks remain browser-local in IndexedDB in version one. Cache downloaded book sections or import a processed bundle into browser storage for reading without repeating conversion.
- Offline reading requires the reader shell and content to be cached on a service-worker-capable secure origin. Verify it on localhost and document that ordinary HTTP over a LAN does not provide the same service-worker capability. Do not claim phone offline support before secure-origin testing.
- Raw PDF/EPUB conversion runs on the computer; importing those originals from a phone requires connectivity to the local service. A processed bundle can be imported without the converter when the reader is available.
- Browser storage can be cleared or evicted; retain completed bundles on the computer and provide export and a persistent-storage request where supported.
- Original documents are sent only to the user's local service for conversion, never to a cloud conversion service or paid model API. The existing optional Markdown synchronization must not receive new PDF/EPUB book content through legacy document paths.
- Preserve existing Markdown documents, bookmarks, and the user's current uncommitted project changes. Avoid a destructive migration of the existing library.

## Book and section model

A book is one library item containing an ordered collection of chapters or sections. Its display title comes from reliable document metadata, then a suitable heading, then the filename. Titles are editable.

Each book has a stable ID, source format and file hash, importer version, ordered section IDs, total word count, and import issues. Sections have stable IDs, editable display titles, ordered blocks, and word counts. Blocks carry stable IDs, content type, inline formatting, and source references. PDF references include page and position where available; EPUB references include spine resource and source anchor.

Stable IDs must not depend on editable titles. Reading position uses section ID, block ID, and an offset within the block, rather than a whole-document scroll percentage. Store an explicit bookmark separately. Font changes and section renaming must preserve both.

The library opens a book's contents or its last reading position. Contents lists sections in order. The reader offers previous/next section navigation, chapter and book progress, and return to contents. On mobile, contents is a sheet or a dedicated view; it does not permanently narrow the text column.

## Extraction and cleanup

### EPUB

Read the package, spine, and navigation documents, including EPUB 2 navigation when present. Preserve spine order and useful XHTML semantics such as paragraphs, headings, lists, quotations, and emphasis. Resolve internal links to normalized block anchors. A spine file is not automatically one chapter: navigation targets and headings determine sections, including multiple targets within one file.

Remove fixed positioning, forced widths, decorative fonts, and inappropriate hard line breaks. Preserve explicit verse and preformatted content. Sanitize imported markup; do not execute publication scripts or fetch remote publication resources automatically. Fixed-layout and image-only EPUBs are outside the guaranteed prose scope and must be reported clearly.

For EPUBs converted poorly from PDFs, apply conservative fragmentation repair to suspicious sections. If original layout information has been lost, retain ambiguous boundaries rather than inventing missing text or confident chapter structure.

### PDF

Extract text items with positions, dimensions, font information, and available outlines or structure. Reconstruct lines and blocks using geometry. Detect repeated top/bottom matter using repetition and location across pages; do not remove text based solely on its content or a single occurrence.

Join line wraps and paragraphs across page boundaries only when multiple signals support it: line spacing, indentation, alignment, punctuation, and typography. Preserve likely lists, dialogue, quotations, poetry, code, and tables. Remove soft hyphens; remove visible end-of-line hyphens only when the split is sufficiently supported. Keep uncertain cases intact.

Initial quality target is prose-oriented, primarily single-column documents. Recognizable columns may be handled, but mixed columns, equations, and complex tables are not guaranteed to reflow correctly. Flag questionable pages instead of silently asserting successful reconstruction. Retain original source access for comparison.

Do not perform OCR. Reject an entirely image-only PDF with a clear explanation. For a mixed document, identify pages without usable text and disclose that their content is unavailable before the user accepts the partial import. Do not silently omit them. Empty pages and pages with little text require cautious classification; text count alone cannot prove a scan.

### Chapter detection

Prefer valid EPUB navigation or PDF outlines mapped to content anchors. Then use existing contents information where it maps reliably and consistent heading patterns. Preserve nested headings where meaningful. Do not count every large heading as a chapter or create duplicate contents entries.

If chapter boundaries cannot be established, create neutrally named sections at paragraph boundaries around a target of 4,000 words. This is a navigation fallback, not an assertion about the author's chapters; do not split protected blocks. Names are “Section 01”, “Section 02”, and so on. Permit renaming sections and manually splitting or merging adjacent sections.

## Reader and export

Reuse the current quiet visual direction and theme/font controls. Add adjustable line spacing and reading width. Render sections as responsive semantic content; original PDF page dimensions must not constrain prose. Horizontal overflow is reserved for content such as tables or code that cannot safely reflow.

Load one section at a time instead of inserting an entire long book into the page. Preserve reliable inline emphasis; added editorial emphasis and prose-to-bullet transformations are deferred. Advanced image extraction and positioning are also deferred. Preserve figure/caption references or a source link so omitted images do not make related text appear complete without context.

Export a book as a ZIP containing a sensibly named folder, an ordered Markdown contents file, and numbered Markdown section files, for example “Book Title/01 - Introduction.md”. Sanitize filename separators and handle duplicate titles. State that this is a readable export, not a lossless source archive. Retain or allow download of the imported original separately.

## Import lifecycle and performance

Show extraction/cleanup progress and allow cancellation. Execute Python conversion in a local worker process with one active conversion initially; the HTTP service must remain responsive. Process pages with bounded memory and concurrency. EPUB decompression also needs bounded resource use. The fast PDF extraction path does not rasterize pages. A selected local layout-analysis engine may render pages internally, but must not perform OCR or generative content enrichment.

Use local job records and temporary output directories; mark a conversion ready only after its validated bundle is published atomically. A cancelled, failed, or interrupted conversion must not appear as a complete book. On reopening, offer removal or retry of interrupted jobs. Browser bundle import also stages records before publication. Catch local disk and browser storage failures and retain existing books.

Use source hashes, converter versions, and extraction profiles to identify repeat imports and avoid accidental duplicate conversion. Reuse a completed result by default; offer an explicit reconversion without deleting the old book until its replacement is saved. Establish processing limits and expected durations from the evaluation rather than inventing them in advance.

## Future AI boundary

Keep extraction, normalization, optional repair, and rendering as separate modules. A later AI repair adapter may work on selected uncertain blocks with limited context and a per-book budget. It must retain originals and validate changes before acceptance. Editorial reading enhancements must be separately reversible. No provider integration, API keys, AI rewriting, vector database, or agent framework is required in version one.

## Validation and acceptance

Before broad implementation, evaluate a small corpus containing a clean EPUB, a fragmented converted EPUB, a prose PDF, a PDF with recurring headers and a cross-page paragraph, a multicolumn example, and an image-only or mixed PDF. Use small synthetic fixtures where real documents are unavailable, and clearly label the remaining real-book validation gap.

Check reading order, missing/duplicated text, paragraph and section boundaries, preserved numbers and names, import time, responsiveness, and memory/storage behavior. Token preservation checks supplement manual comparison; they cannot establish semantic equivalence by themselves.

The first version is acceptable when:

1. Supported books convert locally through both the independent Python CLI and its API without a paid AI/cloud service; the Next.js reader can import their versioned bundles.
2. Prose reflows at narrow phone widths with larger fonts and no horizontal text scrolling.
3. Contents, previous/next navigation, resume, and bookmarks survive reloads and reading-setting changes.
4. Renaming/splitting/merging sections preserves content order and relocates affected reading anchors deterministically.
5. Representative fixtures retain meaningful text except explicitly classified recurring page furniture and documented whitespace/hyphen normalization.
6. Unsupported, partial, encrypted, malformed, cancelled, and storage-failed imports produce understandable outcomes rather than apparently complete books.
7. Previously imported Markdown remains readable and its optional sync behavior does not leak the new local books.
8. Markdown folder export has correct names, ordering, internal contents links, and readable section content.
9. Offline reading and processed-bundle import work after a verified successful cache installation on a supported secure origin; original PDF/EPUB conversion remains a local Python operation.
10. A phone on the same network can submit a conversion and read its result through the Next.js app while the computer service is running. Progress/bookmark state is not automatically synchronized.

## Scope exclusions

OCR, automatic cross-device sync, a new account system, paid model integration, whole-book rewriting, advanced image reconstruction, guaranteed scientific/table-heavy PDF reconstruction, DRM circumvention, and deployment/publishing are excluded. Cross-device manual file export is permitted; automatic state synchronization is not implemented.

## Review handoff

This revised document incorporates the user's explicit request for a framework-based reader and independent local document processing. Replace the superseded browser-only plan with a plan beginning with the shared bundle contract and Python extraction evaluation, then the CLI/API lifecycle, Next.js reader migration, navigation/correction/export, and integration verification. The prior plan must not be executed.

Primary references consulted: https://nextjs.org/docs/app ; https://github.com/jsvine/pdfplumber ; https://github.com/docling-project/docling ; https://fastapi.tiangolo.com/tutorial/request-files/ ; https://www.w3.org/TR/epub-33/ ; https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API

# Extraction evaluation — first implementation

This is a fixture-based evaluation on macOS ARM64, Python 3.12, on 2026-10-10. It establishes supported behavior, not universal PDF fidelity. No personal real-book corpus was provided; physical phone connectivity and Safari/Android-specific behavior are unverified.

## Standard engine timing

One in-process run per original synthetic input, after dependency installation. PDF timings include parsing and normalization; the first PDF includes initial imports. These are tiny fixtures, not long-book throughput estimates. Peak memory was not measured.

| Input | Bytes | Pages | Words | Sections | Conversion seconds |
| --- | ---: | ---: | ---: | ---: | ---: |
| prose.pdf | 2784 | 3 | 38 | 2 | 0.1499 |
| mixed.pdf | 2751 | 3 | 31 | 2 | 0.01 |
| letters.epub | 1368 | — | 17 | 2 | 0.0073 |
| sample-book.md | 3209 | — | 588 | 3 | 0.0425 |

The prose PDF preserves “Mira” and “27 letters,” removes recurring page furniture, rejoins a wrapped sentence across pages, and discovers two chapters. The mixed PDF identifies graphic-only page 2 and requires explicit acceptance. EPUB fixtures verify spine order, duplicate navigation targets within a shared resource, emphasis, line breaks, preformatted text, nested quote/list word boundaries, loose text around child blocks, image alternative-text placeholders, and non-linear footnotes with functioning reader links. Clear artificial EPUB line wraps are joined without rewriting words; dialogue is kept separate. Fallback section tests retain 9,000 words across three safe sections.

CLI tests run without web servers, verify repeat-conversion reuse and portable export, and verify cross-chapter Markdown links target actual anchors. API tests use real isolated worker processes for conversion, partial acceptance, recovery, cancellation, and deduplication, plus injected publication failure. The browser suite imports actual PDF, EPUB, and Markdown fixtures through the local API and exercises the reader, structure corrections, original access, deletion, and export. Production checks verify offline shell reload, chapter navigation, bookmark/resume, and bundle import. Automated accessibility checks supplement keyboard focus/Escape and narrow-width testing; they do not replace screen-reader or physical-device testing.

## Detailed layout adapter

Docling is optional and was not installed or benchmarked. Its extra can bring substantial runtime/model downloads, so it is not the verified default. The adapter requires an explicitly configured pre-downloaded model directory, disables OCR and remote/enrichment services, checks embedded-text availability first, and retains per-page provenance. Missing-package behavior is tested. Full model runtime compatibility, fidelity, latency, and memory remain unverified; keep this profile experimental until tested against your books. The UI exposes it only when package/models are configured.

## Fidelity limits

- Standard PDF support targets embedded-text prose. Multicolumn layouts/tables can be misordered; wide-gap pages are flagged for comparison. Mathematical notation, unusual encodings, footnote ordering, small caps, and all PDF typography are not guaranteed.
- PDF bullets/dialogue remain readable text but are not always promoted into semantic lists/quotes. Uncertain visible hyphens are preserved. Images are represented by references where the EPUB supplies them; PDF image reconstruction is not included.
- Repeated PDF page furniture is inferred from repeated text near page edges. Unusual documents can need manual checking. Native PDF outlines are mapped to page starts, so same-page subchapters may need structure edits.
- EPUB inline formatting is retained, fixed page styling is discarded, and auxiliary spine resources follow the main reading sequence. Highly fragmented PDFs converted into EPUBs still require manual chapter/paragraph judgment. Omitted/invalid local link targets cannot be repaired reliably.
- No OCR: wholly scanned PDFs, DRM/encrypted publications, and fixed-layout EPUBs are unsupported. Mixed PDFs disclose missing pages; accepting them does not recover their content.
- Browser exports exclude originals and per-browser reading state. Markdown contains safe anchor markup for portable chapter links; the structured JSON bundle is the preferred lossless reading format.

Before relying on a long book, compare several representative passages, chapter boundaries, names/numbers, and any flagged pages with its original. Add representative local fixtures before expanding extraction guarantees or choosing the layout engine automatically.

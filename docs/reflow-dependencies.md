# Dependencies and local processing cost

Tested on macOS ARM64 with Python 3.12 and Node.js 24.13.0. `services/converter/uv.lock` pins Python dependencies, including optional extras; `apps/web/package-lock.json` pins the web application. Use locked setup commands in the usage guide.

| Direct component | Purpose | License |
| --- | --- | --- |
| Next.js 16.4.0, React/React DOM 19.3.0 | Framework and reader UI | MIT |
| pdfplumber 0.11.10 / pdfminer.six | Embedded PDF text, fonts, geometry, outlines | MIT |
| lxml 6.1.3 | Local EPUB XML/HTML parsing | BSD-3-Clause |
| markdown-it-py 4.2.0 | Python Markdown parsing | MIT |
| jsonschema 4.26.0 / Ajv | Shared-format validation | MIT |
| FastAPI / Uvicorn / python-multipart | Local API and uploads | MIT / BSD-3-Clause / Apache-2.0 |
| idb | IndexedDB browser cache and transactions | ISC |
| JSZip | Portable bundle import/export | MIT or GPL-3.0-or-later (MIT option) |
| mdast-util-from-markdown, mdast-util-gfm, micromark-extension-gfm | Browser Markdown migration | MIT |
| @noble/hashes | Local SHA-256, including ordinary phone LAN HTTP | MIT |
| Docling (optional, not installed/tested) | Experimental local layout model adapter | MIT code; model weights have separate licenses |
| pytest, ReportLab, Vitest, Playwright, fake-indexeddb, axe-core | Verification and original synthetic fixtures | MIT/BSD/Apache/MPL as stated by each package |

These are practical dependency notes, not a transitive license audit. Installed package metadata and the lockfiles provide exact resolved versions. Keep package/model notices when redistributing. Optional model licenses and model-download size must be checked before enabling Docling.

No LLM SDK or paid processing service is included. Standard conversion costs local CPU, memory, and disk only. The API and standalone CLI reuse validated bundles by source hash, converter version, and profile. One worker limits concurrent memory pressure; browser caching avoids repeated conversion, and only one chapter is rendered at a time. Book transfer initially caches all its chapters for offline navigation, so very large books still require browser storage. Upload/archive limits are 200 MB and 10,000 archive entries.

An optional future LLM pass should operate only on flagged excerpts, cache by input and settings, preserve the source, and require explicit opt-in and a token/cost cap. It is intentionally absent from this first implementation.

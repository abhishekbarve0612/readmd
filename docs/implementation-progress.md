# Implementation ledger — Next.js and Python reader

Plan: docs/superpowers/plans/2026-10-10-nextjs-python-reader.md

Execution: directly in this chat, authorized by the user on 2026-10-10.

Baseline: existing static reader, no tests/package manager. Staged changes captured in /tmp/readmd-staged-baseline.patch. Feature branch codex/reflow-reader created; no existing files reset or staged.

Ruling: use an additive implementation on the feature branch in this checkout rather than copy an incomplete HEAD into a new worktree — the current working tree contains the reader/sync baseline needed by the migration, and user authorization is to implement here. Cost if wrong: less checkout isolation; mitigate by leaving legacy sources untouched and comparing the staged baseline.

Ruling: keep the implementation ledger in docs rather than Git-internal scratch/commit scripts — this environment restricts Git writes and the staged user changes must not enter implementation commits. Cost if wrong: progress is reviewable but not backed by per-task commits.

Preflight: Tasks 1–7 share one JSON Schema; Python emits bundles validated by TypeScript. Tasks 4–6 use one local API and one browser state model. No contradictory signatures found; reader progress requires both manifest counts and the active chapter blocks.

Task 1: in progress. Contract tests written before implementation.

Tasks 1–4: core Python contract/extractors/CLI/API implemented. Contract tests observed missing-module RED, then 8 passed. Extraction/CLI tests observed RED, then full 16 passed. API tests observed RED, then full Python suite 20 passed (one upstream Starlette TestClient deprecation warning). Synthetic PDF/EPUB/Markdown coverage; real-book corpus and optional layout-model evaluation remain outstanding.

Ruling: hosted UI generation was rejected by automatic approval review because third-party charges were not authorized. Retain and extend the approved existing readmd style with local UI work. Cost if wrong: no externally generated visual variants; no cost or data transfer from retry.

Task 5: TypeScript contract/storage/edit/export tests observed missing-module RED. Implementation in progress.


Tasks 1–7: implemented for the supported Standard extraction scope. Next.js library/reader, independent Python CLI, durable local API, portable JSON/Markdown bundles, cached reading, chapter corrections, migration, production offline shell, startup scripts, and usage/evaluation/dependency docs are present. Module layout was consolidated where small adapters and helpers did not need extra files.

Final review: one independent read-only reviewer examined requirements/source. Verified and fixed all four Important findings: production command selection, quote/list paragraph separators, auxiliary EPUB footnotes, and image alternative-text/reference placeholders. Also fixed the Minor export-link finding with actual chapter filenames and stable anchor markup. Declined-review rulings: complex PDF reconstruction/OCR/internet authentication are excluded v1 scope; cached browser revisions intentionally win; layout-model and real-book validation remain explicit evaluation gaps; legacy staged changes were excluded. No unresolved material review finding remains within the supported scope.

Additional observed RED→GREEN cases: reimport preserving anchors; dropped loose EPUB text; fragmented lines; nested quote/list word boundaries; image references; auxiliary footnotes; exported internal links; synchronous browser quota abort; missing server chapter recovery; long source filename extension. The browser caught the shared-contract bundler root and dialog StrictMode lifecycle issues; production offline and reading checks then passed. Accessibility caught two low-contrast decorative spine labels; corrected their colors.

Verification on 2026-10-10: Python 32 tests passed; TypeScript/Vitest 19 tests passed; typecheck and production build passed; production browser suite 8 tests passed, including automated accessibility, 375px/28px reading, PDF/EPUB/Markdown imports, partial acceptance, bookmarks/settings/resume, chapter edits, removal, exports, and offline reload/navigation/import. Static UI audit strict mode: zero findings. Python source and wheel distributions build successfully; extracted wheel converts independently using its packaged shared schema. Locked Python setup verified. One upstream Starlette TestClient/httpx deprecation warning remains.

Original reader/config/sync/vendor/Supabase file hashes and the pre-existing staged binary patch remain byte-identical to the captured baseline. Work remains additive and uncommitted on codex/reflow-reader; no merge, push, or cleanup of user work was requested.

Limits: synthetic corpus only; no physical-phone verification; optional Docling/local models uninstalled and unbenchmarked. Standard complex-column/table-heavy PDF reconstruction is heuristic and flagged. No OCR, LLM calls, cloud synchronization, or internet deployment. Hosted visual generation was rejected by automatic approval review for potential third-party charges; local design follows the existing readmd visual language. Browser-specific offline support requires a secure origin, including localhost, and is enabled in production only.

Final preview: synthetic-only runtime test data moved intact to `/tmp/readmd-implementation-test-data-1791608924268770000` after asserting all job filenames belonged to this session. Fresh default library started.

Real-file follow-up (2026-10-10): investigated the user's 51-page Book of Five Rings PDF. The converter had succeeded and was waiting in `needs_acceptance`, rather than failing. Page 1 is an image-only cover; embedded text from pages 2–51 produced a validated bundle with 16,854 words and seven sections, including the five main chapters. No OCR or LLM used. The original upload and pending result were retained. Library now restores unfinished imports directly after reload and explains that text extraction finished, with PDF readable/total page counts and a clear next step. Five regression checks added; all 24 web unit tests, typecheck, and production build passed. Live-tab inspection was blocked by browser URL policy; no alternate browser surface was used. Verified the PDF and saved conversion directly instead.

Cross-device sync follow-up (2026-10-10): optional Supabase sync is implemented with isolated account caches, transactional pending changes, private immutable reading bundles, revision-checked publication, progress/bookmark updates, conflict copies, and deletion tombstones. The original Markdown reader configuration and tables remain independent. User supplied a separate project, ran the migration, and reported successful sign-in. Direct anonymous checks confirm both new tables are reachable. Fresh verification: 48 web tests, 32 Python tests, typecheck, production build, and strict static UI audit (zero findings). Independent review fixes and remaining live verification are recorded in docs/superpowers/plans/2026-10-10-cross-device-sync.md. No signed-in device-to-device transfer or new rendered browser QA is claimed; browser automation remains blocked by the earlier URL policy. Development services restarted and actual user books/originals retained.

Hosted build follow-up (2026-10-10): reproduced the silent build exit in a fresh checkout: prepare-sample required the ignored computer-specific Python venv. The sample now ships as a validated 6.7 KB bundle, copied by Node. Vercel must target apps/web and include sources outside that directory; deployment settings are in the usage guide. User requested hosted reading with local conversion/editing. Vercel automatically enables reader-only mode, hides management controls, disables converter access and content mutation/publication, and retains account sign-in, progress, bookmarks, settings, and export. Local full-editor behavior remains the default. Regression checks cover clean-checkout assets, hosted controls, converter denial, content-write denial with state saves, and progress-only sync.

Hosted follow-up verification: all 54 web tests pass; typecheck and strict UI audit pass. A new isolated checkout with locked npm dependencies, no Python environment, no local settings, and VERCEL=1 completes the production build. Built homepage artifacts omit import/conversion/legacy links and the generated legacy editor directory is absent. The hosted Vercel deployment itself still requires the project root/source-access and public Supabase settings described in the usage guide. No live hosted deployment or new browser automation is claimed.

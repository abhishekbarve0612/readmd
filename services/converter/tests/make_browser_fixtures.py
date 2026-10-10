"""Generate original synthetic inputs for integrated browser tests."""

import sys
from pathlib import Path
from test_extractors import pdf_fixture, epub_fixture

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
pdf_fixture(out / "prose.pdf")
pdf_fixture(out / "mixed.pdf", mixed=True)
epub_fixture(out / "letters.epub")

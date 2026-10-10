import hashlib
from pathlib import Path
from .models import VERSION, ConversionError, ConversionResult, block_text, word_count
from .extractors.semantic import uid


def sectionize(document, target_words=4000):
    blocks = document.blocks
    explicit = {b["blockId"]: b for b in document.boundaries}
    if not explicit:
        explicit = {
            b["id"]: {"title": block_text(b), "depth": max(0, b.get("level", 1) - 1)}
            for b in blocks
            if b["type"] == "heading" and b.get("level", 1) <= 2
        }
    chapters, current, words = [], [], 0
    title = "Section 01"
    for block in blocks:
        boundary = explicit.get(block["id"])
        should_split = boundary is not None or (not explicit and words >= target_words)
        if current and should_split:
            chapters.append(
                {"id": uid(), "title": title, "blocks": current, "words": words}
            )
            current, words = [], 0
            title = f"Section {len(chapters) + 1:02d}"
        if boundary:
            title = boundary["title"] or title
        current.append(block)
        words += word_count(block_text(block))
    if current:
        chapters.append(
            {"id": uid(), "title": title, "blocks": current, "words": words}
        )
    return chapters


def convert(
    source, *, profile="fast", progress=lambda event: None, cancelled=lambda: False
):
    source = Path(source)
    if cancelled():
        raise ConversionError("Conversion cancelled", "cancelled")
    suffix = source.suffix.lower()
    if suffix == ".pdf":
        if profile == "layout":
            from .extractors.layout import extract
        else:
            from .extractors.pdf import extract
        fmt = "pdf"
    elif suffix == ".epub":
        from .extractors.epub import extract

        fmt = "epub"
    elif suffix in (".md", ".markdown", ".txt"):
        from .extractors.markdown import extract

        fmt = "markdown"
    else:
        raise ConversionError(
            "Choose a PDF, EPUB, Markdown, or text file", "unsupported"
        )
    if profile not in ("fast", "layout"):
        raise ConversionError("Unknown extraction profile")
    try:
        document = extract(source, progress, cancelled)
    except ConversionError:
        raise
    except Exception as exc:
        raise ConversionError("Could not read document: " + str(exc)) from exc
    if cancelled():
        raise ConversionError("Conversion cancelled", "cancelled")
    from .normalize import normalize

    document = normalize(document)
    chapters = sectionize(document)
    if not chapters:
        raise ConversionError("Document contains no readable text", "unsupported")
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    book_id = hashlib.sha256((digest + VERSION + profile).encode()).hexdigest()[:32]
    depths = {b["blockId"]: min(6, b.get("depth", 0)) for b in document.boundaries}
    depths.update(
        {
            b["id"]: min(6, b.get("level", 1) - 1)
            for b in document.blocks
            if b["type"] == "heading" and b["id"] not in depths
        }
    )
    manifest = {
        "schemaVersion": 1,
        "id": book_id,
        "title": document.title or source.stem,
        "source": {"format": fmt, "sha256": digest},
        "converter": {"version": VERSION, "profile": profile},
        "chapters": [
            {
                "id": c["id"],
                "title": c["title"],
                "path": f"chapters/{c['id']}.json",
                "words": c["words"],
                "depth": depths.get(c["blocks"][0]["id"], 0),
            }
            for c in chapters
        ],
        "words": sum(c["words"] for c in chapters),
        "issues": document.issues,
    }
    result = ConversionResult(manifest, chapters)
    from .bundle import validate_book

    validate_book(manifest, chapters)
    return result

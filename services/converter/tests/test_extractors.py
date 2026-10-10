import zipfile
import pytest
from reportlab.pdfgen import canvas
from readmd_converter.pipeline import convert
from readmd_converter.models import ConversionError, block_text


def pdf_fixture(path, mixed=False):
    c = canvas.Canvas(str(path))
    for page in range(1, 4):
        c.setFont("Helvetica", 9)
        c.drawString(60, 810, "A running book header")
        c.drawString(60, 30, str(page))
        if page == 1:
            c.setFont("Helvetica-Bold", 18)
            c.drawString(60, 760, "Chapter 1: Arrival")
            c.setFont("Helvetica", 12)
            c.drawString(60, 710, "Mira carried 27 letters through the narrow")
            c.drawString(60, 694, "street. Nobody knew where she was going.")
            c.drawString(60, 662, "The unfinished thought continued")
        elif page == 2:
            c.setFont("Helvetica", 12)
            if not mixed:
                c.drawString(60, 760, "across the page without losing its words.")
            else:
                c.rect(50, 300, 400, 400, fill=1)
        else:
            c.setFont("Helvetica-Bold", 18)
            c.drawString(60, 760, "Chapter 2: Letters")
            c.setFont("Helvetica", 12)
            c.drawString(60, 710, "There were still 27 letters for Mira.")
        c.showPage()
    c.save()


def epub_fixture(path):
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("mimetype", "application/epub+zip")
        z.writestr(
            "META-INF/container.xml",
            '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
        )
        z.writestr(
            "OPS/book.opf",
            '<package><metadata><title>Letters</title></metadata><manifest><item id="text" href="text.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="text"/></spine></package>',
        )
        z.writestr(
            "OPS/nav.xhtml",
            '<html><body><nav><ol><li><a href="text.xhtml#one">Arrival</a></li><li><a href="text.xhtml#one">Repeated</a></li><li><a href="text.xhtml#two">Letters</a></li></ol></nav></body></html>',
        )
        z.writestr(
            "OPS/text.xhtml",
            '<html><body><h1 id="one">Arrival</h1><p>Mira carried <strong>27 letters</strong>.</p><p>A second paragraph.</p><h1 id="two">Letters</h1><p>The end.</p><script>NEVER RUN THIS</script><pre>  code\n  stays</pre><p class="verse">First line<br/>Second line</p></body></html>',
        )


def test_pdf_wraps_furniture_and_cross_page(tmp_path):
    p = tmp_path / "book.pdf"
    pdf_fixture(p)
    result = convert(p)
    text = "\n".join(block_text(b) for ch in result.chapters for b in ch["blocks"])
    assert "Mira carried 27 letters through the narrow street." in text
    assert "continued across the page without losing its words." in text
    assert "running book header" not in text
    assert [c["title"] for c in result.chapters] == [
        "Chapter 1: Arrival",
        "Chapter 2: Letters",
    ]
    assert text.count("27 letters") == 2


def test_epub_spine_dedup_and_semantics(tmp_path):
    p = tmp_path / "book.epub"
    epub_fixture(p)
    result = convert(p)
    assert [c["title"] for c in result.chapters] == ["Arrival", "Letters"]
    text = "\n".join(block_text(b) for ch in result.chapters for b in ch["blocks"])
    assert text.count("Mira carried") == 1
    assert "NEVER RUN THIS" not in text
    blocks = [b for c in result.chapters for b in c["blocks"]]
    assert any(n["type"] == "strong" for b in blocks for n in b["content"])
    assert any(
        b["type"] == "pre" and block_text(b) == "  code\n  stays" for b in blocks
    )
    assert "First line\nSecond line" in text


def test_markdown_chapters_and_lists(tmp_path):
    p = tmp_path / "notes.md"
    p.write_text("# Notes\n\nHello **Mira**.\n\n## Letters\n\n- One\n- Two\n")
    result = convert(p)
    assert result.manifest["title"] == "Notes"
    assert len(result.chapters) == 2
    assert result.chapters[1]["blocks"][1]["type"] == "list"


def test_image_only_rejected(tmp_path):
    p = tmp_path / "scan.pdf"
    c = canvas.Canvas(str(p))
    c.rect(20, 20, 400, 400, fill=1)
    c.save()
    with pytest.raises(ConversionError) as e:
        convert(p)
    assert e.value.code == "unsupported"


def test_mixed_pdf_discloses_unavailable_page(tmp_path):
    p = tmp_path / "mixed.pdf"
    pdf_fixture(p, mixed=True)
    result = convert(p)
    assert any(
        i["severity"] == "partial" and 2 in i["pages"]
        for i in result.manifest["issues"]
    )


def test_cancellation(tmp_path):
    p = tmp_path / "book.pdf"
    pdf_fixture(p)
    with pytest.raises(ConversionError) as e:
        convert(p, cancelled=lambda: True)
    assert e.value.code == "cancelled"


def test_fallback_sections_do_not_invent_chapters(tmp_path):
    p = tmp_path / "long.md"
    p.write_text("\n\n".join([" ".join(["word"] * 1000)] * 9))
    result = convert(p)
    assert [c["title"] for c in result.chapters] == [
        "Section 01",
        "Section 02",
        "Section 03",
    ]
    assert result.manifest["words"] == 9000


def test_epub_direct_text_and_nested_navigation_are_retained(tmp_path):
    p = tmp_path / "direct.epub"
    epub_fixture(p)
    with zipfile.ZipFile(p, "a") as z:
        # Rewrite into a fresh archive below, avoiding duplicate ZIP members.
        original = {i.filename: z.read(i) for i in z.infolist()}
    original["OPS/text.xhtml"] = (
        b'<html><body><h1 id="one">Arrival</h1><div>Before <em>27 letters</em><p>In the middle.</p>After the paragraph.</div><h2 id="two">Letters</h2><p>The end.</p></body></html>'
    )
    with zipfile.ZipFile(p, "w") as z:
        for name, data in original.items():
            z.writestr(name, data)
    result = convert(p)
    text = "\n".join(block_text(b) for c in result.chapters for b in c["blocks"])
    assert "Before 27 letters" in text
    assert "After the paragraph." in text
    assert text.count("In the middle.") == 1


def test_fragmented_epub_rejoins_clear_line_wraps(tmp_path):
    from readmd_converter.extractors.semantic import from_html
    from readmd_converter.normalize import normalize
    from readmd_converter.models import ExtractedDocument

    blocks, _ = from_html(
        '<p>Mira carried the letters along the narrow</p><p>street and into the garden.</p><p>"Stay here," she said.</p><p>"I will," he replied.</p>',
        {"format": "epub", "resource": "book.xhtml"},
    )
    doc = normalize(ExtractedDocument("Letters", blocks))
    assert len(doc.blocks) == 3
    assert (
        block_text(doc.blocks[0])
        == "Mira carried the letters along the narrow street and into the garden."
    )


def test_layout_profile_fails_clearly_without_optional_install(tmp_path):
    import importlib.util

    if importlib.util.find_spec("docling"):
        pytest.skip("Optional Docling installed")
    p = tmp_path / "book.pdf"
    pdf_fixture(p)
    with pytest.raises(ConversionError, match="not installed") as error:
        convert(p, profile="layout")
    assert error.value.code == "unavailable"


def test_epub_multi_paragraph_quotes_and_lists_keep_word_boundaries():
    from readmd_converter.extractors.semantic import from_html

    blocks, _ = from_html(
        "<blockquote><p>First paragraph.</p><p>Second paragraph.</p></blockquote><ul><li><p>Outer one.</p><p>Outer two.</p><ul><li>Nested three.</li></ul></li></ul>",
        {"format": "epub", "resource": "text.xhtml"},
    )
    text = "\n".join(block_text(b) for b in blocks)
    assert "paragraph.Second" not in text
    assert "one.Outer" not in text
    assert "two.Nested" not in text
    assert all(
        token in text
        for token in ["First paragraph.", "Second paragraph.", "Nested three."]
    )


def test_epub_inline_images_keep_alternative_text():
    from readmd_converter.extractors.semantic import from_html

    blocks, _ = from_html(
        '<p>See this <img alt="important chart" src="chart.png"/> for details.</p><p><img src="photo.png"/></p>',
        {"format": "epub", "resource": "text.xhtml"},
    )
    assert len(blocks) == 2
    assert "important chart" in block_text(blocks[0])
    assert "original document" in block_text(blocks[1])


def test_epub_non_linear_footnotes_are_kept_and_linked(tmp_path):
    p = tmp_path / "footnotes.epub"
    epub_fixture(p)
    with zipfile.ZipFile(p) as z:
        files = {i.filename: z.read(i) for i in z.infolist()}
    files["OPS/book.opf"] = (
        files["OPS/book.opf"]
        .replace(
            b"</manifest>",
            b'<item id="notes" href="notes.xhtml" media-type="application/xhtml+xml"/></manifest>',
        )
        .replace(b"</spine>", b'<itemref idref="notes" linear="no"/></spine>')
    )
    files["OPS/text.xhtml"] = files["OPS/text.xhtml"].replace(
        b"The end.", b'The end. <a href="notes.xhtml#note">Read the note</a>'
    )
    files["OPS/notes.xhtml"] = (
        b'<html><body><h1>Notes</h1><p id="note">The note has 27 important words.</p></body></html>'
    )
    with zipfile.ZipFile(p, "w") as z:
        for name, data in files.items():
            z.writestr(name, data)
    book = convert(p)
    blocks = [b for c in book.chapters for b in c["blocks"]]
    target = next(b for b in blocks if "27 important" in block_text(b))
    links = [n for b in blocks for n in b["content"] if n["type"] == "link"]
    assert any(n["href"] == "#" + target["id"] for n in links)
    assert book.chapters[-1]["title"] == "Notes"

import subprocess
import sys
from readmd_converter.bundle import load_bundle


def test_cli_independent_and_export(tmp_path):
    source = tmp_path / "input.md"
    source.write_text("# My Book\n\nAn important **word**.\n")
    output = tmp_path / "output"
    run = subprocess.run(
        [
            sys.executable,
            "-m",
            "readmd_converter",
            "convert",
            str(source),
            "--output",
            str(output),
        ],
        capture_output=True,
        text=True,
    )
    assert run.returncode == 0, run.stderr
    bundles = list(output.glob("*.readmd.zip"))
    assert len(bundles) == 1
    assert load_bundle(bundles[0]).manifest["title"] == "My Book"
    assert any("**word**" in p.read_text() for p in output.rglob("*.md"))


def test_cli_reuses_cached_conversion_before_extracting(tmp_path, monkeypatch):
    from readmd_converter import cli
    from readmd_converter.models import ConversionError

    source = tmp_path / "input.md"
    source.write_text("# Cached\n\n27 letters.")
    argv = [
        "readmd-convert",
        "convert",
        str(source),
        "--output",
        str(tmp_path / "output"),
    ]
    monkeypatch.setattr(sys, "argv", argv)
    assert cli.main() == 0

    def fail(*args, **kwargs):
        raise ConversionError("Should reuse the cached bundle")

    monkeypatch.setattr(cli, "convert", fail)
    assert cli.main() == 0


def test_markdown_export_links_target_real_chapter_anchors(tmp_path):
    from readmd_converter.pipeline import convert
    from readmd_converter.export import markdown_entries

    source = tmp_path / "book.md"
    source.write_text("# One\n\nFirst.\n\n## Two\n\nSecond.")
    book = convert(source)
    target = book.chapters[1]["blocks"][1]["id"]
    book.chapters[0]["blocks"][1]["content"] = [
        {
            "type": "link",
            "href": "#" + target,
            "children": [{"type": "text", "text": "First."}],
        }
    ]
    entries = markdown_entries(book)
    first = next(v for k, v in entries.items() if k.endswith("01 - One.md"))
    second = next(v for k, v in entries.items() if k.endswith("02 - Two.md"))
    assert "(02%20-%20Two.md#block-" + target + ")" in first
    assert '<a id="block-' + target + '"></a>' in second

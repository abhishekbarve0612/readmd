import copy
import json
import zipfile
import pytest
from readmd_converter.bundle import validate_book, write_bundle, load_bundle
from readmd_converter.models import ConversionResult, ConversionError


def example():
    chapter = {
        "id": "intro",
        "title": "Introduction",
        "words": 2,
        "blocks": [
            {
                "id": "p1",
                "type": "paragraph",
                "content": [{"type": "text", "text": "Hello world"}],
                "source": [{"format": "markdown", "line": 1}],
            }
        ],
    }
    manifest = {
        "schemaVersion": 1,
        "id": "book1",
        "title": "Example",
        "source": {"format": "markdown", "sha256": "a" * 64},
        "converter": {"version": "0.1.0", "profile": "fast"},
        "chapters": [
            {
                "id": "intro",
                "title": "Introduction",
                "path": "chapters/intro.json",
                "words": 2,
                "depth": 0,
            }
        ],
        "words": 2,
        "issues": [],
    }
    return manifest, [chapter]


def test_bundle_round_trip(tmp_path):
    manifest, chapters = example()
    path = write_bundle(
        ConversionResult(manifest, chapters), tmp_path / "book.readmd.zip"
    )
    result = load_bundle(path)
    assert result.manifest == manifest
    assert result.chapters == chapters
    with zipfile.ZipFile(path) as z:
        assert any(p.endswith("01 - Introduction.md") for p in z.namelist())


@pytest.mark.parametrize(
    "mutation", ["version", "duplicate", "path", "count", "node", "missing"]
)
def test_invalid_contract(mutation):
    manifest, chapters = copy.deepcopy(example())
    if mutation == "version":
        manifest["schemaVersion"] = 2
    if mutation == "duplicate":
        chapters[0]["blocks"].append(chapters[0]["blocks"][0])
    if mutation == "path":
        manifest["chapters"][0]["path"] = "../escape.json"
    if mutation == "count":
        manifest["words"] = 999
    if mutation == "node":
        chapters[0]["blocks"][0]["content"] = [{"type": "script", "text": "alert(1)"}]
    if mutation == "missing":
        chapters = []
    with pytest.raises(ConversionError):
        validate_book(manifest, chapters)


def test_reject_archive_traversal(tmp_path):
    path = tmp_path / "bad.zip"
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("../manifest.json", "{}")
    with pytest.raises(ConversionError):
        load_bundle(path)

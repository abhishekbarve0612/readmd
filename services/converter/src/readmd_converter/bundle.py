import json
import os
import tempfile
import zipfile
from pathlib import Path, PurePosixPath
from jsonschema import Draft7Validator
from .models import ConversionError, ConversionResult, block_text, word_count
from .export import markdown_entries

SCHEMA_PATH = Path(__file__).resolve().parents[4] / "contracts/book.schema.json"
if not SCHEMA_PATH.exists():
    SCHEMA_PATH = Path(__file__).with_name("book.schema.json")
SCHEMA = json.loads(SCHEMA_PATH.read_text())
MAX_BUNDLE_BYTES = 200 * 1024 * 1024


def validate_book(manifest, chapters):
    try:
        for kind, values in (("manifest", [manifest]), ("chapter", chapters)):
            validator = Draft7Validator(
                {"$ref": "#/$defs/" + kind, "$defs": SCHEMA["$defs"]}
            )
            for value in values:
                validator.validate(value)
        if len(chapters) != len(manifest["chapters"]):
            raise ValueError("Missing chapter content")
        seen = set()
        for desc, chapter in zip(manifest["chapters"], chapters):
            if (
                desc["id"] != chapter["id"]
                or desc["path"] != f"chapters/{chapter['id']}.json"
            ):
                raise ValueError("Chapter order or path does not match")
            if desc["title"] != chapter["title"]:
                raise ValueError("Chapter title does not match")
            for identifier in [chapter["id"], *(b["id"] for b in chapter["blocks"])]:
                if identifier in seen:
                    raise ValueError("Duplicate chapter or block ID")
                seen.add(identifier)
            count = sum(word_count(block_text(b)) for b in chapter["blocks"])
            if count != chapter["words"] or count != desc["words"]:
                raise ValueError("Chapter word count does not match")
        if sum(c["words"] for c in chapters) != manifest["words"]:
            raise ValueError("Book word count does not match")
    except Exception as exc:
        raise ConversionError(
            "Invalid book bundle: " + str(exc).splitlines()[0]
        ) from exc


def write_bundle(result, destination):
    validate_book(result.manifest, result.chapters)
    destination = Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(dir=destination.parent, suffix=".tmp")
    try:
        with (
            os.fdopen(fd, "wb") as output,
            zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as z,
        ):
            z.writestr("manifest.json", json.dumps(result.manifest, ensure_ascii=False))
            for chapter in result.chapters:
                z.writestr(
                    f"chapters/{chapter['id']}.json",
                    json.dumps(chapter, ensure_ascii=False),
                )
            for path, content in markdown_entries(result).items():
                z.writestr(path, content)
        os.replace(temp, destination)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)
    return destination


def load_bundle(path):
    try:
        with zipfile.ZipFile(path) as z:
            if (
                len(z.infolist()) > 10000
                or sum(i.file_size for i in z.infolist()) > MAX_BUNDLE_BYTES
            ):
                raise ValueError("Bundle is too large")
            names = set()
            for info in z.infolist():
                if info.filename in names:
                    raise ValueError("Duplicate bundle path")
                names.add(info.filename)
                p = PurePosixPath(info.filename)
                if p.is_absolute() or ".." in p.parts or "\\" in info.filename:
                    raise ValueError("Unsafe bundle path")
            manifest = json.loads(z.read("manifest.json"))
            validator = Draft7Validator(
                {"$ref": "#/$defs/manifest", "$defs": SCHEMA["$defs"]}
            )
            validator.validate(manifest)
            chapters = [json.loads(z.read(c["path"])) for c in manifest["chapters"]]
        validate_book(manifest, chapters)
        return ConversionResult(manifest, chapters)
    except ConversionError:
        raise
    except Exception as exc:
        raise ConversionError("Could not open book bundle: " + str(exc)) from exc

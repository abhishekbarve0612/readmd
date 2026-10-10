import argparse
import hashlib
import os
import shutil
import tempfile
import json
import sys
from pathlib import Path
from .pipeline import convert
from .bundle import write_bundle, load_bundle
from .export import safe_filename, markdown_entries
from .models import ConversionError, VERSION


def main():
    parser = argparse.ArgumentParser(
        description="Convert a book locally into a reflowable readmd bundle"
    )
    sub = parser.add_subparsers(dest="command", required=True)
    cmd = sub.add_parser("convert")
    cmd.add_argument("input", type=Path)
    cmd.add_argument("--output", type=Path, default=Path("books"))
    cmd.add_argument("--profile", choices=["fast", "layout"], default="fast")
    cmd.add_argument("--accept-partial", action="store_true")
    args = parser.parse_args()
    try:
        digest = hashlib.sha256(args.input.read_bytes()).hexdigest()
        identity = hashlib.sha256(
            (digest + VERSION + args.profile).encode()
        ).hexdigest()[:32]
        result = None
        for candidate in args.output.glob("*-" + identity[:8] + ".readmd.zip"):
            try:
                cached = load_bundle(candidate)
                if cached.manifest["id"] == identity:
                    result = cached
                    break
            except ConversionError:
                continue
        if result is None:
            result = convert(
                args.input,
                profile=args.profile,
                progress=lambda e: print(
                    f"{e['phase']}: {e['completed']}/{e['total']}", file=sys.stderr
                ),
            )
        partial = [i for i in result.manifest["issues"] if i["severity"] == "partial"]
        if partial and not args.accept_partial:
            print(json.dumps(partial, indent=2), file=sys.stderr)
            return 3
        path = args.output / (
            safe_filename(result.manifest["title"])
            + "-"
            + result.manifest["id"][:8]
            + ".readmd.zip"
        )
        if not path.exists():
            write_bundle(result, path)
        else:
            result = load_bundle(path)
        # Stage the entire readable folder before replacing an earlier export.
        entries = markdown_entries(result)
        args.output.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=args.output, prefix=".markdown-") as stage:
            for name, content in entries.items():
                out = Path(stage) / Path(name).relative_to("markdown")
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_text(content, encoding="utf-8")
            folder = next(Path(stage).iterdir())
            dest = args.output / folder.name
            backup = Path(stage) / "previous"
            if dest.exists():
                os.replace(dest, backup)
            try:
                os.replace(folder, dest)
            except OSError:
                if backup.exists():
                    os.replace(backup, dest)
                raise
        print(path)
        return 0
    except KeyboardInterrupt:
        return 130
    except ConversionError as exc:
        print(str(exc), file=sys.stderr)
        return 2 if exc.code in ("invalid", "unsupported") else 4
    except OSError as exc:
        print("Could not read or save document: " + str(exc), file=sys.stderr)
        return 4


if __name__ == "__main__":
    sys.exit(main())

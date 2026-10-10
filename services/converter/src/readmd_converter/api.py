import json
import os
import shutil
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from .jobs import JobManager
from .models import ConversionError
from .export import safe_filename


def create_app(data_dir=None):
    root = Path(
        data_dir or os.environ.get("READMD_DATA_DIR", Path.cwd() / ".readmd-data")
    )
    manager = JobManager(root)

    @asynccontextmanager
    async def lifespan(app):
        manager.start()
        yield
        manager.stop()

    app = FastAPI(title="readmd local converter", lifespan=lifespan)
    app.state.manager = manager

    def public(job):
        return {k: v for k, v in job.items() if k not in ("source", "sourceHash")}

    def get_job(jid):
        try:
            return manager.get(jid)
        except KeyError:
            raise HTTPException(404, "Conversion not found")

    def book_path(bid):
        try:
            return manager.book_path(bid)
        except KeyError:
            raise HTTPException(404, "Book not found")

    @app.get("/api/health")
    def health():
        import importlib.util

        artifacts = os.environ.get("READMD_LAYOUT_MODELS", "")
        layout = bool(
            importlib.util.find_spec("docling")
            and artifacts
            and Path(artifacts).is_dir()
        )
        return {"status": "ok", "ocr": False, "layoutAvailable": layout}

    @app.get("/api/conversions")
    def jobs():
        return [public(j) for j in manager.list_jobs()[:100]]

    @app.post("/api/conversions", status_code=202)
    async def submit(file: UploadFile = File(...), profile: str = Form("fast")):
        suffix = Path(file.filename or "").suffix.lower()
        if suffix not in (".pdf", ".epub", ".md", ".markdown", ".txt"):
            raise HTTPException(400, "Choose a PDF, EPUB, Markdown, or text file")
        if profile not in ("fast", "layout"):
            raise HTTPException(400, "Unknown extraction profile")
        directory = root / "uploads" / uuid.uuid4().hex
        directory.mkdir(parents=True)
        path = directory / (
            safe_filename(Path(file.filename or "document").stem)[:88] + suffix
        )
        try:
            total = 0
            with path.open("wb") as output:
                while chunk := await file.read(1024 * 1024):
                    total += len(chunk)
                    if total > 200 * 1024 * 1024:
                        raise HTTPException(
                            413, "Document exceeds the 200 MB import limit"
                        )
                    output.write(chunk)
            if not total:
                raise HTTPException(400, "This file is empty")
            return public(manager.submit(path, profile))
        finally:
            await file.close()
            shutil.rmtree(directory, ignore_errors=True)

    @app.get("/api/conversions/{jid}")
    def job(jid: str):
        return public(get_job(jid))

    @app.post("/api/conversions/{jid}/cancel")
    def cancel(jid: str):
        get_job(jid)
        return public(manager.cancel(jid))

    @app.post("/api/conversions/{jid}/accept")
    def accept(jid: str):
        get_job(jid)
        try:
            return public(manager.accept(jid))
        except ConversionError as exc:
            raise HTTPException(409, str(exc))

    @app.post("/api/conversions/{jid}/retry", status_code=202)
    def retry(jid: str):
        job = get_job(jid)
        if job["status"] not in ("failed", "interrupted", "cancelled"):
            raise HTTPException(409, "This conversion is not ready to retry")
        return public(manager.submit(Path(job["source"]), job["profile"]))

    @app.get("/api/books")
    def books():
        return manager.list_books()

    @app.get("/api/books/{bid}/manifest")
    def manifest(bid: str):
        return json.loads((book_path(bid) / "manifest.json").read_text())

    @app.get("/api/books/{bid}/chapters/{cid}")
    def chapter(bid: str, cid: str):
        directory = book_path(bid)
        manifest = json.loads((directory / "manifest.json").read_text())
        desc = next((c for c in manifest["chapters"] if c["id"] == cid), None)
        if not desc:
            raise HTTPException(404, "Chapter not found")
        return json.loads((directory / desc["path"]).read_text())

    @app.get("/api/books/{bid}/bundle")
    def bundle(bid: str):
        return FileResponse(
            book_path(bid) / "book.readmd.zip",
            media_type="application/zip",
            filename=bid + ".readmd.zip",
        )

    @app.get("/api/books/{bid}/original")
    def original(bid: str):
        path = next(book_path(bid).glob("original.*"), None)
        if not path:
            raise HTTPException(404, "Original is unavailable")
        return FileResponse(path, filename="original" + path.suffix)

    @app.delete("/api/books/{bid}")
    def delete(bid: str):
        with manager.lock:
            shutil.rmtree(book_path(bid))
        return {"deleted": True}

    return app


app = create_app()

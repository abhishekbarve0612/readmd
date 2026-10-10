import hashlib
import json
import multiprocessing
import os
import shutil
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from .models import VERSION, ConversionError
from .bundle import load_bundle, write_bundle


def conversion_worker(source, profile, output, connection):
    from .pipeline import convert

    try:
        result = convert(
            Path(source),
            profile=profile,
            progress=lambda e: connection.send(("progress", e)),
        )
        write_bundle(result, Path(output))
        connection.send(("done", None))
    except Exception as exc:
        connection.send(
            ("error", {"code": getattr(exc, "code", "conversion"), "message": str(exc)})
        )
    finally:
        connection.close()


class JobManager:
    def __init__(self, root):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.db = self.root / "jobs.sqlite3"
        self.lock = threading.RLock()
        self.stopping = threading.Event()
        self.thread = None
        self.active = None
        with self.connect() as db:
            db.execute(
                "CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, record TEXT NOT NULL)"
            )
        for job in self.list_jobs():
            if job["status"] in ("queued", "running"):
                self.update(job["id"], status="interrupted")

    def connect(self):
        return sqlite3.connect(self.db, timeout=10)

    def list_jobs(self):
        with self.connect() as db:
            return [
                json.loads(r[0])
                for r in db.execute("SELECT record FROM jobs ORDER BY rowid DESC")
            ]

    def get(self, jid):
        with self.connect() as db:
            row = db.execute("SELECT record FROM jobs WHERE id=?", (jid,)).fetchone()
        if not row:
            raise KeyError(jid)
        return json.loads(row[0])

    def update(self, jid, **patch):
        with self.lock:
            job = self.get(jid)
            job.update(patch)
            job["updated"] = time.time()
            with self.connect() as db:
                db.execute(
                    "UPDATE jobs SET record=? WHERE id=?", (json.dumps(job), jid)
                )
            return job

    def complete_book(self, book_id):
        directory = self.root / "books" / book_id
        try:
            manifest = json.loads((directory / "manifest.json").read_text())
            chapters = manifest["chapters"]
            return (
                manifest["id"] == book_id
                and bool(chapters)
                and (directory / "book.readmd.zip").is_file()
                and all(
                    c["path"] == "chapters/" + c["id"] + ".json"
                    and (directory / c["path"]).is_file()
                    for c in chapters
                )
            )
        except (OSError, ValueError, KeyError, TypeError):
            return False

    def submit(self, source, profile="fast"):
        source = Path(source)
        digest = hashlib.sha256(source.read_bytes()).hexdigest()
        book_id = hashlib.sha256((digest + VERSION + profile).encode()).hexdigest()[:32]
        with self.lock:
            for old in self.list_jobs():
                if (
                    old.get("bookId") == book_id
                    and old["status"] == "ready"
                    and self.complete_book(book_id)
                ):
                    return old
                if (
                    old.get("sourceHash") == digest
                    and old["profile"] == profile
                    and old.get("converterVersion") == VERSION
                    and old["status"] in ("queued", "running", "needs_acceptance")
                ):
                    return old
            jid = uuid.uuid4().hex
            directory = self.root / "jobs" / jid
            directory.mkdir(parents=True)
            original = directory / source.name
            shutil.copyfile(source, original)
            job = {
                "id": jid,
                "status": "queued",
                "profile": profile,
                "converterVersion": VERSION,
                "source": str(original),
                "sourceHash": digest,
                "filename": source.name,
                "bookId": None,
                "issues": [],
                "progress": {"phase": "Waiting", "completed": 0, "total": 1},
                "created": time.time(),
                "updated": time.time(),
            }
            with self.connect() as db:
                db.execute("INSERT INTO jobs VALUES (?,?)", (jid, json.dumps(job)))
            return job

    def start(self):
        self.stopping.clear()
        self.thread = threading.Thread(target=self.run, daemon=True)
        self.thread.start()

    def stop(self):
        self.stopping.set()
        if self.active and self.active[1].is_alive():
            self.active[1].terminate()
        if self.thread:
            self.thread.join(timeout=5)

    def cancel(self, jid):
        with self.lock:
            job = self.get(jid)
            if job["status"] in ("ready", "failed", "cancelled", "interrupted"):
                return job
            result = self.update(jid, status="cancelled")
            if self.active and self.active[0] == jid and self.active[1].is_alive():
                self.active[1].terminate()
            staged = self.root / "jobs" / jid
            try:
                (staged / "result.readmd.zip").unlink(missing_ok=True)
            except OSError:
                pass
            return result

    def publish(self, jid):
        with self.lock:
            job = self.get(jid)
            if job["status"] not in ("running", "needs_acceptance"):
                return job
            result = load_bundle(self.root / "jobs" / jid / "result.readmd.zip")
            book_id = result.manifest["id"]
            books = self.root / "books"
            books.mkdir(exist_ok=True)
            dest = books / book_id
            if not self.complete_book(book_id):
                temp = books / ("." + uuid.uuid4().hex)
                temp.mkdir()
                try:
                    (temp / "manifest.json").write_text(
                        json.dumps(result.manifest), encoding="utf-8"
                    )
                    (temp / "chapters").mkdir()
                    for chapter in result.chapters:
                        (temp / "chapters" / (chapter["id"] + ".json")).write_text(
                            json.dumps(chapter), encoding="utf-8"
                        )
                    shutil.copyfile(
                        self.root / "jobs" / jid / "result.readmd.zip",
                        temp / "book.readmd.zip",
                    )
                    shutil.copyfile(
                        job["source"],
                        temp / ("original" + Path(job["source"]).suffix.lower()),
                    )
                    backup = books / ("." + uuid.uuid4().hex + "-previous")
                    if dest.exists():
                        os.replace(dest, backup)
                    try:
                        os.replace(temp, dest)
                    except OSError:
                        if backup.exists():
                            os.replace(backup, dest)
                        raise
                    if backup.exists():
                        shutil.rmtree(backup)
                finally:
                    if temp.exists():
                        shutil.rmtree(temp)
            return self.update(
                jid,
                status="ready",
                bookId=book_id,
                issues=result.manifest["issues"],
                progress={"phase": "Ready to read", "completed": 1, "total": 1},
            )

    def accept(self, jid):
        with self.lock:
            if self.get(jid)["status"] != "needs_acceptance":
                raise ConversionError("This conversion is not waiting for acceptance")
            return self.publish(jid)

    def run(self):
        while not self.stopping.wait(0.1):
            queued = next(
                (j for j in reversed(self.list_jobs()) if j["status"] == "queued"), None
            )
            if not queued:
                continue
            jid = queued["id"]
            with self.lock:
                if self.get(jid)["status"] != "queued":
                    continue
                self.update(jid, status="running")
                parent, child = multiprocessing.get_context("spawn").Pipe(duplex=False)
                process = multiprocessing.get_context("spawn").Process(
                    target=conversion_worker,
                    args=(
                        queued["source"],
                        queued["profile"],
                        str(self.root / "jobs" / jid / "result.readmd.zip"),
                        child,
                    ),
                )
                self.active = (jid, process)
                process.start()
                child.close()
            settled = False
            try:
                while process.is_alive() or parent.poll():
                    if self.stopping.is_set():
                        break
                    if parent.poll(0.1):
                        try:
                            kind, payload = parent.recv()
                        except EOFError:
                            break
                        with self.lock:
                            if self.get(jid)["status"] == "cancelled":
                                break
                            if kind == "progress":
                                self.update(jid, progress=payload)
                            elif kind == "error":
                                self.update(jid, status="failed", error=payload)
                                settled = True
                            elif kind == "done":
                                result = load_bundle(
                                    self.root / "jobs" / jid / "result.readmd.zip"
                                )
                                if any(
                                    i["severity"] == "partial"
                                    for i in result.manifest["issues"]
                                ):
                                    self.update(
                                        jid,
                                        status="needs_acceptance",
                                        issues=result.manifest["issues"],
                                    )
                                else:
                                    self.publish(jid)
                                settled = True
                process.join(timeout=1)
                if process.is_alive():
                    process.terminate()
                    process.join(timeout=2)
                if not settled and self.get(jid)["status"] == "running":
                    self.update(
                        jid,
                        status="interrupted" if self.stopping.is_set() else "failed",
                        error={
                            "code": "worker-stopped",
                            "message": "Conversion stopped before completion. Retry using the retained original.",
                        },
                    )
            except Exception as exc:
                if process.is_alive():
                    process.terminate()
                    process.join(timeout=2)
                if self.get(jid)["status"] != "cancelled":
                    self.update(
                        jid,
                        status="failed",
                        error={
                            "code": "storage",
                            "message": "Could not save converted book: " + str(exc),
                        },
                    )
            finally:
                parent.close()
                self.active = None

    def list_books(self):
        return [
            json.loads(p.read_text())
            for p in sorted(
                (self.root / "books").glob("*/manifest.json"),
                key=lambda p: p.stat().st_mtime,
                reverse=True,
            )
        ]

    def book_path(self, bid):
        import re

        if not re.fullmatch(r"[a-f0-9]{32}", bid):
            raise KeyError(bid)
        path = self.root / "books" / bid
        if not path.is_dir():
            raise KeyError(bid)
        return path

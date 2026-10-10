import io
import time
import zipfile
from fastapi.testclient import TestClient
from readmd_converter.api import create_app
from test_extractors import pdf_fixture


def wait(client, jid, states=("ready", "failed", "needs_acceptance")):
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        job = client.get("/api/conversions/" + jid).json()
        if job["status"] in states:
            return job
        time.sleep(0.05)
    raise AssertionError("Conversion did not settle")


def test_convert_read_and_reuse(tmp_path):
    with TestClient(create_app(tmp_path)) as c:
        response = c.post(
            "/api/conversions",
            files={
                "file": (
                    "book.md",
                    b"# Letters\n\nMira has 27 letters.",
                    "text/markdown",
                )
            },
        )
        assert response.status_code == 202
        job = wait(c, response.json()["id"])
        assert job["status"] == "ready", job
        book = job["bookId"]
        manifest = c.get(f"/api/books/{book}/manifest").json()
        assert manifest["title"] == "Letters"
        ch = c.get(f"/api/books/{book}/chapters/{manifest['chapters'][0]['id']}").json()
        assert ch["blocks"][1]["content"][0]["text"] == "Mira has 27 letters."
        assert zipfile.is_zipfile(
            io.BytesIO(c.get(f"/api/books/{book}/bundle").content)
        )
        assert c.get(f"/api/books/{book}/original").content.startswith(b"# Letters")
        again = c.post(
            "/api/conversions",
            files={"file": ("book.md", b"# Letters\n\nMira has 27 letters.")},
        ).json()
        assert again["bookId"] == book
        assert len(c.get("/api/books").json()) == 1


def test_partial_requires_acceptance(tmp_path):
    p = tmp_path / "mixed.pdf"
    pdf_fixture(p, mixed=True)
    with TestClient(create_app(tmp_path / "data")) as c:
        jid = c.post(
            "/api/conversions", files={"file": ("mixed.pdf", p.read_bytes())}
        ).json()["id"]
        job = wait(c, jid)
        assert job["status"] == "needs_acceptance"
        assert c.get("/api/books").json() == []
        accepted = c.post(f"/api/conversions/{jid}/accept")
        assert accepted.status_code == 200
        assert wait(c, jid)["status"] == "ready"


def test_cancel_and_bad_upload(tmp_path):
    with TestClient(create_app(tmp_path)) as c:
        assert (
            c.post("/api/conversions", files={"file": ("bad.exe", b"bad")}).status_code
            == 400
        )
        jid = c.post(
            "/api/conversions", files={"file": ("bad.pdf", b"not a PDF")}
        ).json()["id"]
        assert wait(c, jid)["status"] == "failed"
        assert c.get("/api/books").json() == []
        assert c.get("/api/books/missing/bundle").status_code == 404


def test_job_recovery_and_cancel(tmp_path):
    from readmd_converter.jobs import JobManager

    manager = JobManager(tmp_path)
    source = tmp_path / "input.md"
    source.write_text("# Example\n\nSome text.")
    job = manager.submit(source, "fast")
    assert manager.cancel(job["id"])["status"] == "cancelled"
    second = manager.submit(source, "fast")
    manager.update(second["id"], status="running")
    restarted = JobManager(tmp_path)
    assert restarted.get(second["id"])["status"] == "interrupted"
    assert restarted.list_books() == []


def test_cancelled_job_cannot_publish_late_result(tmp_path):
    from readmd_converter.jobs import JobManager
    from readmd_converter.pipeline import convert
    from readmd_converter.bundle import write_bundle

    manager = JobManager(tmp_path / "data")
    source = tmp_path / "input.md"
    source.write_text("# Example\n\n27 letters.")
    job = manager.submit(source)
    manager.update(job["id"], status="running")
    write_bundle(
        convert(source), manager.root / "jobs" / job["id"] / "result.readmd.zip"
    )
    manager.cancel(job["id"])
    assert manager.publish(job["id"])["status"] == "cancelled"
    assert manager.list_books() == []


def test_disk_failure_never_publishes_partial_book(tmp_path, monkeypatch):
    from readmd_converter.jobs import JobManager
    from readmd_converter.pipeline import convert
    from readmd_converter.bundle import write_bundle
    import readmd_converter.jobs as jobs

    manager = JobManager(tmp_path / "data")
    source = tmp_path / "input.md"
    source.write_text("# Example\n\n27 letters.")
    job = manager.submit(source)
    manager.update(job["id"], status="running")
    write_bundle(
        convert(source), manager.root / "jobs" / job["id"] / "result.readmd.zip"
    )
    original = jobs.shutil.copyfile

    def fail(*a, **k):
        raise OSError("No space left on device")

    monkeypatch.setattr(jobs.shutil, "copyfile", fail)
    import pytest

    with pytest.raises(OSError):
        manager.publish(job["id"])
    assert manager.list_books() == []
    assert list((manager.root / "books").iterdir()) == []
    monkeypatch.setattr(jobs.shutil, "copyfile", original)
    assert manager.publish(job["id"])["status"] == "ready"


def test_missing_cached_chapter_is_rebuilt_from_the_original(tmp_path):
    with TestClient(create_app(tmp_path)) as client:
        source = b"# Cached\n\n27 letters."
        first = client.post(
            "/api/conversions", files={"file": ("cached.md", source)}
        ).json()
        ready = wait(client, first["id"])
        book_id = ready["bookId"]
        manifest = client.get(f"/api/books/{book_id}/manifest").json()
        (tmp_path / "books" / book_id / manifest["chapters"][0]["path"]).unlink()
        second = client.post(
            "/api/conversions", files={"file": ("cached.md", source)}
        ).json()
        assert second["id"] != first["id"]
        recovered = wait(client, second["id"])
        assert recovered["status"] == "ready"
        updated = client.get(f"/api/books/{book_id}/manifest").json()
        assert (
            client.get(
                f"/api/books/{book_id}/chapters/{updated['chapters'][0]['id']}"
            ).status_code
            == 200
        )


def test_long_upload_name_keeps_its_document_extension(tmp_path):
    with TestClient(create_app(tmp_path)) as client:
        job = client.post(
            "/api/conversions",
            files={
                "file": (
                    "Long book title " * 15 + ".md",
                    b"# Long title\n\nReadable content.",
                )
            },
        ).json()
        assert wait(client, job["id"])["status"] == "ready"

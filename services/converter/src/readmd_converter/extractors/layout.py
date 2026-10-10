import os
from pathlib import Path
from ..models import ConversionError, ExtractedDocument
from .semantic import from_html


def extract(source, progress, cancelled):
    try:
        from docling.document_converter import DocumentConverter, PdfFormatOption
        from docling.datamodel.base_models import InputFormat
        from docling.datamodel.pipeline_options import PdfPipelineOptions
    except ImportError as exc:
        raise ConversionError(
            "Detailed layout processing is not installed. Use Standard processing or install readmd-converter[layout].",
            "unavailable",
        ) from exc
    artifacts = os.environ.get("READMD_LAYOUT_MODELS")
    if not artifacts or not Path(artifacts).is_dir():
        raise ConversionError(
            "Detailed layout needs pre-downloaded local models. Set READMD_LAYOUT_MODELS to their folder; automatic downloads are disabled.",
            "unavailable",
        )
    if cancelled():
        raise ConversionError("Conversion cancelled", "cancelled")
    # Embedded-text preflight detects unavailable pages even if layout models guess boxes.
    from .pdf import extract as extract_fast

    baseline = extract_fast(source, progress, cancelled)
    options = PdfPipelineOptions(
        do_ocr=False,
        do_table_structure=True,
        do_picture_description=False,
        do_picture_classification=False,
        enable_remote_services=False,
        allow_external_plugins=False,
        artifacts_path=Path(artifacts),
        document_timeout=300,
    )
    converter = DocumentConverter(
        format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)}
    )
    progress({"phase": "Analyzing layout locally", "completed": 0, "total": 1})
    result = converter.convert(source)
    status = getattr(result.status, "value", str(result.status))
    if status not in ("success", "partial_success"):
        raise ConversionError(
            "Detailed layout could not finish. Try Standard processing.", "conversion"
        )
    doc = result.document
    blocks = []
    unavailable = {
        p
        for issue in baseline.issues
        if issue["severity"] == "partial"
        for p in issue.get("pages", [])
    }
    for page in sorted(doc.pages):
        if cancelled():
            raise ConversionError("Conversion cancelled", "cancelled")
        if page in unavailable:
            continue
        new, _ = from_html(
            doc.export_to_html(page_no=page), {"format": "pdf", "page": page}
        )
        blocks.extend(new)
    issues = [issue for issue in baseline.issues if issue["code"] != "complex-layout"]
    issues.append(
        {
            "code": "experimental-layout",
            "severity": "notice",
            "message": "Detailed layout is experimental. Page references are retained; compare complex structures with the original.",
        }
    )
    if status == "partial_success":
        issues.append(
            {
                "code": "layout-partial",
                "severity": "partial",
                "message": "The layout engine reported an incomplete result. Review the readable output against the original before accepting.",
            }
        )
    progress({"phase": "Analyzing layout locally", "completed": 1, "total": 1})
    return ExtractedDocument(baseline.title, blocks, issues=issues)

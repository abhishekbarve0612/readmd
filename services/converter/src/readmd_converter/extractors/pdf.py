import re
import statistics
from collections import Counter
import pdfplumber
from ..models import ExtractedDocument, ConversionError
from .semantic import uid, text_node


def extract(source, progress, cancelled):
    try:
        with pdfplumber.open(source) as pdf:
            pages, edge_counts, sizes = [], Counter(), []
            for i, page in enumerate(pdf.pages):
                if cancelled():
                    raise ConversionError("Conversion cancelled", "cancelled")
                words = page.extract_words(
                    extra_attrs=["fontname", "size"], keep_blank_chars=False
                )
                lines = []
                for word in sorted(words, key=lambda w: (round(w["top"] / 3), w["x0"])):
                    if not lines or abs(lines[-1]["top"] - word["top"]) > 3:
                        lines.append(
                            {
                                "words": [],
                                "top": word["top"],
                                "bottom": word["bottom"],
                                "x0": word["x0"],
                                "size": word["size"],
                            }
                        )
                    lines[-1]["words"].append(word)
                    lines[-1]["bottom"] = max(lines[-1]["bottom"], word["bottom"])
                edge_keys = set()
                for line in lines:
                    line["words"].sort(key=lambda w: w["x0"])
                    line["text"] = " ".join(w["text"] for w in line["words"])
                    line["edge"] = (
                        line["top"] < page.height * 0.08
                        or line["bottom"] > page.height * 0.92
                    )
                    line["key"] = re.sub(r"\d+", "#", line["text"].strip())
                    if line["edge"]:
                        edge_keys.add(line["key"])
                    else:
                        sizes.extend([line["size"]] * len(line["words"]))
                edge_counts.update(edge_keys)
                pages.append(
                    {
                        "lines": lines,
                        "number": i + 1,
                        "width": page.width,
                        "height": page.height,
                        "graphic": bool(page.images or page.rects or page.curves),
                    }
                )
                progress(
                    {
                        "phase": "Extracting PDF",
                        "completed": i + 1,
                        "total": len(pdf.pages),
                    }
                )
                page.close()
            body_size = statistics.median(sizes) if sizes else 12
            repeated = {
                k for k, v in edge_counts.items() if v >= max(2, len(pages) * 0.5)
            }
            blocks, issues, unavailable = [], [], []
            for page in pages:
                if cancelled():
                    raise ConversionError("Conversion cancelled", "cancelled")
                lines = [
                    l for l in page["lines"] if not (l["edge"] and l["key"] in repeated)
                ]
                if not lines:
                    if page["graphic"]:
                        unavailable.append(page["number"])
                    continue
                previous = None
                for line in lines:
                    text = line["text"].replace("\u00ad", "").strip()
                    if not text:
                        continue
                    source_ref = {
                        "format": "pdf",
                        "page": page["number"],
                        "rect": [
                            line["x0"],
                            line["top"],
                            max(w["x1"] for w in line["words"]),
                            line["bottom"],
                        ],
                    }
                    gaps = [
                        b["x0"] - a["x1"]
                        for a, b in zip(line["words"], line["words"][1:])
                    ]
                    if gaps and max(gaps) > page["width"] * 0.12:
                        issues.append(
                            {
                                "code": "complex-layout",
                                "severity": "notice",
                                "pages": [page["number"]],
                                "message": "Wide gaps suggest columns or a table. Compare this page with the original.",
                            }
                        )
                    heading = bool(
                        re.match(
                            r"^(chapter|part|book)\s+(\d+|[ivxlcdm]+)\b", text, re.I
                        )
                    ) or (line["size"] > body_size * 1.22 and len(text) < 160)
                    bullet = bool(re.match(r"^(?:[•●▪]|[-*]\s|\d+[.)]\s)", text))
                    last = blocks[-1] if blocks else None
                    new_paragraph = (
                        heading
                        or bullet
                        or (
                            previous is not None
                            and (
                                line["top"] - previous["bottom"] > body_size * 0.85
                                or (
                                    line["x0"] > previous["x0"] + 10
                                    and re.search(r'[.!?][”"\']?$', previous["text"])
                                )
                            )
                        )
                    )
                    if previous is None and last and last["type"] == "paragraph":
                        last_text = last["content"][0]["text"]
                        new_paragraph = new_paragraph or bool(
                            re.search(r'[.!?][”"\']?$', last_text)
                        )
                    if last and last["type"] == "paragraph" and not new_paragraph:
                        last["content"][0]["text"] += " " + text
                        last["source"].append(source_ref)
                    else:
                        blocks.append(
                            {
                                "id": uid(),
                                "type": "heading" if heading else "paragraph",
                                "content": [text_node(text)],
                                "source": [source_ref],
                                **({"level": 1} if heading else {}),
                            }
                        )
                    previous = line
            if not blocks:
                raise ConversionError(
                    "This PDF has no usable embedded text. Scanned PDFs are not supported.",
                    "unsupported",
                )
            if unavailable:
                issues.append(
                    {
                        "code": "unavailable-pages",
                        "severity": "partial",
                        "pages": unavailable,
                        "message": "These pages have graphics but no usable text after repeated headers were removed. OCR is disabled; their content will be missing.",
                    }
                )
            # Map native PDF outline destinations to the first extracted block on their page.
            boundaries = []
            try:
                from pdfminer.pdftypes import resolve1

                page_ids = {p.page_obj.pageid: i + 1 for i, p in enumerate(pdf.pages)}
                for level, title, dest, action, _ in pdf.doc.get_outlines():
                    if dest is None and action:
                        dest = resolve1(action).get("D")
                    if isinstance(dest, (str, bytes)):
                        dest = resolve1(pdf.doc.get_dest(dest))
                    dest = resolve1(dest)
                    if isinstance(dest, dict):
                        dest = resolve1(dest.get("D"))
                    if not isinstance(dest, list) or not dest:
                        continue
                    page_number = page_ids.get(getattr(dest[0], "objid", None))
                    match = next(
                        (
                            b
                            for b in blocks
                            if any(s["page"] == page_number for s in b["source"])
                        ),
                        None,
                    )
                    if match:
                        boundaries.append(
                            {
                                "blockId": match["id"],
                                "title": title,
                                "depth": max(0, level - 1),
                            }
                        )
            except Exception:
                pass  # Outlines are optional; headings provide the next source of structure.
            meta_title = (pdf.metadata or {}).get("Title", "")
            title = (
                meta_title.strip()
                if isinstance(meta_title, str)
                and meta_title.strip()
                and meta_title != "untitled"
                else source.stem
            )
            return ExtractedDocument(title, blocks, boundaries, issues)
    except ConversionError:
        raise
    except Exception as exc:
        raise ConversionError(
            "Could not extract PDF text; the file may be damaged or encrypted. "
            + str(exc)
        ) from exc

import re
from .models import block_text


def normalize(document):
    """Join only clear EPUB hard wraps; never rewrite words or uncertain dialogue."""
    protected = {b["blockId"] for b in document.boundaries}

    def links(nodes):
        for n in nodes:
            if n["type"] == "link" and n.get("href", "").startswith("#"):
                protected.add(n["href"][1:])
            links(n.get("children", []))

    for block in document.blocks:
        links(block["content"])
    blocks, joined = [], 0
    for block in document.blocks:
        prior = blocks[-1] if blocks else None
        text = block_text(block).strip()
        previous = block_text(prior).strip() if prior else ""
        same_resource = (
            prior
            and prior["source"][0].get("format") == "epub"
            and prior["source"][0].get("resource") == block["source"][0].get("resource")
        )
        if (
            same_resource
            and prior["type"] == block["type"] == "paragraph"
            and block["id"] not in protected
            and 30 <= len(previous) <= 180
            and re.search(r"[a-zA-Z,]$", previous)
            and re.match(r"[a-z]", text)
            and not re.match(r"[\"'“‘—–-]", previous)
            and not any(
                n["type"] == "lineBreak" for n in prior["content"] + block["content"]
            )
        ):
            prior["content"].append({"type": "text", "text": " "})
            prior["content"].extend(block["content"])
            prior["source"].extend(block["source"])
            joined += 1
        else:
            blocks.append(block)
    document.blocks = blocks
    if joined:
        document.issues.append(
            {
                "code": "epub-hard-wraps",
                "severity": "notice",
                "message": f"Joined {joined} apparent hard-wrapped EPUB lines. Compare with the original if a paragraph boundary looks wrong.",
            }
        )
    return document

from dataclasses import dataclass, field

VERSION = "0.1.0"


class ConversionError(Exception):
    def __init__(self, message, code="invalid"):
        super().__init__(message)
        self.code = code


@dataclass
class ConversionResult:
    manifest: dict
    chapters: list[dict]


@dataclass
class ExtractedDocument:
    title: str
    blocks: list[dict]
    boundaries: list[dict] = field(default_factory=list)
    issues: list[dict] = field(default_factory=list)


def node_text(node):
    if node["type"] == "text":
        return node["text"]
    if node["type"] == "lineBreak":
        return "\n"
    text = "".join(node_text(n) for n in node.get("children", []))
    return text + (
        "\n"
        if node["type"] in ("listItem", "row")
        else " "
        if node["type"] == "cell"
        else ""
    )


def block_text(block):
    return "".join(node_text(n) for n in block["content"])


def word_count(text):
    return len(text.split())

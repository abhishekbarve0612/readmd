from markdown_it import MarkdownIt
from ..models import ExtractedDocument, block_text
from .semantic import from_html


def extract(source, progress, cancelled):
    text = source.read_text(encoding="utf-8-sig")
    md = MarkdownIt("commonmark", {"html": False})
    tokens = md.parse(text)
    blocks, _ = from_html(
        md.renderer.render(tokens, md.options, {}), {"format": "markdown", "line": 1}
    )
    lines = [
        token.map[0] + 1
        for token in tokens
        if token.level == 0
        and token.map
        and (token.nesting == 1 or token.type in ("fence", "code_block"))
    ]
    for block, line in zip(blocks, lines):
        block["source"][0]["line"] = line
    title = next((block_text(b) for b in blocks if b["type"] == "heading"), source.stem)
    return ExtractedDocument(title, blocks)

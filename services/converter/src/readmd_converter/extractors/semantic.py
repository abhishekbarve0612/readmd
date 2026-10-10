import re
import uuid
from urllib.parse import urlparse
from lxml import etree, html


def uid():
    return uuid.uuid4().hex


def tag(el):
    return etree.QName(el).localname.lower() if isinstance(el.tag, str) else ""


def text_node(text):
    return {"type": "text", "text": text}


def inline(el, preserve=False):
    nodes = []

    def add(text):
        if text:
            nodes.append(
                text_node(
                    text
                    if preserve
                    else re.sub(r"\s+", " ", text.replace("\u00ad", ""))
                )
            )

    def separate():
        if nodes and nodes[-1]["type"] != "lineBreak":
            nodes.extend([{"type": "lineBreak"}, {"type": "lineBreak"}])

    add(el.text)
    for child in el:
        name = tag(child)
        if name in ("script", "style", "iframe", "object", "svg"):
            add(child.tail)
            continue
        block_child = name in ("p", "div", "section", "blockquote", "li", "ul", "ol")
        if block_child:
            separate()
        children = inline(child, preserve)
        if name == "li":
            children.insert(
                0,
                text_node(
                    "• " if tag(el) != "ol" else str(list(el).index(child) + 1) + ". "
                ),
            )
        if name == "br":
            nodes.append({"type": "lineBreak"})
        elif name == "img":
            alt = (child.get("alt") or "").strip()
            nodes.append(
                text_node(
                    "[Image"
                    + (": " + alt if alt else "")
                    + " — available in the original document]"
                )
            )
        elif name in ("strong", "b", "em", "i"):
            nodes.append(
                {
                    "type": "strong" if name in ("strong", "b") else "em",
                    "children": children,
                }
            )
        elif name == "a" and child.get("href"):
            href = child.get("href")
            if not urlparse(href).scheme or urlparse(href).scheme in (
                "https",
                "http",
                "mailto",
            ):
                nodes.append({"type": "link", "href": href, "children": children})
            else:
                nodes.extend(children)
        else:
            nodes.extend(children)
        if block_child:
            separate()
        add(child.tail)
    return nodes


def html_blocks(root, source):
    blocks, anchors = [], {}

    def visit(el):
        name = tag(el)
        if (
            name in ("script", "style", "nav", "iframe", "object", "svg", "head")
            or el.get("hidden") is not None
            or el.get("aria-hidden") == "true"
        ):
            return
        kind = {
            "p": "paragraph",
            "blockquote": "quote",
            "pre": "pre",
            "ul": "list",
            "ol": "list",
            "table": "table",
            "figure": "figure",
        }.get(name)
        if re.fullmatch("h[1-6]", name):
            kind = "heading"
        if kind:
            from ..models import block_text

            block = {
                "id": uid(),
                "type": kind,
                "content": inline(el, kind == "pre"),
                "source": [dict(source)],
            }
            if kind == "heading":
                block["level"] = int(name[1])
            if kind == "list":
                block["ordered"] = name == "ol"
                block["content"] = [
                    {"type": "listItem", "children": inline(li)}
                    for li in el
                    if tag(li) == "li"
                ]
            if kind == "table":
                block["content"] = [
                    {
                        "type": "row",
                        "children": [
                            {"type": "cell", "children": inline(cell)}
                            for cell in row
                            if tag(cell) in ("td", "th")
                        ],
                    }
                    for row in el.iter()
                    if tag(row) == "tr"
                ]
            if kind == "figure" and not block_text(block).strip():
                block["content"] = [
                    text_node("[Figure available in the original document]")
                ]
            from ..models import block_text

            if block_text(block).strip():
                blocks.append(block)
                for node in el.iter():
                    if node.get("id"):
                        anchors.setdefault(node.get("id"), block["id"])
            return
        # Keep loose text, inline emphasis, and tails around block children in order.
        from copy import deepcopy
        from ..models import block_text

        start = len(blocks)
        buffer = etree.Element("p")
        buffer.text = el.text

        def flush():
            nonlocal buffer
            content = inline(buffer)
            block = {
                "id": uid(),
                "type": "paragraph",
                "content": content,
                "source": [dict(source)],
            }
            if block_text(block).strip():
                blocks.append(block)
                for node in buffer.iter():
                    if node.get("id"):
                        anchors.setdefault(node.get("id"), block["id"])
            buffer = etree.Element("p")

        block_tags = {
            "p",
            "div",
            "section",
            "article",
            "main",
            "pre",
            "ul",
            "ol",
            "table",
            "blockquote",
            "figure",
            "header",
            "footer",
        }
        for child in el:
            child_name = tag(child)
            if child_name in block_tags or re.fullmatch("h[1-6]", child_name):
                flush()
                visit(child)
                buffer.text = child.tail
            else:
                buffer.append(deepcopy(child))
        flush()
        if el.get("id") and len(blocks) > start:
            anchors.setdefault(el.get("id"), blocks[start]["id"])

    visit(root)
    return blocks, anchors


def from_html(value, source):
    root = html.fragment_fromstring(value, create_parent="div")
    return html_blocks(root, source)

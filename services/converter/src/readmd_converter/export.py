import re
from .models import block_text


def safe_filename(title, fallback="Book"):
    value = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "-", title).strip(" .")[:100]
    if value.upper() in {
        "CON",
        "PRN",
        "AUX",
        "NUL",
        *(f"COM{i}" for i in range(1, 10)),
        *(f"LPT{i}" for i in range(1, 10)),
    }:
        value = "_" + value
    return value or fallback


def inline_md(node, links=None):
    kind = node["type"]
    if kind == "text":
        return re.sub(r"([\\`*\[\]<>])", r"\\\1", node["text"])
    if kind == "lineBreak":
        return "  \n"
    value = "".join(inline_md(n, links) for n in node.get("children", []))
    if kind == "strong":
        return "**" + value + "**"
    if kind == "em":
        return "*" + value + "*"
    if kind == "link":
        href = (links or {}).get(node["href"], node["href"])
        if not (
            (links and node["href"] in links)
            or re.match(r"^(https?:|mailto:|#)", href, re.I)
        ):
            href = "#"
        return "[" + value + "](" + href.replace(")", "%29") + ")"
    return value


def chapter_markdown(chapter, links=None):
    output = []
    for b in chapter["blocks"]:
        text = "".join(inline_md(n, links) for n in b["content"])
        if b["type"] == "heading":
            text = "#" * b.get("level", 2) + " " + text
        elif b["type"] == "quote":
            text = "\n".join("> " + line for line in text.splitlines())
        elif b["type"] == "pre":
            raw = block_text(b)
            fence = "`" * max(
                3, max((len(m.group()) + 1 for m in re.finditer(r"`+", raw)), default=3)
            )
            text = fence + "\n" + raw + "\n" + fence
        elif b["type"] == "list":
            text = "\n".join(
                (f"{i + 1}. " if b.get("ordered") else "- ") + inline_md(n, links)
                for i, n in enumerate(b["content"])
            )
        elif b["type"] == "table":
            rows = [
                [
                    inline_md(cell, links).replace("|", "\\|").replace("\n", " ")
                    for cell in row.get("children", [])
                ]
                for row in b["content"]
            ]
            if rows:
                rows.insert(1, ["---"] * len(rows[0]))
                text = "\n".join("| " + " | ".join(row) + " |" for row in rows)
        output.append('<a id="block-' + b["id"] + '"></a>\n\n' + text)
    return "\n\n".join(output) + "\n"


def markdown_entries(result):
    folder = (
        "markdown/"
        + safe_filename(result.manifest["title"])
        + "-"
        + result.manifest["id"][:8]
    )
    width = max(2, len(str(len(result.chapters))))
    names = [
        f"{i + 1:0{width}d} - {safe_filename(c['title'], 'Section')}.md"
        for i, c in enumerate(result.chapters)
    ]
    from urllib.parse import quote

    links = {
        "#" + b["id"]: quote(name, safe="") + "#block-" + b["id"]
        for c, name in zip(result.chapters, names)
        for b in c["blocks"]
    }
    contents = (
        "# "
        + result.manifest["title"]
        + "\n\n"
        + "\n".join(
            f"- [{c['title']}]({quote(n)})" for c, n in zip(result.chapters, names)
        )
        + "\n"
    )
    entries = {folder + "/00 - Contents.md": contents}
    entries.update(
        {
            folder + "/" + name: chapter_markdown(c, links)
            for c, name in zip(result.chapters, names)
        }
    )
    return entries

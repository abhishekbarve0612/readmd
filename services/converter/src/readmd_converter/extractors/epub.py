import posixpath
import zipfile
from urllib.parse import unquote, urlsplit
from lxml import etree
from ..models import ExtractedDocument, ConversionError, block_text
from .semantic import html_blocks, tag


def extract(source, progress, cancelled):
    try:
        with zipfile.ZipFile(source) as z:
            if (
                len(z.infolist()) > 10000
                or sum(i.file_size for i in z.infolist()) > 200 * 1024 * 1024
            ):
                raise ConversionError("EPUB is too large to unpack safely")
            parser = etree.XMLParser(
                resolve_entities=False, no_network=True, recover=True
            )

            def xml(path):
                return etree.fromstring(z.read(path), parser)

            container = xml("META-INF/container.xml")
            roots = container.xpath('//*[local-name()="rootfile"]/@full-path')
            if not roots:
                raise ConversionError("EPUB package is missing")
            package_path = roots[0]
            package = xml(package_path)
            base = posixpath.dirname(package_path)
            if "META-INF/encryption.xml" in z.namelist():
                encrypted = xml("META-INF/encryption.xml")
                # Font obfuscation is common and does not encrypt readable XHTML.
                if any("xmlenc#" in n.get("Algorithm", "") for n in encrypted.iter()):
                    raise ConversionError(
                        "Encrypted EPUB content is not supported", "unsupported"
                    )
            if any(
                (n.text or "").strip() == "pre-paginated"
                for n in package.iter()
                if n.get("property") == "rendition:layout"
            ):
                raise ConversionError(
                    "Fixed-layout EPUB is not supported in this version", "unsupported"
                )
            title = next(
                (
                    (n.text or "").strip()
                    for n in package.iter()
                    if tag(n) == "title" and n.text
                ),
                source.stem,
            )
            items = {n.get("id"): n for n in package.iter() if tag(n) == "item"}
            refs = [n for n in package.iter() if tag(n) == "itemref"]
            auxiliary = {n.get("idref") for n in refs if n.get("linear") == "no"}
            spine = [n.get("idref") for n in refs if n.get("linear") != "no"] + [
                n.get("idref") for n in refs if n.get("linear") == "no"
            ]

            def resolve(origin, href):
                parsed = urlsplit(href)
                if parsed.scheme or parsed.netloc:
                    return None
                path = (
                    posixpath.normpath(
                        posixpath.join(posixpath.dirname(origin), unquote(parsed.path))
                    )
                    if parsed.path
                    else origin
                )
                if path.startswith("../") or path.startswith("/"):
                    raise ConversionError("Unsafe EPUB resource path")
                return path, unquote(parsed.fragment)

            nav_targets = []
            for item in items.values():
                is_nav = "nav" in item.get("properties", "").split()
                is_ncx = item.get("media-type") == "application/x-dtbncx+xml"
                if not (is_nav or is_ncx):
                    continue
                nav_path = posixpath.normpath(
                    posixpath.join(base, item.get("href", ""))
                )
                nav = xml(nav_path)
                if is_nav:
                    navs = [n for n in nav.iter() if tag(n) == "nav"]
                    toc = next(
                        (
                            n
                            for n in navs
                            if "toc" in " ".join(n.attrib.values()).split()
                        ),
                        navs[0] if navs else nav,
                    )
                    for a in toc.iter():
                        if tag(a) == "a" and a.get("href"):
                            target = resolve(nav_path, a.get("href"))
                            if target:
                                nav_targets.append(
                                    (
                                        target,
                                        "".join(a.itertext()).strip(),
                                        max(
                                            0,
                                            sum(
                                                tag(n) == "li"
                                                for n in a.iterancestors()
                                            )
                                            - 1,
                                        ),
                                    )
                                )
                else:
                    for point in nav.iter():
                        if tag(point) == "navpoint":
                            content = next(
                                (n for n in point if tag(n) == "content"), None
                            )
                            label = next(
                                (n for n in point if tag(n) == "navlabel"), None
                            )
                            if content is not None:
                                target = resolve(nav_path, content.get("src", ""))
                                if target:
                                    nav_targets.append(
                                        (
                                            target,
                                            "".join(label.itertext()).strip()
                                            if label is not None
                                            else "Section",
                                            sum(
                                                tag(n) == "navpoint"
                                                for n in point.iterancestors()
                                            ),
                                        )
                                    )
            blocks, locations, read_resources, supplements = [], {}, set(), []
            for i, item_id in enumerate(spine):
                if cancelled():
                    raise ConversionError("Conversion cancelled", "cancelled")
                item = items.get(item_id)
                if item is None:
                    raise ConversionError("EPUB spine references a missing resource")
                resource = posixpath.normpath(
                    posixpath.join(base, item.get("href", ""))
                )
                if (
                    resource in read_resources
                    or "nav" in item.get("properties", "").split()
                ):
                    continue
                read_resources.add(resource)
                root = xml(resource)
                body = next((n for n in root.iter() if tag(n) == "body"), root)
                new, anchors = html_blocks(
                    body, {"format": "epub", "resource": resource}
                )
                if new:
                    locations[(resource, "")] = new[0]["id"]
                    if item_id in auxiliary:
                        label = next(
                            (block_text(b) for b in new if b["type"] == "heading"),
                            "Supplementary material",
                        )
                        supplements.append(
                            {"blockId": new[0]["id"], "title": label, "depth": 0}
                        )
                for anchor, bid in anchors.items():
                    locations[(resource, anchor)] = bid
                for block in new:

                    def fix_links(nodes):
                        for node in nodes:
                            if node["type"] == "link":
                                target = resolve(resource, node["href"])
                                if target:
                                    node["href"] = (
                                        "readmd:" + target[0] + "#" + target[1]
                                    )
                            fix_links(node.get("children", []))

                    fix_links(block["content"])
                blocks.extend(new)
                progress(
                    {"phase": "Reading EPUB", "completed": i + 1, "total": len(spine)}
                )
            if not blocks:
                raise ConversionError("EPUB contains no usable text", "unsupported")
            boundaries, seen = [], set()
            for target, label, depth in nav_targets:
                bid = locations.get(target)
                if bid and bid not in seen:
                    boundaries.append(
                        {
                            "blockId": bid,
                            "title": label or "Section",
                            "depth": min(6, depth),
                        }
                    )
                    seen.add(bid)
            boundaries.extend(b for b in supplements if b["blockId"] not in seen)

            def resolve_links(nodes):
                for node in nodes:
                    if node["type"] == "link" and node["href"].startswith("readmd:"):
                        resource, _, anchor = node["href"][7:].partition("#")
                        bid = locations.get((resource, anchor))
                        node["href"] = "#" + bid if bid else "#"
                    resolve_links(node.get("children", []))

            for block in blocks:
                resolve_links(block["content"])
            return ExtractedDocument(title, blocks, boundaries)
    except ConversionError:
        raise
    except Exception as exc:
        raise ConversionError("Could not read EPUB: " + str(exc)) from exc

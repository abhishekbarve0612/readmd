import { Fragment, type ReactNode } from "react";
import type { Block, ContentNode } from "../lib/book-schema";
import { safeHref } from "../lib/export";
function nodes(content: ContentNode[]): ReactNode {
  return content.map((node, i) => {
    const children = nodes(node.children || []);
    switch (node.type) {
      case "text":
        return <Fragment key={i}>{node.text}</Fragment>;
      case "lineBreak":
        return <br key={i} />;
      case "strong":
        return <strong key={i}>{children}</strong>;
      case "em":
        return <em key={i}>{children}</em>;
      case "link":
        return (
          <a
            key={i}
            href={safeHref(node.href || "")}
            {...(node.href?.startsWith("#")
              ? {}
              : { target: "_blank", rel: "noopener noreferrer" })}
          >
            {children}
          </a>
        );
      case "listItem":
        return <li key={i}>{children}</li>;
      case "row":
        return <tr key={i}>{children}</tr>;
      case "cell":
        return <td key={i}>{children}</td>;
    }
  });
}
export function ContentBlock({
  block,
  marked,
  extra,
}: {
  block: Block;
  marked: boolean;
  /** Rendered at the end of a paragraph or quote, e.g. its comment count. */
  extra?: ReactNode;
}) {
  const props = {
    "data-block-id": block.id,
    id: "block-" + block.id,
    className: marked ? "bookmarked" : undefined,
  };
  const children = nodes(block.content);
  if (extra && (block.type === "paragraph" || block.type === "quote")) {
    const cls = [props.className, "has-comments"].filter(Boolean).join(" ");
    return block.type === "quote" ? (
      <blockquote {...props} className={cls}>
        {children}
        {extra}
      </blockquote>
    ) : (
      <p {...props} className={cls}>
        {children}
        {extra}
      </p>
    );
  }
  switch (block.type) {
    case "heading": {
      const Tag = `h${block.level || 2}` as
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      return <Tag {...props}>{children}</Tag>;
    }
    case "list":
      return block.ordered ? (
        <ol {...props}>{children}</ol>
      ) : (
        <ul {...props}>{children}</ul>
      );
    case "quote":
      return <blockquote {...props}>{children}</blockquote>;
    case "pre":
      return (
        <pre {...props}>
          <code>{children}</code>
        </pre>
      );
    case "table":
      return (
        <div {...props} className="table-scroll">
          <table>
            <tbody>{children}</tbody>
          </table>
        </div>
      );
    case "figure":
      return <figure {...props}>{children}</figure>;
    default:
      return <p {...props}>{children}</p>;
  }
}

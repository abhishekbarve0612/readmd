import { type Book } from "./book-schema";
export function example(): Book {
  return {
    manifest: {
      schemaVersion: 1,
      id: "book1",
      title: "Letters",
      source: { format: "markdown", sha256: "a".repeat(64) },
      converter: { version: "0.1.0", profile: "fast" },
      chapters: [
        {
          id: "ch1",
          title: "Arrival",
          path: "chapters/ch1.json",
          words: 4,
          depth: 0,
        },
      ],
      words: 4,
      issues: [],
    },
    chapters: [
      {
        id: "ch1",
        title: "Arrival",
        words: 4,
        blocks: [
          {
            id: "p1",
            type: "paragraph",
            content: [{ type: "text", text: "Hello Mira" }],
            source: [{ format: "markdown", line: 1 }],
          },
          {
            id: "p2",
            type: "paragraph",
            content: [
              {
                type: "strong",
                children: [{ type: "text", text: "Two letters" }],
              },
            ],
            source: [{ format: "markdown", line: 3 }],
          },
        ],
      },
    ],
  };
}

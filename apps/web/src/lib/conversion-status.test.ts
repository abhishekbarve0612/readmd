import { describe, expect, it } from "vitest";
import type { Job } from "./api";
import { conversionStatus, restoredConversion } from "./conversion-status";

const partial: Job = {
  id: "mixed",
  filename: "mixed.pdf",
  status: "needs_acceptance",
  bookId: null,
  progress: { phase: "Extracting PDF", completed: 51, total: 51 },
  issues: [
    {
      code: "unavailable-pages",
      severity: "partial",
      pages: [1],
      message: "No text layer.",
    },
  ],
};

describe("unfinished imports", () => {
  it("reopens a completed extraction awaiting a decision after reload", () => {
    expect(
      restoredConversion([
        { ...partial, id: "finished", status: "ready" },
        partial,
      ]),
    ).toEqual(partial);
    expect(conversionStatus(partial)).toBe(
      "Text extracted from 50 of 51 pages. Review the skipped pages below to finish adding this book.",
    );
  });

  it("restores an in-progress job so polling can resume", () => {
    const running = { ...partial, status: "running" as const };
    expect(restoredConversion([running, partial])).toEqual(running);
    expect(conversionStatus(running)).toBe("Extracting PDF");
  });

  it("keeps interrupted or failed jobs out of automatic polling", () => {
    expect(
      restoredConversion([
        { ...partial, status: "interrupted" },
        { ...partial, status: "failed" },
      ]),
    ).toBeNull();
  });

  it("does not infer PDF page counts for other partial conversions", () => {
    expect(
      conversionStatus({
        ...partial,
        progress: { phase: "Extracting EPUB", completed: 3, total: 3 },
      }),
    ).toBe(
      "Text extracted. Review the conversion notes below to finish adding this book.",
    );
  });

  it("counts each skipped page once and retains actual failures", () => {
    expect(
      conversionStatus({
        ...partial,
        issues: [...partial.issues, ...partial.issues],
      }),
    ).toContain("50 of 51 pages");
    expect(
      conversionStatus({
        ...partial,
        status: "failed",
        error: { code: "invalid", message: "Damaged document" },
      }),
    ).toBe("Damaged document");
  });
});

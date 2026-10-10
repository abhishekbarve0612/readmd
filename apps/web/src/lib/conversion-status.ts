import type { Job } from "./api";

export function restoredConversion(jobs: Job[]): Job | null {
  return (
    jobs.find((job) =>
      ["queued", "running", "needs_acceptance"].includes(job.status),
    ) ?? null
  );
}

export function conversionStatus(job: Job): string {
  if (job.status === "failed")
    return job.error?.message || "Conversion failed. Please try again.";
  if (job.status !== "needs_acceptance") return job.progress.phase;
  const skipped = new Set(
    job.issues
      .filter((issue) => issue.code === "unavailable-pages")
      .flatMap((issue) => issue.pages ?? []),
  );
  const total = job.progress.total;
  if (
    job.progress.phase === "Extracting PDF" &&
    job.progress.completed === total &&
    skipped.size > 0 &&
    total > skipped.size
  ) {
    return `Text extracted from ${total - skipped.size} of ${total} pages. Review the skipped pages below to finish adding this book.`;
  }
  return "Text extracted. Review the conversion notes below to finish adding this book.";
}

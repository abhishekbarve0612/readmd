import { Suspense } from "react";
import { Reader } from "../../components/reader";
export default function Page() {
  return (
    <Suspense
      fallback={
        <main className="library">
          <p role="status">Opening your book…</p>
        </main>
      }
    >
      <Reader />
    </Suspense>
  );
}

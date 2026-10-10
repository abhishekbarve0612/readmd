import { copyFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const destination = path.join(root, "apps/web/public/sample.readmd.zip");
// Ship the original sample as a validated bundle so frontend builds need no
// Python runtime, converter installation, or document processing.
await mkdir(path.dirname(destination), { recursive: true });
await copyFile(path.join(root, "docs/sample-book.readmd.zip"), destination);

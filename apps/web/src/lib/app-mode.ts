export function readerOnly() {
  return process.env.NEXT_PUBLIC_READMD_MODE === "reader";
}

export function requireLocalEditor() {
  if (readerOnly())
    throw new Error(
      "Add, edit, and remove books in the local app on your computer.",
    );
}

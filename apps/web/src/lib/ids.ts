// getRandomValues works on ordinary LAN HTTP, where randomUUID is unavailable.
export function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}

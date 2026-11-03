import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
export default {
  env: {
    NEXT_PUBLIC_READMD_MODE:
      process.env.VERCEL === "1"
        ? "reader"
        : process.env.NEXT_PUBLIC_READMD_MODE || "local",
  },
  turbopack: { root },
  allowedDevOrigins: ["127.0.0.1", "192.168.*.*", "10.*.*.*", "172.16.*.*"],
  poweredByHeader: false,
  experimental: {
    agentUpgrade: "security",
  },
};

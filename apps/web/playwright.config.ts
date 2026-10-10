import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests",
  outputDir: "/tmp/readmd-playwright-results",
  use: {
    baseURL: process.env.READMD_TEST_URL || "http://127.0.0.1:3000",
    channel: "chrome",
  },
  workers: 1,
  timeout: 45000,
});

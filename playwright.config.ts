import path from "node:path";
import { defineConfig } from "@playwright/test";

const scriptureFixture = path.resolve(import.meta.dirname, "tests/e2e/fixtures/local-scripture.cjs");

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  use: {
    baseURL: "http://127.0.0.1:3000",
    trace: "on-first-retry"
  },
  webServer: {
    command: "npm run dev",
    env: { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require=${JSON.stringify(scriptureFixture)}`.trim() },
    url: "http://127.0.0.1:3000",
    reuseExistingServer: true,
    timeout: 120_000
  }
});

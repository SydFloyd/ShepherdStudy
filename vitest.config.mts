import path from "node:path";

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    clearMocks: true,
    restoreMocks: true
  },
  resolve: {
    alias: {
      // Next.js resolves this marker itself; Node-based tests use its empty entry.
      "server-only": path.resolve(import.meta.dirname, "node_modules/next/dist/compiled/server-only/empty.js"),
      "@": path.resolve(import.meta.dirname, ".")
    }
  }
});

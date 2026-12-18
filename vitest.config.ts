import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["apps/*/src/**/*.test.ts", "packages/*/src/**/*.test.ts"],
    // Each PGlite database boots a full Postgres in WebAssembly; give it room.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

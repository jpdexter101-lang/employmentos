import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Always use this checkout's schema and migrations, even inside another npm workspace.
  resolve: {
    alias: Object.fromEntries(["db", "ai", "testing", "documents"].map(name => [
      "@eos/" + name, fileURLToPath(new URL("./packages/" + name + "/src/index.ts", import.meta.url)),
    ])),
  },
  test: {
    include: ["apps/*/src/**/*.test.ts", "packages/*/src/**/*.test.ts"],
    // Each PGlite database boots a full Postgres in WebAssembly; give it room.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

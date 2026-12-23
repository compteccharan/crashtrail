import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "edge-runtime", // Closest match to the Convex runtime.
    server: { deps: { inline: ["convex-test"] } }, // Lets convex-test find the functions.
  },
});

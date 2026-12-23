import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "convex",
          include: ["tests/*.test.ts"],
          environment: "edge-runtime", // Closest match to the Convex runtime.
          server: { deps: { inline: ["convex-test"] } }, // Lets convex-test find the functions.
        },
      },
      {
        plugins: [react()],
        test: {
          name: "web",
          include: ["tests/web/*.test.tsx"],
          environment: "jsdom",
          setupFiles: ["tests/web/setup.tsx"],
        },
      },
    ],
  },
});

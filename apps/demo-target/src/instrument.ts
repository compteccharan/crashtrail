import { loadEnvFile } from "node:process";
import * as Sentry from "@sentry/node";
import { resolveRelease } from "./release.js";

try {
  loadEnvFile();
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
    throw error;
  }
}

// Without a DSN the SDK sends nothing, so the app still runs locally.
Sentry.init({
  dsn: process.env.SENTRY_DSN,
  release: resolveRelease(),
  // The error handler in app.ts reports errors. Leaving this on could report them twice.
  integrations: [Sentry.expressIntegration({ shouldHandleError: false })],
});

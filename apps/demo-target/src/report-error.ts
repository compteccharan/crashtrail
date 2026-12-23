import * as Sentry from "@sentry/node";
import type { Request } from "express";

/**
 * Reports a request's error to Sentry. A run id makes it a separate issue for that demo run.
 *
 * The fingerprint is set here, not in middleware: Sentry's Express instrumentation restores the
 * previous scope on `next()`, so a scope opened in middleware is gone by the time a route throws.
 */
export function reportError(error: unknown, req: Request): void {
  Sentry.withScope((scope) => {
    const runId = resolveRunId(req.body, req.get("x-crashtrail-run-id"));
    if (runId) {
      scope.setFingerprint(["demo", runId]);
    }
    Sentry.captureException(error);
  });
}

export function resolveRunId(body: unknown, header: string | undefined): string | undefined {
  const fromBody = (body as { runId?: unknown } | null | undefined)?.runId;
  const runId = typeof fromBody === "string" || typeof fromBody === "number" ? String(fromBody).trim() : "";
  return runId || header?.trim() || undefined;
}

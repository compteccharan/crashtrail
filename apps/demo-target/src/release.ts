import { execFileSync } from "node:child_process";

/** CrashTrail blames at the Sentry release, so it must name the commit that is running. */
export function resolveRelease(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.CRASHTRAIL_RELEASE?.trim() || currentGitSha();
}

function currentGitSha(): string | undefined {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: import.meta.dirname,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return undefined; // Not a git checkout, or git is not installed.
  }
}

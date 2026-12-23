import type { GitBlame } from "./blame.js";

type DeployedSource = "configured" | "release";

export type BlamedRevision = {
  sha: string;
  /** `head` means the deployed revision is unknown and the checkout's HEAD was blamed instead. */
  source: DeployedSource | "head";
  /** The configured value or Sentry release that resolved to `sha`. */
  name?: string;
  /** Values that were given but match no commit or tag in the checkout. */
  unresolved: Array<{ source: DeployedSource; name: string }>;
};

export async function resolveBlamedRevision(
  blame: GitBlame,
  given: { configured?: string; release?: string },
): Promise<BlamedRevision> {
  const unresolved: BlamedRevision["unresolved"] = [];
  for (const source of ["configured", "release"] as const) {
    const name = given[source];
    if (!name) {
      continue;
    }
    for (const candidate of commitNames(name)) {
      const sha = await blame.resolveCommit(candidate);
      if (sha) {
        return { sha, source, name, unresolved };
      }
    }
    unresolved.push({ source, name });
  }
  return { sha: await blame.headCommit(), source: "head", unresolved };
}

/** Sentry releases are often `package@version`, where the git tag is `version` or `vversion`. */
function commitNames(name: string): string[] {
  const version = name.slice(name.lastIndexOf("@") + 1);
  const names = [name, version, /^\d+\./.test(version) ? `v${version}` : ""];
  return [...new Set(names.filter(Boolean))];
}

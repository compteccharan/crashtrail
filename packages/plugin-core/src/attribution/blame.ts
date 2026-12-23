import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type BlameResult = {
  commitSha: string;
  filePath: string;
  line: number;
  content: string;
};

export interface GitBlame {
  /** Resolves a commit SHA (full or abbreviated) or a tag name, but not branches or other revision syntax. */
  resolveCommit(name: string): Promise<string | undefined>;
  headCommit(): Promise<string>;
  listFiles(revision: string): Promise<Set<string>>;
  blame(filePath: string, line: number, revision: string): Promise<BlameResult>;
}

const LIST_FILES_MAX_BUFFER = 256 * 1024 * 1024;

const C_ESCAPES: Record<string, string> = { a: "\x07", b: "\b", t: "\t", n: "\n", v: "\v", f: "\f", r: "\r" };

/** Decodes a path that git C-quoted. Git always quotes a path containing `"`, so a leading quote is never literal. */
function unquoteGitPath(path: string): string {
  if (!path.startsWith('"') || !path.endsWith('"')) {
    return path;
  }
  // Octal escapes are single bytes of a UTF-8 sequence, so decode only once all bytes are joined.
  const bytes = [...path.slice(1, -1).matchAll(/\\([0-7]{3})|\\(.)|[^\\]+/g)].map(([text, octal, escaped]) => {
    if (octal !== undefined) {
      return Buffer.from([parseInt(octal, 8)]);
    }
    return Buffer.from(escaped === undefined ? text : (C_ESCAPES[escaped] ?? escaped));
  });
  return Buffer.concat(bytes).toString("utf8");
}

export class LocalGitBlame implements GitBlame {
  constructor(private readonly repoPath: string) {}

  async resolveCommit(name: string): Promise<string | undefined> {
    const tag = `refs/tags/${name}`;
    // show-ref matches the exact ref, so a name like `v1~2` is not evaluated as a revision.
    if ((await this.tryGit("show-ref", "--verify", tag)) !== undefined) {
      return this.tryGit("rev-parse", "--verify", "--quiet", `${tag}^{commit}`);
    }
    if (!/^[0-9a-f]{7,64}$/i.test(name)) {
      return undefined;
    }
    const sha = await this.tryGit("rev-parse", "--verify", "--quiet", `${name}^{commit}`);
    // A branch can have a hex name, which git prefers over an abbreviated SHA.
    return sha?.startsWith(name.toLowerCase()) ? sha : undefined;
  }

  async headCommit(): Promise<string> {
    return (await this.git("rev-parse", "--verify", "HEAD^{commit}")).trim();
  }

  async listFiles(revision: string): Promise<Set<string>> {
    const stdout = await this.git("ls-tree", "-r", "-z", "--name-only", revision);
    return new Set(stdout.split("\0").filter(Boolean));
  }

  private async git(...args: string[]): Promise<string> {
    const { stdout } = await execFileAsync("git", ["-C", this.repoPath, ...args], {
      encoding: "utf8",
      maxBuffer: LIST_FILES_MAX_BUFFER,
    });
    return stdout;
  }

  private async tryGit(...args: string[]): Promise<string | undefined> {
    try {
      return (await this.git(...args)).trim();
    } catch {
      return undefined;
    }
  }

  async blame(filePath: string, line: number, revision: string): Promise<BlameResult> {
    const stdout = await this.git("blame", "-L", `${line},${line}`, "--porcelain", revision, "--", filePath);
    const lines = stdout.split("\n");
    const header = lines[0] ?? "";
    const [commitSha = "", originalLineRaw = ""] = header.split(" ");
    if (!/^[0-9a-f]{40}$|^[0-9a-f]{64}$/.test(commitSha)) {
      throw new Error(`git blame did not return a commit for ${filePath}:${line}`);
    }
    const originalLine = Number(originalLineRaw);
    let originalPath = filePath;
    for (const entry of lines) {
      if (entry.startsWith("filename ")) {
        originalPath = unquoteGitPath(entry.slice("filename ".length));
      }
      if (entry.startsWith("\t")) {
        break;
      }
    }
    const contentLine = lines.find((entry) => entry.startsWith("\t")) ?? "";
    return {
      commitSha,
      filePath: originalPath,
      line: Number.isInteger(originalLine) && originalLine > 0 ? originalLine : line,
      content: contentLine.slice(1),
    };
  }
}

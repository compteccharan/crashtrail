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
  blame(filePath: string, line: number): Promise<BlameResult>;
}

export class LocalGitBlame implements GitBlame {
  constructor(private readonly repoPath: string) {}

  async blame(filePath: string, line: number): Promise<BlameResult> {
    const { stdout } = await execFileAsync(
      "git",
      ["-C", this.repoPath, "blame", "-L", `${line},${line}`, "--porcelain", "--", filePath],
      { encoding: "utf8" },
    );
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
        originalPath = entry.slice("filename ".length);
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

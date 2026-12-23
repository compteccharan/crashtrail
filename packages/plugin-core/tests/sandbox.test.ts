import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { DaytonaSandboxRunner } from "../src/sandbox/daytona.js";
import { LocalSandboxRunner } from "../src/sandbox/local.js";
import { createGitRepoWithBug } from "./helpers.js";

describe("sandbox runners", () => {
  it("reproduces a crash by running a failing command at the requested commit", async () => {
    const repo = createGitRepoWithBug();
    writeFileSync(join(repo.repoPath, "fail.js"), "process.exit(1);\n");
    execFileSync("git", ["add", "fail.js"], { cwd: repo.repoPath });
    execFileSync("git", ["commit", "-m", "Add failing script"], { cwd: repo.repoPath });
    const culprit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo.repoPath, encoding: "utf8" }).trim();
    writeFileSync(join(repo.repoPath, "fail.js"), "process.exit(0);\n");
    execFileSync("git", ["add", "fail.js"], { cwd: repo.repoPath });
    execFileSync("git", ["commit", "-m", "Fix failing script"], { cwd: repo.repoPath });

    const runner = new LocalSandboxRunner(repo.repoPath);
    const result = await runner.reproduce({
      command: "node fail.js",
      cwd: repo.repoPath,
      commitSha: culprit,
    });
    expect(result.runner).toBe("local");
    expect(result.exitCode).toBe(1);
  });

  it("provides installed dependencies when the repo path is '.'", async () => {
    const repo = createGitRepoWithBug();
    mkdirSync(join(repo.repoPath, "node_modules", "dep"), { recursive: true });
    writeFileSync(join(repo.repoPath, "node_modules", "dep", "index.js"), "module.exports = 1;\n");

    const previous = process.cwd();
    process.chdir(repo.repoPath);
    try {
      const result = await new LocalSandboxRunner().reproduce({
        command: "node -e \"require('dep')\"",
        cwd: ".",
        commitSha: repo.commitSha,
      });
      expect(result.stderr).toBe("");
      expect(result.exitCode).toBe(0);
    } finally {
      process.chdir(previous);
    }
  });

  it("resolves workspace imports to the culprit commit's source", async () => {
    const { repoPath, culprit } = createWorkspaceRepo();
    const result = await new LocalSandboxRunner(repoPath).reproduce({
      command: "node packages/app/index.js",
      commitSha: culprit,
    });
    expect(result).toMatchObject({ exitCode: 0, stdout: "culprit\n", stderr: "" });
    // The original checkout still runs its own source.
    expect(execFileSync("node", ["packages/app/index.js"], { cwd: repoPath, encoding: "utf8" })).toBe("head\n");
  });

  it("points absolute and package-level workspace links inside the worktree", async () => {
    const { repoPath, culprit } = createWorkspaceRepo();
    rmSync(join(repoPath, "node_modules", "@acme", "lib"));
    const scope = join(repoPath, "packages", "app", "node_modules", "@acme");
    mkdirSync(scope, { recursive: true });
    symlinkSync(join(repoPath, "packages", "lib"), join(scope, "lib"), "dir");

    const result = await new LocalSandboxRunner(repoPath).reproduce({
      command: "node packages/app/index.js",
      commitSha: culprit,
    });
    expect(result).toMatchObject({ exitCode: 0, stdout: "culprit\n", stderr: "" });
  });

  it("keeps relative links to packages outside the repository working", async () => {
    const repo = createGitRepoWithBug();
    const external = mkdtempSync(join(tmpdir(), "crashtrail-external-"));
    writeFileSync(join(external, "index.js"), "module.exports = 'external';\n");
    const modules = join(repo.repoPath, "node_modules");
    mkdirSync(modules);
    // Nested deeper than the worktree root, so the link text only works from the original location.
    const nested = join(modules, "@acme");
    mkdirSync(nested);
    symlinkSync(relative(realpathSync(nested), realpathSync(external)), join(nested, "external"), "dir");

    const previousTmp = process.env.TMPDIR;
    process.env.TMPDIR = mkdtempSync(join(tmpdir(), "crashtrail-tmp-"));
    try {
      const result = await new LocalSandboxRunner(repo.repoPath).reproduce({
        command: "node -p \"require('@acme/external')\"",
        commitSha: repo.commitSha,
      });
      expect(result).toMatchObject({ exitCode: 0, stdout: "external\n" });
    } finally {
      if (previousTmp === undefined) {
        delete process.env.TMPDIR;
      } else {
        process.env.TMPDIR = previousTmp;
      }
    }
  });

  it("does not let the command modify the checkout's installed dependencies", async () => {
    const repo = createGitRepoWithBug();
    const dep = join(repo.repoPath, "node_modules", "dep.js");
    mkdirSync(join(repo.repoPath, "node_modules"));
    writeFileSync(dep, "original");
    const result = await new LocalSandboxRunner(repo.repoPath).reproduce({
      command: "node -e \"require('fs').writeFileSync('node_modules/dep.js', 'changed')\"",
      commitSha: repo.commitSha,
    });
    expect(result.exitCode).toBe(0);
    expect(readFileSync(dep, "utf8")).toBe("original");
  });

  it("does not leak plugin secrets into the test command environment", async () => {
    const repo = createGitRepoWithBug();
    const previous = process.env.ENTIRE_PLUGIN_PRIVATE_KEY;
    process.env.ENTIRE_PLUGIN_PRIVATE_KEY = "super-secret-plugin-key";
    process.env.SENTRY_CLIENT_SECRET = "super-secret-sentry";
    process.env.DAYTONA_API_KEY = "super-secret-daytona";
    try {
      const runner = new LocalSandboxRunner(repo.repoPath);
      const result = await runner.reproduce({
        command:
          "node -e \"const leaked=['ENTIRE_PLUGIN_PRIVATE_KEY','SENTRY_CLIENT_SECRET','DAYTONA_API_KEY'].filter((key)=>process.env[key]); if(leaked.length) { console.error(leaked.join(',')); process.exit(2);} if(!process.env.PATH||!process.env.HOME) process.exit(3);\"",
        cwd: repo.repoPath,
        commitSha: repo.commitSha,
      });
      expect(result.exitCode).toBe(0);
      expect(result.stderr).not.toContain("ENTIRE_PLUGIN_PRIVATE_KEY");
    } finally {
      if (previous === undefined) {
        delete process.env.ENTIRE_PLUGIN_PRIVATE_KEY;
      } else {
        process.env.ENTIRE_PLUGIN_PRIVATE_KEY = previous;
      }
    }
  });

  it("kills the whole process group on timeout", async () => {
    const repo = createGitRepoWithBug();
    const marker = join(mkdtempSync(join(tmpdir(), "crashtrail-pg-")), "alive");
    writeFileSync(marker, "");
    const runner = new LocalSandboxRunner(repo.repoPath);
    const result = await runner.reproduce({
      command: `node -e "const fs=require('fs'); const {spawn}=require('child_process'); spawn(process.execPath,['-e','setInterval(()=>fs.writeFileSync(process.argv[1], String(Date.now())),200)','${marker}'],{stdio:'ignore'}); setInterval(()=>{}, 1000);"`,
      cwd: repo.repoPath,
      commitSha: repo.commitSha,
      timeoutMs: 400,
    });
    expect(result).toMatchObject({ reproduced: false, exitCode: null });
    expect(result.stderr).toMatch(/timed out after 400ms/);
    const first = execFileSync("cat", [marker], { encoding: "utf8" });
    await new Promise((resolve) => setTimeout(resolve, 700));
    const second = execFileSync("cat", [marker], { encoding: "utf8" });
    expect(second).toBe(first);
  });

  it("treats a local command killed by a signal as incomplete", async () => {
    const repo = createGitRepoWithBug();
    const result = await new LocalSandboxRunner(repo.repoPath).reproduce({
      command: "kill -KILL $$",
      commitSha: repo.commitSha,
    });
    expect(result).toMatchObject({ reproduced: false, exitCode: null });
  });

  it.each([{}, { exitCode: null }, { exit_code: null }])(
    "treats a Daytona repro without an exit code as incomplete: %j",
    async (processResult) => {
      const fetchMock: typeof fetch = async (input, init) => {
        const url = String(input);
        if (url.includes("/processes")) {
          const body = JSON.parse(String(init?.body)) as { shellCommand: string };
          return jsonResponse(body.shellCommand === "npm test" ? { ...processResult, stdout: "partial" } : { exitCode: 0 });
        }
        return jsonResponse({ id: "sbx_1", status: "running", toolbox_proxy_url: "https://toolbox.example" });
      };
      const runner = new DaytonaSandboxRunner({ apiKey: "key", apiUrl: "https://api.daytona.test", fetch: fetchMock });
      const result = await runner.reproduce({
        command: "npm test",
        cloneUrl: "https://example.test/repo.git",
        commitSha: "a".repeat(40),
      });
      expect(result).toMatchObject({ reproduced: false, exitCode: null, stdout: "partial" });
    },
  );

  it("requires DAYTONA_API_KEY before calling Daytona", async () => {
    const runner = new DaytonaSandboxRunner({ apiKey: "" });
    await expect(runner.reproduce({ command: "npm test" })).rejects.toThrow(/DAYTONA_API_KEY/);
  });

  it("clones, checks out the culprit commit, runs tests, and destroys the sandbox", async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const fetchMock: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: typeof init?.body === "string" ? init.body : undefined });
      if (method === "POST" && url.endsWith("/sandboxes")) {
        return jsonResponse({ id: "sbx_1", toolbox_proxy_url: "https://toolbox.example" });
      }
      if (method === "GET" && url.includes("/sandboxes/sbx_1")) {
        return jsonResponse({ id: "sbx_1", status: "running", toolbox_proxy_url: "https://toolbox.example" });
      }
      if (method === "POST" && url.includes("/processes")) {
        const body = JSON.parse(String(init?.body)) as { shellCommand: string };
        if (body.shellCommand.includes("git clone")) {
          return jsonResponse({ exitCode: 0, stdout: "cloned", stderr: "" });
        }
        if (body.shellCommand !== "npm test") {
          return jsonResponse({ exitCode: 0, stdout: "installed", stderr: "" });
        }
        return jsonResponse({
          exitCode: 1,
          stdout: "TypeError: Cannot read properties of undefined",
          stderr: "",
        });
      }
      if (method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      return new Response("not found", { status: 404 });
    };

    const runner = new DaytonaSandboxRunner({ apiKey: "daytona-key", apiUrl: "https://api.daytona.test", fetch: fetchMock });
    const result = await runner.reproduce({
      command: "npm test",
      cloneUrl: "https://aws-us-east-2.entire.io/et/acme/checkout.git",
      cloneToken: "clone-token",
      commitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    });
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("TypeError");
    const clone = calls.find((call) => call.body?.includes("git clone"));
    expect(clone?.body).toContain("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(clone?.body).toContain("/workspace/repo");
    expect(calls.some((call) => call.method === "DELETE" && call.url.includes("/sandboxes/sbx_1"))).toBe(true);
  });

  it("destroys the sandbox when waiting for it to start fails", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const fetchMock: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method });
      if (method === "POST" && url.endsWith("/sandboxes")) {
        return jsonResponse({ id: "sbx_wait", toolbox_proxy_url: "https://toolbox.example" });
      }
      if (method === "GET" && url.includes("/sandboxes/sbx_wait")) {
        throw new Error("network down");
      }
      if (method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      return new Response("not found", { status: 404 });
    };
    const runner = new DaytonaSandboxRunner({ apiKey: "daytona-key", apiUrl: "https://api.daytona.test", fetch: fetchMock });
    await expect(
      runner.reproduce({
        command: "npm test",
        cloneUrl: "https://example.test/repo.git",
        commitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      }),
    ).rejects.toThrow(/network down/);
    expect(calls.some((call) => call.method === "DELETE" && call.url.includes("/sandboxes/sbx_wait"))).toBe(true);
  });

  it("fails when clone or checkout exits non-zero", async () => {
    const fetchMock: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "POST" && url.endsWith("/sandboxes")) {
        return jsonResponse({ id: "sbx_clone", toolbox_proxy_url: "https://toolbox.example" });
      }
      if (method === "GET" && url.includes("/sandboxes/sbx_clone")) {
        return jsonResponse({ id: "sbx_clone", status: "running", toolbox_proxy_url: "https://toolbox.example" });
      }
      if (method === "POST" && url.includes("/processes")) {
        return jsonResponse({ exitCode: 128, stdout: "", stderr: "fatal: checkout failed" });
      }
      if (method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      return new Response("not found", { status: 404 });
    };
    const runner = new DaytonaSandboxRunner({ apiKey: "daytona-key", apiUrl: "https://api.daytona.test", fetch: fetchMock });
    await expect(
      runner.reproduce({
        command: "npm test",
        cloneUrl: "https://example.test/repo.git",
        commitSha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      }),
    ).rejects.toThrow(/clone|checkout/i);
  });
});

/** An npm workspace installed at HEAD, where `@acme/lib` exports "culprit" at the culprit commit and "head" at HEAD. */
function createWorkspaceRepo(): { repoPath: string; culprit: string } {
  const { repoPath } = createGitRepoWithBug();
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repoPath, encoding: "utf8" }).trim();
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(repoPath, path)), { recursive: true });
    writeFileSync(join(repoPath, path), content);
  };
  write(".gitignore", "node_modules/\n");
  write("package.json", JSON.stringify({ name: "acme", private: true, workspaces: ["packages/*"] }));
  write("packages/lib/package.json", JSON.stringify({ name: "@acme/lib", version: "1.0.0", main: "index.js" }));
  write("packages/lib/index.js", "module.exports = 'culprit';\n");
  write(
    "packages/app/package.json",
    JSON.stringify({ name: "@acme/app", version: "1.0.0", dependencies: { "@acme/lib": "1.0.0" } }),
  );
  write("packages/app/index.js", "console.log(require('@acme/lib'));\n");
  git("add", ".");
  git("commit", "-m", "Add workspace");
  const culprit = git("rev-parse", "HEAD");
  write("packages/lib/index.js", "module.exports = 'head';\n");
  git("commit", "-am", "Change lib");
  execFileSync("npm", ["install", "--offline", "--no-audit", "--no-fund"], { cwd: repoPath, stdio: "pipe" });
  return { repoPath, culprit };
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

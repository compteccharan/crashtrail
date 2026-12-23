import { constants } from "node:fs";
import { copyFile, mkdir, readdir, readlink, realpath, stat, symlink } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

/**
 * Copies the checkout's installed `node_modules` (root and per package) into a worktree of the same repository.
 * Links to anything in the checkout, such as workspace packages, point at the same path in the worktree, so
 * imports resolve to the worktree's source. `repoRoot` must be the real path of the repository's top level.
 */
export async function copyDependencies(repoRoot: string, worktree: string, dir = "."): Promise<void> {
  const entries = await readdir(join(worktree, dir), { withFileTypes: true });
  // A node_modules directory committed to the repository is already at the right revision.
  if (!entries.some((entry) => entry.name === "node_modules")) {
    const modules = join(dir, "node_modules");
    if (await isDirectory(join(repoRoot, modules))) {
      await copyTree(repoRoot, worktree, modules);
    }
  }
  await settleAll(
    entries
      .filter((entry) => entry.isDirectory() && entry.name !== "node_modules" && entry.name !== ".git")
      .map((entry) => copyDependencies(repoRoot, worktree, join(dir, entry.name))),
  );
}

async function copyTree(repoRoot: string, worktree: string, dir: string): Promise<void> {
  await mkdir(join(worktree, dir));
  const entries = await readdir(join(repoRoot, dir), { withFileTypes: true });
  await settleAll(
    entries.map(async (entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        await copyTree(repoRoot, worktree, path);
      } else if (entry.isSymbolicLink()) {
        await symlink(await linkTarget(repoRoot, worktree, path), join(worktree, path));
      } else if (entry.isFile()) {
        // Copy-on-write where the filesystem supports it, otherwise a plain copy.
        await copyFile(join(repoRoot, path), join(worktree, path), constants.COPYFILE_FICLONE);
      }
    }),
  );
}

async function linkTarget(repoRoot: string, worktree: string, path: string): Promise<string> {
  const target = await readlink(join(repoRoot, path));
  const parent = join(repoRoot, path, "..");
  if (!isAbsolute(target)) {
    // Relative links within the repository mean the same thing in the worktree; others only work from the original.
    return isInside(repoRoot, resolve(parent, target)) ? target : resolve(await realpath(parent), target);
  }
  const absolute = await realpath(target).catch(() => target);
  return isInside(repoRoot, absolute) ? join(worktree, relative(repoRoot, absolute)) : absolute;
}

function isInside(root: string, path: string): boolean {
  const fromRoot = relative(root, path);
  return fromRoot !== ".." && !fromRoot.startsWith(`..${sep}`) && !isAbsolute(fromRoot);
}

async function isDirectory(path: string): Promise<boolean> {
  return stat(path).then(
    (stats) => stats.isDirectory(),
    () => false,
  );
}

/** Waits for every task even when one fails, so nothing is still writing when the worktree is removed. */
async function settleAll(tasks: Promise<void>[]): Promise<void> {
  for (const result of await Promise.allSettled(tasks)) {
    if (result.status === "rejected") {
      throw result.reason;
    }
  }
}

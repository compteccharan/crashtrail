/**
 * POSIX shell run at the root of a fresh clone. Picks the install command from the lockfile, and does
 * nothing when there is no root package.json. Exits with the install command's status.
 */
export const DEFAULT_SETUP_COMMAND = `if [ ! -f package.json ]; then
  echo "no package.json at the repository root; skipping dependency install"
elif [ -f pnpm-lock.yaml ]; then
  command -v pnpm >/dev/null || corepack enable pnpm || npm install -g pnpm
  pnpm install --frozen-lockfile
elif [ -f yarn.lock ]; then
  command -v yarn >/dev/null || corepack enable yarn || npm install -g yarn
  if grep -q '^__metadata:' yarn.lock; then
    yarn install --immutable
  else
    yarn install --frozen-lockfile
  fi
elif [ -f bun.lock ] || [ -f bun.lockb ]; then
  command -v bun >/dev/null || npm install -g bun
  bun install --frozen-lockfile
elif [ -f package-lock.json ] || [ -f npm-shrinkwrap.json ]; then
  npm ci
else
  npm install
fi`;

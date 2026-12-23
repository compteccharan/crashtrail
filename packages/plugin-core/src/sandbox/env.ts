const ALLOWED_ENV_KEYS = [
  "PATH",
  "HOME",
  "CI",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TMPDIR",
  "TMP",
  "TEMP",
  "USER",
  "LOGNAME",
  "TERM",
] as const;

const ALLOWED = new Set<string>(ALLOWED_ENV_KEYS);

export function sandboxEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { CI: "true" };
  for (const key of ALLOWED_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) {
      env[key] = value;
    }
  }
  if (!env.PATH) {
    env.PATH = "/usr/local/bin:/usr/bin:/bin";
  }
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (ALLOWED.has(key)) {
        env[key] = value;
      }
    }
  }
  return env;
}

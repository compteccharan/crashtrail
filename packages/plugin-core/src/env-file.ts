import { loadEnvFile } from "node:process";

/** Loads `.env` from the working directory. Variables that are already set win; a missing file is fine. */
export function loadDotEnv(path = ".env"): void {
  try {
    loadEnvFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
}

#!/usr/bin/env node
import { loadConfig } from "./config.js";
import { loadDotEnv } from "./env-file.js";
import { createCrashTrailRuntime } from "./runtime.js";

loadDotEnv();
const config = loadConfig();
const runtime = createCrashTrailRuntime(config);

runtime.server.listen(config.port, () => {
  console.log(`CrashTrail plugin-core listening on :${config.port}`);
});

#!/usr/bin/env node
import { EntireWebhookVerifier } from "./webhooks/entire.js";
import { loadConfig } from "./config.js";
import { createPluginServer } from "./server.js";

const config = loadConfig();
const verifier = new EntireWebhookVerifier({ slug: config.slug });
const server = createPluginServer({
  slug: config.slug,
  ...(config.sentryClientSecret ? { sentryClientSecret: config.sentryClientSecret } : {}),
  entireVerifier: verifier,
  onEntire: (delivery) => {
    console.log(`entire ${delivery.event.type} ${delivery.delivery_id}`);
  },
  onSentry: (crash) => {
    console.log(`sentry ${crash.resource}.${crash.action} frames=${crash.frames.length}`);
  },
});

server.listen(config.port, () => {
  console.log(`CrashTrail plugin-core listening on :${config.port}`);
});

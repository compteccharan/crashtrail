// The Vercel entry. src/index.ts is the local one.
// The imports are dynamic so that this runs first: Node only maps stack frames back to src/*.ts, which
// CrashTrail blames, for modules loaded after source maps are on.
process.setSourceMapsEnabled(true);

await import("../src/instrument.js"); // Must stay first: Sentry starts before anything else loads.
const { createApp } = await import("../src/app.js");

export default createApp();

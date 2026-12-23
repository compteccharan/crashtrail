import { internalMutation } from "./_generated/server";
import { SEED_INCIDENTS, SEED_PATTERNS } from "./lib/seedData";

/** Adds or refreshes the seeded rows. Safe to run again: `npm run seed`. */
export const seed = internalMutation({
  args: {},
  handler: async (ctx) => {
    for (const incident of SEED_INCIDENTS) {
      const existing = await ctx.db
        .query("incidents")
        .withIndex("by_scenario", (q) => q.eq("scenario", incident.scenario))
        .unique();
      if (existing) {
        await ctx.db.replace(existing._id, incident);
      } else {
        await ctx.db.insert("incidents", incident);
      }
    }

    for (const pattern of SEED_PATTERNS) {
      const existing = await ctx.db
        .query("crashPatterns")
        .withIndex("by_key", (q) => q.eq("key", pattern.key))
        .unique();
      if (existing) {
        // Keep the count: live runs add to it.
        await ctx.db.replace(existing._id, { ...pattern, timesSeen: existing.timesSeen });
      } else {
        await ctx.db.insert("crashPatterns", pattern);
      }
    }
    return { incidents: SEED_INCIDENTS.length, patterns: SEED_PATTERNS.length };
  },
});

import { internalQuery, query } from "./_generated/server";
import { scenarioValidator } from "./lib/scenarios";

/** All incidents, newest first. */
export const list = query({
  args: {},
  handler: async (ctx) => await ctx.db.query("incidents").order("desc").take(100),
});

export const byScenario = internalQuery({
  args: { scenario: scenarioValidator },
  handler: async (ctx, { scenario }) =>
    await ctx.db
      .query("incidents")
      .withIndex("by_scenario", (q) => q.eq("scenario", scenario))
      .unique(),
});

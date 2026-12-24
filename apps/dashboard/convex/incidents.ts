import { v } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server";
import { scenarioValidator } from "./lib/scenarios";
import { SANDBOX_REPRO_NOTE } from "./lib/seedData";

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

/**
 * Records a successful live Daytona reproduction on the scenario's incident, so the Incidents page shows
 * the real sandbox result. The local reproOutput stays as it is, because fallback runs quote it.
 */
export const recordSandboxRepro = internalMutation({
  args: { scenario: scenarioValidator, runId: v.string(), detail: v.string() },
  handler: async (ctx, { scenario, runId, detail }) => {
    const incident = await ctx.db
      .query("incidents")
      .withIndex("by_scenario", (q) => q.eq("scenario", scenario))
      .unique();
    if (!incident) {
      return;
    }
    await ctx.db.patch(incident._id, {
      reproStatus: "reproduced",
      sandboxRepro: { output: detail, runId },
      timeline: incident.timeline.map((entry) =>
        entry.step === "reproduced" ? { ...entry, status: "done" as const, note: SANDBOX_REPRO_NOTE } : entry,
      ),
    });
  },
});

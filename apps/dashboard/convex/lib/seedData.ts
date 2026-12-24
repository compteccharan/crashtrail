import type { WithoutSystemFields } from "convex/server";
import type { Doc } from "../_generated/dataModel";
import { COUPON_PROMPT, INVOICE_PROMPT } from "./prompts";

/** Badge on the Incidents page for an incident reproduced in a real sandbox. */
export const SANDBOX_REPRO_NOTE = "Reproduced in a Daytona sandbox";

// Real data only. Leave out anything that has not been verified.

const TRAIL_URL = "https://entire.com/gh/compteccharan/-/trails/31";
const PR_URL = "https://github.com/compteccharan/crashtrail/pull/2";

export const SEED_INCIDENTS: WithoutSystemFields<Doc<"incidents">>[] = [
  {
    title: "VIP coupon without a discount crashes checkout",
    scenario: "vip-coupon",
    sentryIssueId: "CRASHTRAIL-DEMO-1",
    sentryEventId: "7d87ff87513c4921909b6cb6b197b3c5",
    sentryIssueUrl: "https://charancodes.sentry.io/issues/CRASHTRAIL-DEMO-1",
    errorType: "TypeError",
    errorMessage: "Cannot read properties of undefined (reading 'type')",
    endpoint: "POST /checkout/apply-coupon",
    frameFile: "apps/demo-target/src/checkout.ts",
    frameLine: 16,
    frameCode: "const type = coupon.discount.type;",
    blamedCommitSha: "8e8a7852e2fbb2fc11d3335c98571573b1da9902",
    blamedCommitMessage: "Add coupon discount endpoint with demo crash on missing discount",
    checkpointId: "01MAGG86728C9T65FZ8CQF18B0",
    trailUrl: TRAIL_URL,
    prUrl: PR_URL,
    culpritPrompt: COUPON_PROMPT,
    transcriptSnippet: "or the code assuming coupon.discount is always there.",
    reproStatus: "reproduced",
    reproOutput:
      'Sent the demo payload (coupon VIP20 with no discount) to a local demo target, not a sandbox, with Sentry reporting off. POST /checkout/apply-coupon returned HTTP 500 {"error":"Internal server error"}.',
    sandboxRepro: {
      output:
        'Reproduced in a Daytona sandbox at 8e8a785 in 8.2s. POST http://localhost:4000/checkout/apply-coupon 500 {"error":"Internal server error"} Crashed as expected. Sentry fingerprint: ["demo", "coupon-1798114022422"]',
      runId: "vip-coupon-09de9eea-a282-4583-a57b-eae91fd5bc6d",
    },
    diagnosis:
      "The endpoint checks coupon.code but never checks coupon.discount. A coupon without a discount passes validation, then reading coupon.discount.type throws. The prompt asked for this bug on purpose, for the demo.",
    fixProposal: {
      summary:
        "Proposal, not applied: check coupon.discount before reading it, and return a 400 when it is missing, like the endpoint's other validation errors.",
      diff: `--- a/apps/demo-target/src/checkout.ts
+++ b/apps/demo-target/src/checkout.ts
@@ -12,6 +12,10 @@
     res.status(400).json({ error: "coupon.code is required" });
     return;
   }
+  if (!coupon.discount) {
+    res.status(400).json({ error: "coupon.discount is required" });
+    return;
+  }
 
   const type = coupon.discount.type;
   const value = coupon.discount.value;
`,
    },
    timeline: [
      { step: "triggered", status: "done" },
      { step: "sentry_caught", status: "done", note: "Sentry issue CRASHTRAIL-DEMO-1" },
      { step: "blamed", status: "done" },
      { step: "checkpoint_found", status: "done" },
      { step: "reproduced", status: "done", note: SANDBOX_REPRO_NOTE },
      { step: "fix_ready", status: "done", note: "Proposal only, not applied" },
    ],
  },
  {
    title: "Guest checkout without a billing profile crashes invoices",
    scenario: "guest-invoice",
    sentryIssueId: "CRASHTRAIL-DEMO-15",
    sentryEventId: "d63ed06f46b041c5bc8eff1c86fa6390",
    sentryIssueUrl: "https://charancodes.sentry.io/issues/170519171/",
    errorType: "TypeError",
    errorMessage: "Cannot read properties of undefined (reading 'timezone')",
    endpoint: "POST /invoices/format-customer",
    frameFile: "apps/demo-target/src/invoices.ts",
    frameLine: 24,
    frameCode: "const timeZone = customer.billingProfile.timezone.trim();",
    blamedCommitSha: "eb3eaed1933a21af37099ca016496151b0a40bb0",
    blamedCommitMessage: "Add customer invoice formatter with demo crash on guest checkouts",
    checkpointId: "01MAGGBYB36CWJ5973Z3050C4P",
    trailUrl: TRAIL_URL,
    prUrl: PR_URL,
    culpritPrompt: INVOICE_PROMPT,
    transcriptSnippet:
      "please leave a realistic slip in where the code just reads customer.billingProfile.timezone without checking",
    reproStatus: "reproduced",
    reproOutput:
      'Sent the demo payload (a guest customer with no billingProfile) to a local demo target, not a sandbox, with Sentry reporting off. POST /invoices/format-customer returned HTTP 500 {"error":"Internal server error"}.',
    sandboxRepro: {
      output:
        'Reproduced in a Daytona sandbox at eb3eaed in 8.5s. POST http://localhost:4000/invoices/format-customer 500 {"error":"Internal server error"} Crashed as expected. Sentry fingerprint: ["demo", "invoice-1798080278423"]',
      runId: "guest-invoice-a4301546-8f91-4d91-8674-34fb2ccd42dc",
    },
    diagnosis:
      "The endpoint checks customer.name but never checks customer.billingProfile. Guest checkouts can have no billing profile, so reading its timezone throws. A null timezone throws too, on the trim() call. The prompt asked for this bug on purpose, for the demo.",
    fixProposal: {
      summary:
        "Proposal, not applied: guard customer.billingProfile and its timezone, and show the invoice date in UTC when there is no time zone, so guests still get an invoice.",
      diff: `--- a/apps/demo-target/src/invoices.ts
+++ b/apps/demo-target/src/invoices.ts
@@ -21,7 +21,7 @@
     return;
   }
 
-  const timeZone = customer.billingProfile.timezone.trim();
+  const timeZone = customer.billingProfile?.timezone?.trim() ?? "UTC";
   if (!isTimeZone(timeZone)) {
     res.status(400).json({ error: "customer.billingProfile.timezone must be an IANA time zone" });
     return;
`,
    },
    timeline: [
      { step: "triggered", status: "done" },
      { step: "sentry_caught", status: "done", note: "Sentry issue CRASHTRAIL-DEMO-15" },
      { step: "blamed", status: "done" },
      { step: "checkpoint_found", status: "done" },
      { step: "reproduced", status: "done", note: SANDBOX_REPRO_NOTE },
      { step: "fix_ready", status: "done", note: "Proposal only, not applied" },
    ],
  },
];

export const SEED_PATTERNS: WithoutSystemFields<Doc<"crashPatterns">>[] = [
  {
    key: "unguarded-nested-object",
    title: "Nested object read without a guard",
    description:
      "A request handler validates some fields, then reads a property of an optional nested object without checking that the object exists. Requests that leave it out throw TypeError: Cannot read properties of undefined. Seen with coupon.discount and customer.billingProfile.",
    timesSeen: 2, // One for each seeded incident. Live playground crashes add to it.
    scenarios: ["vip-coupon", "guest-invoice"],
  },
];

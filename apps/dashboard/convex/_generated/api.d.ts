/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as incidents from "../incidents.js";
import type * as lib_ai from "../lib/ai.js";
import type * as lib_demoTarget from "../lib/demoTarget.js";
import type * as lib_md5 from "../lib/md5.js";
import type * as lib_daytona from "../lib/daytona.js";
import type * as lib_prompts from "../lib/prompts.js";
import type * as lib_repro from "../lib/repro.js";
import type * as lib_scenarios from "../lib/scenarios.js";
import type * as lib_seedData from "../lib/seedData.js";
import type * as lib_sentry from "../lib/sentry.js";
import type * as lib_steps from "../lib/steps.js";
import type * as patterns from "../patterns.js";
import type * as playground from "../playground.js";
import type * as seed from "../seed.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  incidents: typeof incidents;
  "lib/ai": typeof lib_ai;
  "lib/demoTarget": typeof lib_demoTarget;
  "lib/daytona": typeof lib_daytona;
  "lib/md5": typeof lib_md5;
  "lib/prompts": typeof lib_prompts;
  "lib/repro": typeof lib_repro;
  "lib/scenarios": typeof lib_scenarios;
  "lib/seedData": typeof lib_seedData;
  "lib/sentry": typeof lib_sentry;
  "lib/steps": typeof lib_steps;
  patterns: typeof patterns;
  playground: typeof playground;
  seed: typeof seed;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};

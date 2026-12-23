import { ConvexReactClient } from "convex/react";

export type ConvexSetup =
  | { client: ConvexReactClient }
  | { client: null; reason: "not_configured" | "invalid_url" };

/** Never throws: a missing or broken URL only means the dashboard uses its bundled data. */
export function createConvexClient(url: string | undefined): ConvexSetup {
  const address = url?.trim();
  if (!address) {
    return { client: null, reason: "not_configured" };
  }
  try {
    return { client: new ConvexReactClient(address) };
  } catch (error) {
    console.warn("VITE_CONVEX_URL is not a valid Convex URL. Using bundled data.", error);
    return { client: null, reason: "invalid_url" };
  }
}

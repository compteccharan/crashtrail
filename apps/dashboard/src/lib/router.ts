import { useSyncExternalStore } from "react";

// Hash routes, so any static host works without rewrite rules.

export type Route =
  | { page: "incidents" }
  | { page: "incident"; scenario: string }
  | { page: "playground" }
  | { page: "plugin" };

export function parseRoute(hash: string): Route {
  const [page, id] = hash.replace(/^#?\/?/, "").split("/");
  if (page === "incidents" && id) {
    return { page: "incident", scenario: id };
  }
  if (page === "playground" || page === "plugin") {
    return { page };
  }
  return { page: "incidents" };
}

export const incidentHref = (scenario: string) => `#/incidents/${scenario}`;

function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

export function useRoute(): Route {
  return parseRoute(useSyncExternalStore(subscribe, () => window.location.hash));
}

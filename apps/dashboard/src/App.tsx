import { useEffect } from "react";
import { Header } from "./components/Header";
import { useRoute, type Route } from "./lib/router";
import { IncidentPage } from "./pages/IncidentPage";
import { IncidentsPage } from "./pages/IncidentsPage";
import { PlaygroundPage } from "./pages/PlaygroundPage";
import { PluginPage } from "./pages/PluginPage";

const TITLES: Record<Route["page"], string> = {
  incidents: "Incidents",
  incident: "Incident trace",
  playground: "Playground",
  plugin: "Plugin",
};

export function App() {
  const route = useRoute();
  const path = route.page === "incident" ? `incident/${route.scenario}` : route.page;

  useEffect(() => {
    document.title = `${TITLES[route.page]} · CrashTrail`;
    window.scrollTo(0, 0);
  }, [path, route.page]);

  return (
    <>
      <Header route={route} />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
        {route.page === "incidents" && <IncidentsPage />}
        {route.page === "incident" && <IncidentPage scenario={route.scenario} />}
        {route.page === "playground" && <PlaygroundPage />}
        {route.page === "plugin" && <PluginPage />}
      </main>
    </>
  );
}

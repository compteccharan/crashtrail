import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { readAuthKitConfig } from "./auth/config";
import { DashboardProvider } from "./data/DashboardData";
import "./index.css";
import { createConvexClient } from "./lib/convexClient";

const setup = createConvexClient(import.meta.env.VITE_CONVEX_URL);
const authKit = readAuthKitConfig(import.meta.env.VITE_WORKOS_CLIENT_ID, import.meta.env.VITE_WORKOS_REDIRECT_URI);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <DashboardProvider setup={setup} authKit={authKit}>
      <App />
    </DashboardProvider>
  </StrictMode>,
);

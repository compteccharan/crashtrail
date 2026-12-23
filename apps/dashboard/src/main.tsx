import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { DashboardProvider } from "./data/DashboardData";
import "./index.css";
import { createConvexClient } from "./lib/convexClient";

const setup = createConvexClient(import.meta.env.VITE_CONVEX_URL);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <DashboardProvider setup={setup}>
      <App />
    </DashboardProvider>
  </StrictMode>,
);

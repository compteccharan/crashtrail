import "./instrument.js"; // Must stay first: Sentry starts before anything else loads.
import { createApp } from "./app.js";

const port = Number(process.env.PORT) || 4000;

createApp().listen(port, (error) => {
  if (error) {
    throw error;
  }
  console.log(`CrashTrail demo target listening on :${port}`);
});

import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

beforeEach(() => {
  window.location.hash = "";
  document.documentElement.dataset.theme = "dark";
  localStorage.clear();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {}); // jsdom does not implement it.
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

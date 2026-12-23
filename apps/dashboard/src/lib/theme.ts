import { useState } from "react";

export type Theme = "dark" | "light";

const STORAGE_KEY = "crashtrail-theme"; // Also read by the inline script in index.html.

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === "light" ? "light" : "dark",
  );

  const toggle = () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage can be blocked. The theme still changes for this visit.
    }
    setTheme(next);
  };

  return { theme, toggle };
}

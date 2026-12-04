import { create } from "zustand";

import { themeStorageKeys, type ThemeMode } from "@/lib/theme";

interface ThemeState {
  theme: ThemeMode;
  isMounted: boolean;
  initTheme: () => void;
  syncTheme: () => void;
  toggleTheme: () => void;
  setTheme: (theme: ThemeMode) => void;
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: "light",
  isMounted: false,

  initTheme: () => {
    if (typeof window !== "undefined" && !get().isMounted) get().syncTheme();
  },

  syncTheme: () => {
    let storedTheme: string | null | undefined;
    try {
      storedTheme = themeStorageKeys.map(key => localStorage.getItem(key))
        .find(value => value === "light" || value === "dark");
    } catch {}
    const theme = storedTheme === "light" || storedTheme === "dark"
      ? storedTheme
      : window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    document.documentElement.classList.toggle("dark", theme === "dark");
    set({ theme, isMounted: true });
  },

  toggleTheme: () => {
    const current = get().theme;
    const next: ThemeMode = current === "dark" ? "light" : "dark";
    get().setTheme(next);
  },

  setTheme: (newTheme: ThemeMode) => {
    if (typeof window !== "undefined") {
      // Apply DOM class immediately before any storage operations
      document.documentElement.classList.toggle("dark", newTheme === "dark");

      try {
        localStorage.setItem(themeStorageKeys[0], newTheme);
      } catch {
        // ignore storage errors in restricted mobile environments
      }
    }
    set({ theme: newTheme });
  },
}));

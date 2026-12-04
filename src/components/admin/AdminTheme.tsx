"use client";

import { Moon, Sun } from "lucide-react";
import { useThemeStore } from "@/lib/store/useThemeStore";
import "./admin-theme.css";

export function AdminThemeProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  return <div data-admin-theme className="min-h-screen">{children}</div>;
}

export function AdminThemeToggle() {
  const light = useThemeStore(state => state.theme === "light");
  const toggleTheme = useThemeStore(state => state.toggleTheme);
  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={light ? "Switch to dark mode" : "Switch to light mode"}
      title={light ? "Switch to dark mode" : "Switch to light mode"}
      className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
    >
      {light ? <Moon className="h-5 w-5" /> : <Sun className="h-5 w-5" />}
    </button>
  );
}

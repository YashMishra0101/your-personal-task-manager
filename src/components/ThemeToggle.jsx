import React from "react";
import { useTasks } from "../context/TaskContext";
import { Moon, Sun } from "lucide-react";

export default function ThemeToggle() {
  const { theme, toggleTheme } = useTasks();

  return (
    <button
      onClick={toggleTheme}
      className="p-2.5 rounded-full border border-border bg-surface text-foreground transition-colors hover:bg-secondary"
      aria-label="Dark mode"
      aria-pressed={theme === "dark"}
    >
      {theme === "dark" ? <Sun size={20} /> : <Moon size={20} />}
    </button>
  );
}

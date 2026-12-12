"use client";

import { Moon, Sun } from "lucide-react";
import { ThemeProvider as NextThemes, useTheme } from "next-themes";
import type { ReactNode } from "react";

/** Remembers light or dark in this browser. Light is the starting look. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  return (
    <NextThemes attribute="class" defaultTheme="light" enableSystem={false} disableTransitionOnChange>
      {children}
    </NextThemes>
  );
}

/** Sun and moon swap places. The new look opens out from the button in a circle. */
export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();

  const flip = (event: React.MouseEvent<HTMLButtonElement>) => {
    const next = resolvedTheme === "dark" ? "light" : "dark";
    const box = event.currentTarget.getBoundingClientRect();
    const root = document.documentElement;
    root.style.setProperty("--reveal-x", `${box.left + box.width / 2}px`);
    root.style.setProperty("--reveal-y", `${box.top + box.height / 2}px`);
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (calm || !document.startViewTransition) setTheme(next);
    else document.startViewTransition(() => setTheme(next));
  };

  return (
    <button
      type="button"
      onClick={flip}
      aria-label="Switch between light and dark"
      title="Light or dark"
      className="relative flex size-9 items-center justify-center overflow-hidden rounded-full border border-border bg-card text-foreground/80 transition-[background-color,border-color,transform] duration-200 outline-none hover:border-foreground/30 hover:text-foreground focus-visible:ring-2 focus-visible:ring-foreground/60 active:scale-90"
    >
      <Sun className="absolute size-4 transition-all duration-500 ease-out dark:scale-0 dark:-rotate-90 dark:opacity-0" />
      <Moon className="absolute size-4 scale-0 rotate-90 opacity-0 transition-all duration-500 ease-out dark:scale-100 dark:rotate-0 dark:opacity-100" />
    </button>
  );
}

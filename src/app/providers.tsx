"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider, useTheme } from "next-themes";
import { useEffect, useState, type ReactNode } from "react";
import { readThemeFromQuery, stripThemeFromUrl } from "@/lib/theme-sync";

/**
 * On mount, applies `?theme=dark|light` received from BitLab (or another
 * nexus app) then strips the param. Mounted *inside* `ThemeProvider` to
 * access next-themes' `setTheme`.
 */
function ThemeQuerySync() {
  const { setTheme } = useTheme();
  useEffect(() => {
    const hint = readThemeFromQuery(window.location.search);
    if (hint) {
      setTheme(hint);
      stripThemeFromUrl();
    }
  }, [setTheme]);
  return null;
}

/**
 * Global providers mounted from `app/layout.tsx` (server component).
 *
 * - `ThemeProvider` must live ABOVE any root `"use client"` boundary:
 *   its anti-FOUC `<script>` is rendered into the initial HTML by SSR
 *   (the component is a client one but invoked from a server layout,
 *   so React Server Component provides its initial markup). Otherwise
 *   React warns "Encountered a script tag while rendering React
 *   component" because the script is injected at client runtime and
 *   never executes.
 * - `QueryClientProvider` is centralized here to share a single cache
 *   across all app segments. The instance is memoized via
 *   `useState(() => new ...)` to survive re-renders.
 */
export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 15_000, refetchOnWindowFocus: false },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
        <ThemeQuerySync />
        {children}
      </ThemeProvider>
    </QueryClientProvider>
  );
}

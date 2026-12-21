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

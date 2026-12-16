"use client";

import { type ReactNode } from "react";
import { useBitQuest } from "@/lib/bitquest/store";
import { useMe, useSessionHydration } from "@/lib/bitquest/hooks";
import { AppShell } from "./app-shell";
import { AuthScreen } from "./auth-screen";
import { LoadingState } from "./ui-bits";

/**
 * Shared wrapper for the logged-in app pages (/ keeps its own SPA version).
 * - Hydrates the session from localStorage.
 * - Shows AuthScreen when there is no session.
 * - Loads the user profile (useMe).
 * - Wraps pages in AppShell (header, nav, footer).
 *
 * `ThemeProvider` and `QueryClientProvider` are now provided by
 * `src/app/providers.tsx` (mounted in the root layout). Isolating them
 * up there avoids the React "Encountered a script tag..." warning emitted
 * by next-themes' anti-FOUC `<script>` when ThemeProvider lives
 * sous un boundary `"use client"`.
 */
function AppGate({ children }: { children: ReactNode }) {
  useSessionHydration();
  const sessionReady = useBitQuest((s) => s.sessionReady);
  const userId = useBitQuest((s) => s.userId);

  const { data, isLoading, isError } = useMe();

  if (!sessionReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <LoadingState label="Initialisation de BitQuest…" />
      </div>
    );
  }

  if (!userId) {
    return <AuthScreen />;
  }

  if (isLoading && !data) {
    return (
      <AppShell>
        <LoadingState label="Chargement de ton profil d'aventurier…" />
      </AppShell>
    );
  }

  if (isError && !data) {
    return (
      <AppShell>
        <LoadingState label="Session expirée — recharge la page…" />
      </AppShell>
    );
  }

  return <AppShell>{children}</AppShell>;
}

export function AppLayoutClient({ children }: { children: ReactNode }) {
  return <AppGate>{children}</AppGate>;
}

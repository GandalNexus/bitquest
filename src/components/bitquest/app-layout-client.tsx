"use client";

import { type ReactNode } from "react";
import { useBitQuest } from "@/lib/bitquest/store";
import { useMe, useSessionHydration } from "@/lib/bitquest/hooks";
import { AppShell } from "./app-shell";
import { AuthScreen } from "./auth-screen";
import { LoadingState } from "./ui-bits";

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

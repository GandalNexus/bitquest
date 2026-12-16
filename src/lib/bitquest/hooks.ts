"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, loadStoredSession, clearStoredSession, type Role } from "./client";
import { useBitQuest } from "./store";
import { useEffect } from "react";

const ROLE_RANK: Record<Role, number> = { APPRENTICE: 0, EDITOR: 1, ADMIN: 2 };

function roleOf(value: unknown): Role {
  return value === "ADMIN" || value === "EDITOR" || value === "APPRENTICE"
    ? value
    : "APPRENTICE";
}

/** Current user's role (APPRENTICE default when no session). */
export function useRole(): Role {
  const user = useBitQuest((s) => s.user);
  return roleOf(user?.role);
}

/** `true` if role ≥ EDITOR (EDITOR or ADMIN). */
export function useIsEditor(): boolean {
  return ROLE_RANK[useRole()] >= ROLE_RANK.EDITOR;
}

/** `true` if role === ADMIN. */
export function useIsAdmin(): boolean {
  return useRole() === "ADMIN";
}

export function useHasSession() {
  const userId = useBitQuest((s) => s.userId);
  const sessionReady = useBitQuest((s) => s.sessionReady);
  return sessionReady && !!userId;
}

/** Expired or invalid session (401) → automatic cleanup. */
function useSessionGuard(hasError: boolean) {
  const logout = useBitQuest((s) => s.logout);
  useEffect(() => {
    if (hasError) {
      clearStoredSession();
      logout();
    }
  }, [hasError, logout]);
}

/** Profile + badges + events: synced with the global Zustand store. */
export function useMe() {
  const enabled = useHasSession();
  const setUser = useBitQuest((s) => s.setUser);
  const query = useQuery({
    queryKey: ["me"],
    queryFn: api.me,
    enabled,
    retry: 1,
  });
  useSessionGuard(query.isError);
  useEffect(() => {
    if (query.data?.user) setUser(query.data.user);
  }, [query.data, setUser]);
  return query;
}

export function useQuests() {
  const enabled = useHasSession();
  return useQuery({
    queryKey: ["quests"],
    queryFn: api.quests,
    enabled,
    retry: 1,
  });
}

export function useQuestDetail(code: string | null) {
  const enabled = useHasSession() && !!code;
  return useQuery({
    queryKey: ["quest", code],
    queryFn: () => api.quest(code as string),
    enabled,
    retry: 1,
  });
}

export function useWallet() {
  const enabled = useHasSession();
  return useQuery({
    queryKey: ["wallet"],
    queryFn: api.wallet,
    enabled,
    retry: 1,
  });
}

/**
 * Current user's BitLab activity stats (I4: the dashboard's
 * "Missions pratiques" tile). Refreshed when a proof
 * has just been consumed via `useInvalidateAll`.
 */
export function useMyBitlabStats() {
  const enabled = useHasSession();
  return useQuery({
    queryKey: ["me", "bitlab-stats"],
    queryFn: api.myBitlabStats,
    enabled,
    retry: 1,
  });
}

/**
 * Current user's attestations (LOT 26/27). Fed by the
 * `quest.completed` → Attestation event-bus handler. Dashboard
 * tile + dedicated `/attestations` page.
 */
export function useMyAttestations() {
  const enabled = useHasSession();
  return useQuery({
    queryKey: ["me", "attestations"],
    queryFn: api.myAttestations,
    enabled,
    retry: 1,
  });
}

/**
 * The user's BitLab attempts (LOT 4). `state` filters on
 * active attempts (mission resume) or all (history).
 * Cache-independent variants by including `state` + `limit` in the key.
 */
export function useMyBitlabAttempts(
  state: "active" | "all" = "all",
  limit = 20,
) {
  const enabled = useHasSession();
  return useQuery({
    queryKey: ["me", "bitlab-attempts", state, limit],
    queryFn: () => api.myBitlabAttempts(state, limit),
    enabled,
    retry: 1,
  });
}

export function useLeaderboard() {
  const enabled = useHasSession();
  return useQuery({
    queryKey: ["leaderboard"],
    queryFn: api.leaderboard,
    enabled,
    retry: 1,
  });
}

/** Invalidates all progression-dependent data (after XP/sats gained). */
export function useInvalidateAll() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["me"] });
    qc.invalidateQueries({ queryKey: ["quests"] });
    qc.invalidateQueries({ queryKey: ["wallet"] });
    qc.invalidateQueries({ queryKey: ["leaderboard"] });
    qc.invalidateQueries({ queryKey: ["me", "bitlab-stats"] });
  };
}

/** Hydrates the session from localStorage on startup. */
export function useSessionHydration() {
  const setSession = useBitQuest((s) => s.setSession);
  const markSessionReady = useBitQuest((s) => s.markSessionReady);
  useEffect(() => {
    const stored = loadStoredSession();
    if (stored) setSession(stored.userId, stored.token);
    markSessionReady();
  }, [setSession, markSessionReady]);
}

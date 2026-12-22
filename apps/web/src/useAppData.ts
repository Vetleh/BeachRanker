import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { Match, Player, PlayerInsights, Ranking, User } from "./types";

const staleAfterMs = 30_000;

export function useAppData(onError: (message: string) => void, path: string) {
  const [user, setUser] = useState<User | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [viewerPlayerId, setViewerPlayerId] = useState<string | null>(null);
  const [rankings, setRankings] = useState<Ranking[]>([]);
  const history = useMatchPages();
  const profile = useMatchPages();
  const resetHistory = history.reset;
  const refreshHistory = history.refresh;
  const resetProfile = profile.reset;
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileInsights, setProfileInsights] = useState<PlayerInsights | null>(null);
  const [profileInsightsLoading, setProfileInsightsLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const pendingRefresh = useRef<AbortController | null>(null);
  const lastRefresh = useRef(0);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState<"change" | "refresh" | null>(null);

  const refreshData = useCallback(
    async (reason: "initial" | "change" | "refresh" = "refresh") => {
      pendingRefresh.current?.abort();
      const controller = new AbortController();
      pendingRefresh.current = controller;
      const { signal } = controller;
      setRefreshing(true);
      lastRefresh.current = Date.now();
      try {
        const [playersResult, rankingsResult] = await Promise.all([
          api.players({ signal }),
          api.rankings({ signal }),
          refreshHistory(),
        ]);
        if (signal.aborted) return;
        setPlayers(playersResult.players);
        setRankings(rankingsResult.rankings);
        setViewerPlayerId(rankingsResult.viewerPlayerId ?? null);
        setRefreshFailed(null);
      } catch (error) {
        if (signal.aborted) return;
        if (reason === "initial") throw error;
        setRefreshFailed(reason);
      } finally {
        if (pendingRefresh.current === controller) {
          pendingRefresh.current = null;
          setRefreshing(false);
        }
      }
    },
    [refreshHistory],
  );

  useEffect(() => {
    if (!user || loading) return;
    function refreshIfStale() {
      if (document.hidden || pendingRefresh.current || Date.now() - lastRefresh.current < staleAfterMs) return;
      void refreshData();
    }
    if (path === "/matches" || path.startsWith("/rankings/")) refreshIfStale();
    window.addEventListener("focus", refreshIfStale);
    window.addEventListener("pageshow", refreshIfStale);
    document.addEventListener("visibilitychange", refreshIfStale);
    return () => {
      window.removeEventListener("focus", refreshIfStale);
      window.removeEventListener("pageshow", refreshIfStale);
      document.removeEventListener("visibilitychange", refreshIfStale);
    };
  }, [loading, path, refreshData, user]);

  const startSession = useCallback(
    async (nextUser: User) => {
      setLoading(true);
      setUser(nextUser);
      try {
        await refreshData("initial");
      } catch (err) {
        if (err instanceof Error) onError(err.message);
      } finally {
        setLoading(false);
      }
    },
    [onError, refreshData],
  );

  useEffect(() => {
    const controller = new AbortController();
    api
      .me({ signal: controller.signal })
      .then(async ({ user: nextUser }) => {
        if (controller.signal.aborted) {
          return;
        }
        setUser(nextUser);
        await refreshData("initial");
      })
      .catch((err: Error) => {
        if (controller.signal.aborted || isAbortError(err)) {
          return;
        }

        if (err.message === "Authentication required" || err.message === "Invalid token") {
          setUser(null);
          return;
        }

        // A data request can fail after authentication succeeds. Keep the
        // session intact so a transient API/database error does not log out
        // the user.
        onError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
      pendingRefresh.current?.abort();
    };
  }, [onError, refreshData]);

  const logout = useCallback(async () => {
    await api.logout();
    pendingRefresh.current?.abort();
    pendingRefresh.current = null;
    setRefreshing(false);
    setRefreshFailed(null);
    setUser(null);
    setPlayers([]);
    setRankings([]);
    setViewerPlayerId(null);
    resetHistory();
    resetProfile();
    setProfileInsights(null);
  }, [resetHistory, resetProfile]);

  const loadProfileMatches = useCallback(
    (playerId: string, fallbackMessage: string) => {
      const controller = new AbortController();
      resetProfile(undefined, playerId);
      setProfileLoading(true);

      api
        .matches(playerId, undefined, { signal: controller.signal })
        .then((result) => {
          if (!controller.signal.aborted) {
            resetProfile(result, playerId);
          }
        })
        .catch((err: Error) => {
          if (!controller.signal.aborted && !isAbortError(err)) {
            onError(err instanceof Error ? err.message : fallbackMessage);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setProfileLoading(false);
          }
        });

      return () => {
        controller.abort();
        resetProfile();
      };
    },
    [onError, resetProfile],
  );

  const loadProfileInsights = useCallback(
    (playerId: string, fallbackMessage: string) => {
      const controller = new AbortController();
      setProfileInsights(null);
      setProfileInsightsLoading(true);

      api
        .playerInsights(playerId, { signal: controller.signal })
        .then((result) => {
          if (!controller.signal.aborted) {
            setProfileInsights(result.insights);
          }
        })
        .catch((err: Error) => {
          if (!controller.signal.aborted && !isAbortError(err)) {
            onError(err instanceof Error ? err.message : fallbackMessage);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setProfileInsightsLoading(false);
          }
        });

      return () => controller.abort();
    },
    [onError],
  );

  return {
    loading,
    user,
    startSession,
    players,
    rankings,
    viewerPlayerId,
    history,
    profile,
    profileLoading,
    profileInsights,
    profileInsightsLoading,
    refreshData,
    refreshFailed,
    refreshing,
    logout,
    loadProfileMatches,
    loadProfileInsights,
  };
}

type MatchPage = { matches: Match[]; hasMore: boolean };
type MatchFilters = Omit<NonNullable<Parameters<typeof api.matches>[1]>, "limit" | "offset">;
const emptyPage: MatchPage = { matches: [], hasMore: false };

function useMatchPages() {
  const [page, setPage] = useState<MatchPage>(emptyPage);
  const [playerId, setPlayerId] = useState<string>();
  const [filters, setFilters] = useState<MatchFilters>({});
  // Refresh must read the latest query without restarting session bootstrap on every keystroke.
  const currentFilters = useRef<MatchFilters>({});
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // Match entry and correction must still see previously loaded results when filtering.
  const [knownMatches, setKnownMatches] = useState<Match[]>([]);
  const pending = useRef<AbortController | null>(null);

  const reset = useCallback((first: MatchPage = emptyPage, playerId?: string) => {
    pending.current?.abort();
    pending.current = null;
    setLoading(false);
    setFailed(false);
    currentFilters.current = {};
    setFilters(currentFilters.current);
    setPlayerId(playerId);
    setPage(first);
    setKnownMatches(first.matches);
  }, []);

  useEffect(() => () => pending.current?.abort(), []);

  const load = useCallback(
    async (next: MatchFilters, current: MatchPage, refresh = false) => {
      pending.current?.abort();
      const controller = new AbortController();
      pending.current = controller;
      setLoading(true);
      setFailed(false);
      try {
        const result = await api.matches(
          playerId,
          { ...next, limit: 200, offset: current.matches.length },
          { signal: controller.signal },
        );
        if (!controller.signal.aborted) {
          setPage({ matches: mergeMatches(current.matches, result.matches), hasMore: result.hasMore });
          setKnownMatches((known) => mergeMatches(known, result.matches));
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (refresh) throw error;
        setFailed(true);
      } finally {
        if (pending.current === controller) {
          pending.current = null;
          setLoading(false);
        }
      }
    },
    [playerId],
  );

  const refresh = useCallback(() => {
    const next = currentFilters.current;
    if (!invalidRange(next)) return load(next, emptyPage, true);
  }, [load]);

  function changeFilters(next: MatchFilters) {
    pending.current?.abort();
    pending.current = null;
    setPage(emptyPage);
    currentFilters.current = next;
    setFilters(next);
    setFailed(false);
    if (invalidRange(next)) {
      setLoading(false);
      return;
    }
    void load(next, emptyPage);
  }

  function loadMore() {
    if (!pending.current && (page.hasMore || failed)) void load(filters, page);
  }

  return {
    ...page,
    knownMatches,
    filters,
    changeFilters,
    invalidRange: invalidRange(filters),
    loading,
    failed,
    loadMore,
    refresh,
    reset,
  };
}

function invalidRange({ fromDate, toDate }: MatchFilters) {
  return Boolean(fromDate && toDate && fromDate > toDate);
}

function mergeMatches(current: Match[], next: Match[]) {
  const byId = new Map(current.map((match) => [match.id, match]));
  for (const match of next) byId.set(match.id, match);
  return [...byId.values()];
}

function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

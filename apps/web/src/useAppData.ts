import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { Match, Player, PlayerInsights, Ranking, User } from "./types";

export function useAppData(onError: (message: string) => void) {
  const [user, setUser] = useState<User | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [viewerPlayerId, setViewerPlayerId] = useState<string | null>(null);
  const [rankings, setRankings] = useState<Ranking[]>([]);
  const history = useMatchPages();
  const profile = useMatchPages();
  const resetHistory = history.reset;
  const resetProfile = profile.reset;
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileInsights, setProfileInsights] = useState<PlayerInsights | null>(null);
  const [profileInsightsLoading, setProfileInsightsLoading] = useState(false);
  const [loading, setLoading] = useState(true);

  const refreshData = useCallback(
    async (signal?: AbortSignal) => {
      const [playersResult, rankingsResult, matchesResult] = await Promise.all([
        api.players({ signal }),
        api.rankings({ signal }),
        api.matches(undefined, { limit: 200, offset: 0 }, { signal }),
      ]);

      if (signal?.aborted) {
        return;
      }

      setPlayers(playersResult.players);
      setRankings(rankingsResult.rankings);
      setViewerPlayerId(rankingsResult.viewerPlayerId ?? null);
      resetHistory(matchesResult);
    },
    [resetHistory],
  );

  const startSession = useCallback(
    async (nextUser: User) => {
      setLoading(true);
      setUser(nextUser);
      try {
        await refreshData();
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
        await refreshData(controller.signal);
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
    };
  }, [onError, refreshData]);

  const logout = useCallback(async () => {
    await api.logout();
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
    logout,
    loadProfileMatches,
    loadProfileInsights,
  };
}

type MatchPage = { matches: Match[]; hasMore: boolean };
type MatchFilters = { search?: string; fromDate?: string; toDate?: string; rating?: "rated" | "unrated" };
const emptyPage: MatchPage = { matches: [], hasMore: false };

function useMatchPages() {
  const [page, setPage] = useState<MatchPage>(emptyPage);
  const [playerId, setPlayerId] = useState<string>();
  const [filters, setFilters] = useState<MatchFilters>({});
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
    setFilters({});
    setPlayerId(playerId);
    setPage(first);
    setKnownMatches(first.matches);
  }, []);

  useEffect(() => () => pending.current?.abort(), []);

  async function load(next: MatchFilters, current: MatchPage) {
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
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setLoading(false);
      }
    }
  }

  function changeFilters(next: MatchFilters) {
    pending.current?.abort();
    pending.current = null;
    setPage(emptyPage);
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

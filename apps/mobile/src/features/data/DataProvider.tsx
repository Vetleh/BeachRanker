import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, AppState } from "react-native";
import type { Match, Player, Ranking } from "@beach-ranker/api-client";
import { useAuthContext } from "../auth/AuthProvider";
import { useLocaleContext } from "../locale/LocaleProvider";
import { mergeMatches } from "./matches";

type MatchScope = "mine" | "all";

function matchPage(scope: MatchScope, offset: number) {
  const page = { limit: 200, offset };
  return scope === "all" ? { ...page, scope } : page;
}

export type DataState = {
  players: Player[];
  rankings: Ranking[];
  viewerPlayerId: string | null;
  matches: Match[];
  matchScope: MatchScope;
  changeMatchScope: (scope: MatchScope) => void;
  matchesHasMore: boolean;
  loading: boolean;
  loadingMoreMatches: boolean;
  revision: number;
  reload: () => void;
  refresh: () => Promise<void>;
  refreshAfterMatchChange: () => Promise<void>;
  matchRefreshFailed: boolean;
  loadMoreMatches: () => Promise<void>;
};

export const DataContext = createContext<DataState | null>(null);

export function AppDataProvider({ children }: { children: ReactNode }) {
  const { api, user } = useAuthContext();
  const { t } = useLocaleContext();
  const [players, setPlayers] = useState<Player[]>([]);
  const [rankings, setRankings] = useState<Ranking[]>([]);
  const [viewerPlayerId, setViewerPlayerId] = useState<string | null>(null);
  const [matches, setMatches] = useState<Match[]>([]);
  const [matchScope, setMatchScope] = useState<MatchScope>("mine");
  const [matchesHasMore, setMatchesHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadingMoreMatches, setLoadingMoreMatches] = useState(false);
  const [matchRefreshFailed, setMatchRefreshFailed] = useState(false);
  const pending = useRef<{ kind: "refresh" | "page"; controller: AbortController } | null>(null);
  const offset = useRef(0);
  const currentScope = useRef<MatchScope>("mine");

  const refresh = useCallback(
    async (scope = currentScope.current) => {
      pending.current?.controller.abort();
      const controller = new AbortController();
      pending.current = { kind: "refresh", controller };
      const { signal } = controller;
      setLoadingMoreMatches(false);
      setLoading(true);
      try {
        const [playersResult, rankingsResult, matchesResult] = await Promise.all([
          api.players({ signal }),
          api.rankings({ signal }),
          api.matches(undefined, matchPage(scope, 0), { signal }),
        ]);

        if (signal.aborted) return;

        setPlayers(playersResult.players);
        setRankings(rankingsResult.rankings);
        setViewerPlayerId(rankingsResult.viewerPlayerId ?? null);
        currentScope.current = scope;
        setMatchScope(scope);
        offset.current = matchesResult.matches.length;
        setMatches(matchesResult.matches);
        setMatchesHasMore(matchesResult.hasMore);
        setMatchRefreshFailed(false);
        setRevision((previous) => previous + 1);
      } catch (error) {
        if (!signal.aborted) throw error;
      } finally {
        if (!signal.aborted) {
          pending.current = null;
          setLoading(false);
        }
      }
    },
    [api],
  );

  async function refreshAfterMatchChange() {
    try {
      await refresh();
    } catch {
      setMatchRefreshFailed(true);
    }
  }

  const loadMoreMatches = useCallback(async () => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = { kind: "page", controller };
    const { signal } = controller;
    setLoadingMoreMatches(true);
    try {
      const result = await api.matches(undefined, matchPage(currentScope.current, offset.current), { signal });
      if (signal.aborted) return;
      offset.current += result.matches.length;
      setMatches((current) => mergeMatches(current, result.matches));
      setMatchesHasMore(result.hasMore && result.matches.length > 0);
    } catch (error) {
      if (!signal.aborted) throw error;
    } finally {
      if (!signal.aborted) {
        pending.current = null;
        setLoadingMoreMatches(false);
      }
    }
  }, [api]);

  function changeMatchScope(scope: MatchScope) {
    if (user?.role !== "ADMIN" || !viewerPlayerId || loading || scope === matchScope) return;
    refresh(scope).catch(() => Alert.alert(t("loadMatchesFailed")));
  }

  const reload = useCallback(() => {
    if (pending.current?.kind === "refresh") return;
    refresh().catch((error: Error) => Alert.alert(t("requestFailed"), error.message));
  }, [refresh, t]);

  useEffect(() => {
    reload();
    let previous = AppState.currentState;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active" && (previous === "inactive" || previous === "background")) reload();
      previous = next;
    });
    return () => {
      subscription.remove();
      pending.current?.controller.abort();
      pending.current = null;
    };
  }, [reload]);

  return (
    <DataContext.Provider
      value={{
        players,
        rankings,
        viewerPlayerId,
        matches,
        matchScope,
        changeMatchScope,
        matchesHasMore,
        loading,
        loadingMoreMatches,
        revision,
        reload,
        refresh,
        refreshAfterMatchChange,
        matchRefreshFailed,
        loadMoreMatches,
      }}
    >
      {children}
    </DataContext.Provider>
  );
}

export function useDataContext() {
  const value = useContext(DataContext);
  if (!value) {
    throw new Error("Data context is not available");
  }
  return value;
}

import { FormEvent, KeyboardEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  CalendarPlus,
  History,
  LogOut,
  RefreshCw,
  Shield,
  Trophy,
  UserRound,
  Users,
  Volleyball,
} from "lucide-react";
import { api, type MatchPayload } from "./api";
import { translate, type Language, type TranslationPath } from "./i18n";
import { getActiveTab, useBrowserRoute, type Tab } from "./router";
import { RatingHistoryChart } from "./features/rankings/RatingHistoryChart";
import { deriveWinner } from "./score";
import type { Match, Player, PlayerGender, PlayerInsights, Ranking, Role, User } from "./types";
import { RankingsView, type RankingFilters } from "./features/rankings/RankingsView";
import { useAppData } from "./useAppData";
import { createMatchSubmitter, DuplicateMatchError, SubmissionStorageError } from "@beach-ranker/api-client";
import {
  hasLiveRank,
  hasSameDayLineup,
  INITIAL_RATING_OPTIONS,
  rankingStatus,
  rotatePartners,
  validateMatchSets,
} from "@beach-ranker/domain";
import { Chat } from "./features/assistant/Chat";
import { McpSettings } from "./features/assistant/McpSettings";
import { ExternalDraft } from "./features/assistant/ExternalDraft";
import { QuickLog } from "./features/matches/QuickLog";
import { initialFields, readDraft, storeDraft, type MatchFields } from "./features/matches/draft";
import { emptySets, normalizeSets, parseEditableScore, type ScoreField } from "./features/matches/model";

export function App() {
  const [language, setLanguage] = useState<Language>(() => {
    const saved = getStoredLanguage();
    return saved === "en" || saved === "no" ? saved : "no";
  });
  const [rankingFilters, setRankingFilters] = useState<RankingFilters>({ search: "", sort: "rank" });
  const [route, navigate] = useBrowserRoute();
  const [previewKey, setPreviewKey] = useState(0);
  const [error, setError] = useState("");
  const showError = useCallback((message: string) => setError(message), []);
  const {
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
  } = useAppData(showError, route.path);
  const { matches, knownMatches } = history;
  const t = (path: TranslationPath, values?: Record<string, string | number>) => translate(language, path, values);
  const activeTab = getActiveTab(route);
  const profilePlayerId = route.name === "player" ? route.playerId : "";
  const selectedProfile = profilePlayerId ? (rankings.find((player) => player.id === profilePlayerId) ?? null) : null;
  const viewer = rankings.find((row) => row.id === viewerPlayerId);
  const showAllMatches = user?.role === "ADMIN" && (!viewerPlayerId || history.filters.scope === "all");
  const rankingPath =
    route.name === "rankings"
      ? route.path
      : (selectedProfile ?? viewer)?.gender === "WOMEN"
        ? "/rankings/women"
        : "/rankings/men";
  useEffect(() => {
    document.documentElement.lang = language === "no" ? "nb" : "en";
  }, [language]);
  const editingMatch =
    route.name === "editMatch" ? (knownMatches.find((match) => match.id === route.matchId) ?? null) : null;

  function changeLanguage(nextLanguage: Language) {
    setLanguage(nextLanguage);
    storeLanguage(nextLanguage);
  }

  function refreshAfterChange() {
    return refreshData("change");
  }

  async function handleLogout() {
    await logout();
    if (user) storeDraft(user.id, null);
    setRankingFilters({ search: "", sort: "rank" });
    setError("");
    navigate("/rankings", { replace: true });
  }

  useEffect(() => {
    if (!user) {
      return;
    }

    if (route.name === "notFound") {
      navigate("/rankings", { replace: true });
      return;
    }

    if ((route.name === "admin" || route.name === "editMatch") && user.role !== "ADMIN") {
      navigate("/rankings", { replace: true });
    }
  }, [navigate, route.name, user]);

  useEffect(() => {
    if (route.name !== "player" || !user || !selectedProfile?.id) {
      return;
    }

    const fallback = translate(language, "errors.loadProfile");
    const cancelMatches = loadProfileMatches(profilePlayerId, fallback);
    const cancelInsights = loadProfileInsights(profilePlayerId, fallback);
    return () => {
      cancelMatches();
      cancelInsights();
    };
  }, [language, loadProfileInsights, loadProfileMatches, route.name, profilePlayerId, selectedProfile?.id, user]);

  if (loading) {
    return <div className="centered">{t("app.loading")}</div>;
  }

  if (!user) {
    return <LoginScreen language={language} onLanguageChange={changeLanguage} t={t} onLogin={startSession} />;
  }

  const tabs: Array<{ id: Tab; label: string; icon: typeof Trophy; adminOnly?: boolean }> = [
    { id: "rankings", label: t("tabs.rankings"), icon: Trophy },
    { id: "matches", label: t("tabs.matches"), icon: History },
    { id: "add", label: t("tabs.addMatch"), icon: CalendarPlus },
    { id: "admin", label: t("tabs.admin"), icon: Shield, adminOnly: true },
  ];

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Volleyball size={25} />
          </div>
          <h1>BeachRanker</h1>
        </div>
        <div className="session">
          <Chat
            key={user.id}
            language={language}
            players={players}
            viewerPlayerId={viewerPlayerId}
            onPreview={({ playedOn, ...draft }) => {
              if ((editingMatch || readDraft(user.id)) && !window.confirm(t("assistant.chatReplace"))) return false;
              storeDraft(user.id, { ...draft, playedAt: playedOn });
              setPreviewKey((key) => key + 1);
              navigate("/matches/new");
            }}
          />
          {(route.name === "rankings" || route.name === "matches") && (
            <button
              className="icon-button"
              type="button"
              aria-label={t("app.refresh")}
              title={t("app.refresh")}
              disabled={refreshing}
              onClick={() => void refreshData()}
            >
              <RefreshCw size={18} />
            </button>
          )}
          <button
            className="icon-button"
            aria-current={route.name === "account" ? "page" : undefined}
            type="button"
            onClick={() => navigate("/account")}
            aria-label={t("account.title")}
          >
            <UserRound size={18} />
            <span>{user.displayName}</span>
          </button>
        </div>
        <nav className="tabs" aria-label={t("app.navigation")}>
          {tabs
            .filter((tab) => !tab.adminOnly || user.role === "ADMIN")
            .map((tab) => {
              const Icon = tab.icon;
              const path = tab.id === "rankings" ? rankingPath : tab.id === "add" ? "/matches/new" : `/${tab.id}`;

              return (
                <button
                  className={activeTab === tab.id ? "tab active" : "tab"}
                  aria-current={activeTab === tab.id ? "page" : undefined}
                  key={tab.id}
                  type="button"
                  onClick={() => navigate(path)}
                >
                  <Icon size={18} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
        </nav>
      </header>

      {error && (
        <button className="alert" type="button" onClick={() => setError("")}>
          {error}
        </button>
      )}

      {refreshFailed && (
        <div className="alert refresh-alert" role="alert">
          {t(refreshFailed === "change" ? "errors.refreshAfterChange" : "errors.refresh")}
          <button type="button" disabled={refreshing} onClick={() => void refreshData(refreshFailed)}>
            {t("errors.retry")}
          </button>
        </div>
      )}
      <main>
        {route.name === "rankings" && (
          <RankingsView
            gender={route.gender}
            rankings={rankings}
            filters={rankingFilters}
            onFilter={setRankingFilters}
            viewerPlayerId={viewerPlayerId}
            onNavigate={navigate}
            onViewPlayer={(player) => navigate(`/players/${player.id}`)}
            t={t}
          />
        )}
        {route.name === "matches" && (
          <MatchesView
            history={history}
            title={showAllMatches ? t("matches.historyTitle") : t("matches.myTitle")}
            subtitle={
              showAllMatches
                ? t(matches.length === 1 ? "matches.oneSaved" : "matches.historySubtitle", { count: matches.length })
                : t(matches.length === 1 ? "matches.onePlayed" : "matches.mySubtitle", { count: matches.length })
            }
            canEdit={user.role === "ADMIN"}
            canSwitchScope={user.role === "ADMIN" && Boolean(viewerPlayerId)}
            t={t}
            onEdit={(match) => navigate(`/matches/${match.id}/edit`)}
            onDelete={async (matchId) => {
              await api.deleteMatch(matchId);
              await refreshAfterChange();
            }}
          />
        )}
        {route.name === "player" &&
          (selectedProfile ? (
            <PlayerProfileView
              player={selectedProfile}
              profile={profile}
              loading={profileLoading}
              insights={profileInsights}
              insightsLoading={profileInsightsLoading}
              t={t}
              onBack={() => navigate(`/rankings/${selectedProfile.gender === "WOMEN" ? "women" : "men"}`)}
            />
          ) : (
            <section className="surface">
              <p className="empty-state">{t("errors.loadProfile")}</p>
            </section>
          ))}
        {route.name === "account" && (
          <AccountView
            user={user}
            language={language}
            onLanguageChange={changeLanguage}
            onLogout={handleLogout}
            onViewStats={viewer ? () => navigate(`/players/${viewer.id}`) : undefined}
            t={t}
          />
        )}
        {(route.name === "newMatch" || route.name === "editMatch") &&
          (route.name === "editMatch" && !editingMatch ? (
            <section className="surface">
              <p className="empty-state">{t("errors.loadMatch")}</p>
            </section>
          ) : (
            <MatchForm
              key={`${user.id}:${editingMatch?.id ?? previewKey}`}
              userId={user.id}
              players={players}
              viewerPlayerId={viewerPlayerId}
              existingMatches={knownMatches}
              editingMatch={editingMatch}
              t={t}
              onCancelEdit={() => navigate("/matches")}
              onSaved={async (stayOnForm) => {
                await refreshAfterChange();
                if (!stayOnForm) {
                  navigate("/matches");
                }
              }}
            />
          ))}
        {route.name === "admin" && user.role === "ADMIN" && (
          <AdminView players={players} t={t} onChanged={refreshAfterChange} />
        )}
      </main>
    </div>
  );
}

function getStoredLanguage() {
  try {
    return window.localStorage?.getItem("beachranker-language");
  } catch {
    return null;
  }
}

function storeLanguage(language: Language) {
  try {
    window.localStorage?.setItem("beachranker-language", language);
  } catch {
    // Language still changes for the current session when storage is unavailable.
  }
}

function LanguageSelect({
  language,
  onChange,
  t,
}: {
  language: Language;
  onChange: (language: Language) => void;
  t: Translator;
}) {
  return (
    <label className="language-select">
      <span className="visually-hidden">{t("app.language")}</span>
      <select
        value={language}
        onChange={(event) => onChange(event.target.value as Language)}
        aria-label={t("app.language")}
      >
        <option value="no">{t("app.norwegian")}</option>
        <option value="en">{t("app.english")}</option>
      </select>
    </label>
  );
}

function LanguageFlagSelect({
  language,
  onChange,
  t,
}: {
  language: Language;
  onChange: (language: Language) => void;
  t: Translator;
}) {
  return (
    <label className="language-flag-select">
      <span className="visually-hidden">{t("app.language")}</span>
      <select
        value={language}
        onChange={(event) => onChange(event.target.value as Language)}
        aria-label={t("app.language")}
      >
        <option value="no" aria-label={t("app.norwegian")}>
          🇳🇴
        </option>
        <option value="en" aria-label={t("app.english")}>
          🇬🇧
        </option>
      </select>
    </label>
  );
}

type Translator = (path: TranslationPath, values?: Record<string, string | number>) => string;

function AccountView({
  user,
  language,
  onLanguageChange,
  onLogout,
  onViewStats,
  t,
}: {
  user: User;
  language: Language;
  onLanguageChange: (language: Language) => void;
  onLogout: () => Promise<void>;
  onViewStats?: () => void;
  t: Translator;
}) {
  return (
    <section className="account-layout">
      <div className="surface account-card">
        <div className="profile-title">
          <div className="brand-mark">
            <UserRound size={22} />
          </div>
          <div>
            <p className="eyebrow">{t("account.title")}</p>
            <h2>{user.displayName}</h2>
            <p>{user.email}</p>
            {onViewStats && (
              <button type="button" className="link-button" onClick={onViewStats}>
                {t("account.stats")}
              </button>
            )}
          </div>
        </div>
      </div>
      <section className="surface account-card">
        <h2>{t("account.preferences")}</h2>
        <LanguageSelect language={language} onChange={onLanguageChange} t={t} />
        <McpSettings language={language} />
      </section>
      <section className="surface account-card">
        <button className="secondary-button" type="button" onClick={() => void onLogout()}>
          <LogOut size={18} />
          {t("auth.logout")}
        </button>
      </section>
    </section>
  );
}

function LoginScreen({
  language,
  onLanguageChange,
  t,
  onLogin,
}: {
  language: Language;
  onLanguageChange: (language: Language) => void;
  t: Translator;
  onLogin: (user: User) => Promise<void>;
}) {
  const [signingIn, setSigningIn] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");

    try {
      setSigningIn(true);
      const result = await api.login(email, password);
      await onLogin(result.user);
    } catch (err) {
      setSigningIn(false);
      setError(err instanceof Error ? err.message : t("auth.loginFailed"));
    }
  }

  return (
    <main className="login-page">
      <section className="login-panel">
        <div className="brand-mark large">
          <Volleyball size={36} />
        </div>
        <LanguageFlagSelect language={language} onChange={onLanguageChange} t={t} />
        <h1>BeachRanker</h1>
        <p>{t("app.tagline")}</p>
        <form onSubmit={submit} className="form-stack">
          <label>
            {t("auth.email")}
            <input
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              type="email"
              autoComplete="email"
              required
            />
          </label>
          <label>
            {t("auth.password")}
            <input
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button className="primary-button" type="submit" disabled={signingIn}>
            {t("auth.signIn")}
          </button>
        </form>
      </section>
    </main>
  );
}

function MatchesView({
  history,
  title,
  subtitle,
  canEdit,
  canSwitchScope,
  t,
  onEdit,
  onDelete,
}: {
  history: ReturnType<typeof useAppData>["history"];
  title?: string;
  subtitle?: string;
  canEdit: boolean;
  canSwitchScope?: boolean;
  t: Translator;
  onEdit: (match: Match) => void;
  onDelete: (matchId: string) => Promise<void>;
}) {
  const [busyMatchId, setBusyMatchId] = useState("");
  const { matches, hasMore, filters, changeFilters, loading, failed, invalidRange, loadMore } = history;
  const { scope, ...criteria } = filters;
  const { search = "", fromDate = "", toDate = "", rating } = criteria;
  const [actionError, setActionError] = useState("");
  const filtered = Boolean(search.trim() || fromDate || toDate || rating);

  return (
    <section className="surface match-list">
      <div className="section-heading">
        <div>
          <h2>{title ?? t("matches.historyTitle")}</h2>
          <p role="status">
            {loading
              ? t("matches.loading")
              : invalidRange || failed
                ? null
                : hasMore
                  ? t("matches.loaded", { count: matches.length })
                  : filtered
                    ? t("matches.filtered", { count: matches.length })
                    : subtitle}
          </p>
        </div>
        {filtered && (
          <button type="button" onClick={() => changeFilters(scope ? { scope } : {})}>
            {t("filters.clear")}
          </button>
        )}
      </div>
      {canSwitchScope && (
        <div className="ranking-toggle" role="group" aria-label={t("matches.historyTitle")}>
          <button
            type="button"
            className={!scope ? "active" : ""}
            aria-pressed={!scope}
            onClick={() => changeFilters(criteria)}
          >
            {t("matches.myTitle")}
          </button>
          <button
            type="button"
            className={scope ? "active" : ""}
            aria-pressed={scope === "all"}
            onClick={() => changeFilters({ ...criteria, scope: "all" })}
          >
            {t("matches.all")}
          </button>
        </div>
      )}
      <div className="filter-bar match-filters">
        <label>
          {t("filters.searchMatches")}
          <input
            value={search}
            onChange={(event) => changeFilters({ ...filters, search: event.target.value })}
            type="search"
          />
        </label>
        <label>
          {t("filters.from")}
          <input
            value={fromDate}
            onChange={(event) => changeFilters({ ...filters, fromDate: event.target.value })}
            type="date"
          />
        </label>
        <label>
          {t("filters.to")}
          <input
            value={toDate}
            onChange={(event) => changeFilters({ ...filters, toDate: event.target.value })}
            type="date"
          />
        </label>
        <label className="rating-filter">
          {t("filters.ratingStatus")}
          <select
            value={rating ?? "all"}
            onChange={({ target: { value } }) =>
              changeFilters({ ...filters, rating: value === "rated" || value === "unrated" ? value : undefined })
            }
            aria-label={t("filters.ratingStatus")}
          >
            <option value="all">{t("filters.all")}</option>
            <option value="rated">{t("filters.rated")}</option>
            <option value="unrated">{t("filters.unrated")}</option>
          </select>
        </label>
      </div>
      {actionError && (
        <p role="alert" className="form-error">
          {actionError}
        </p>
      )}
      {invalidRange && (
        <p role="alert" className="form-error">
          {t("matches.invalidRange")}
        </p>
      )}
      {failed && (
        <p role="alert" className="form-error">
          {t(hasMore ? "errors.loadMore" : "errors.loadMatches")}
        </p>
      )}
      {!invalidRange && !loading && !failed && matches.length === 0 && (
        <p className="empty-state">{filtered ? t("filters.noMatches") : t("matches.empty")}</p>
      )}
      {matches.map((match) => (
        <article className="match-card" key={match.id}>
          <div className="match-meta">
            <span>{new Date(match.playedAt).toLocaleDateString(undefined, { timeZone: "UTC" })}</span>
            {match.isTiebreak && <span className="badge">{t("matches.tiebreak")}</span>}
            {!match.rated && <span className="badge">{t("matches.unrated")}</span>}
          </div>
          <div className="teams">
            <TeamLine match={match} side="A" t={t} />
            <TeamLine match={match} side="B" t={t} />
          </div>
          <div className="match-footer">
            <span>{t("matches.enteredBy", { name: match.enteredBy.displayName })}</span>
            {canEdit && (
              <div className="inline-actions">
                <button type="button" onClick={() => onEdit(match)}>
                  {t("matches.edit")}
                </button>
                <button
                  type="button"
                  disabled={busyMatchId === match.id}
                  onClick={async () => {
                    if (!window.confirm(t("matches.confirmDelete"))) {
                      return;
                    }
                    setActionError("");
                    setBusyMatchId(match.id);
                    try {
                      await onDelete(match.id);
                    } catch {
                      setActionError(t("errors.deleteMatch"));
                    } finally {
                      setBusyMatchId("");
                    }
                  }}
                >
                  {t("matches.delete")}
                </button>
              </div>
            )}
          </div>
        </article>
      ))}
      {(hasMore || failed) && (
        <button className="secondary-button" type="button" disabled={loading} onClick={loadMore}>
          {failed ? t("errors.retry") : loading ? t("matches.loadingMore") : t("matches.loadMore")}
        </button>
      )}
    </section>
  );
}

function PlayerProfileView({
  player,
  profile,
  loading,
  insights,
  insightsLoading,
  t,
  onBack,
}: {
  player: Ranking;
  profile: ReturnType<typeof useAppData>["profile"];
  loading: boolean;
  insights: PlayerInsights | null;
  insightsLoading: boolean;
  t: Translator;
  onBack: () => void;
}) {
  const status = rankingStatus(player);
  const place = [hasLiveRank(player) && `#${player.rank}`, status !== "ranked" && t(`rankings.${status}`)]
    .filter(Boolean)
    .join(" · ");
  return (
    <section className="profile-layout">
      <div className="surface profile-header">
        <button className="icon-text-button" type="button" onClick={onBack}>
          <ArrowLeft size={18} />
          {t("profile.backToRankings")}
        </button>
        <div className="profile-title">
          <div className="brand-mark">
            <UserRound size={22} />
          </div>
          <div>
            <h2>{player.name}</h2>
            <p>
              {t("profile.summary", {
                rank: place,
                rating: player.rating,
                wins: player.wins,
                losses: player.losses,
              })}
            </p>
          </div>
        </div>
      </div>
      <ProfileInsights insights={insights} loading={insightsLoading} t={t} />
      {loading ? (
        <section className="surface">
          <p className="empty-state">{t("matches.loading")}</p>
        </section>
      ) : (
        <MatchesView
          history={profile}
          title={t("matches.playerMatchesTitle", { name: player.name })}
          subtitle={t(profile.matches.length === 1 ? "matches.onePlayed" : "matches.playerMatchesSubtitle", {
            count: profile.matches.length,
          })}
          canEdit={false}
          t={t}
          onEdit={() => undefined}
          onDelete={async () => undefined}
        />
      )}
    </section>
  );
}

function ProfileInsights({
  insights,
  loading,
  t,
}: {
  insights: PlayerInsights | null;
  loading: boolean;
  t: Translator;
}) {
  if (loading) {
    return (
      <section className="surface">
        <p className="empty-state">{t("profile.loadingInsights")}</p>
      </section>
    );
  }
  if (!insights) {
    return null;
  }

  return (
    <section className="surface insights-card">
      <div className="section-heading compact">
        <h2>{t("profile.ratingHistory")}</h2>
      </div>
      <div className="insight-summary">
        <span>
          <small>{t("profile.current")}</small>
          <strong>{insights.summary.currentRating}</strong>
        </span>
        <span>
          <small>{t("profile.peak")}</small>
          <strong>{insights.summary.peakRating}</strong>
        </span>
        <span>
          <small>{t("profile.ratedMatches")}</small>
          <strong>{insights.summary.ratedMatches}</strong>
        </span>
      </div>
      <RatingHistoryChart points={insights.ratingHistory} t={t} />
      <h3>{t("profile.headToHead")}</h3>
      {insights.headToHead.length === 0 ? (
        <p className="empty-state">{t("profile.noHeadToHead")}</p>
      ) : (
        <div className="head-to-head-list">
          {insights.headToHead.map((record) => (
            <div key={record.playerId} className="head-to-head-row">
              <strong>{record.playerName}</strong>
              <span>
                {record.wins}-{record.losses}
              </span>
              <span>{Math.round((record.wins / record.matchesPlayed) * 100)}%</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function TeamLine({ match, side, t }: { match: Match; side: "A" | "B"; t: Translator }) {
  const players = side === "A" ? match.teamA : match.teamB;
  const delta = players[0]?.delta ?? 0;
  const winner = match.winningTeam === side;
  return (
    <div className={winner ? "team-line winner" : "team-line"}>
      <span className="team-side">{side}</span>
      <strong>
        {players.map((player) => player.name).join(" / ")}
        {winner && <Trophy size={15} role="img" aria-label={t("matches.winner")} />}
      </strong>
      <span className="team-scores">
        {match.sets.map((set, index) => {
          const score = side === "A" ? set.teamAPoints : set.teamBPoints;
          return (
            <span key={index} className={score === Math.max(set.teamAPoints, set.teamBPoints) ? "set-win" : ""}>
              <span className="visually-hidden">{t("matchForm.set", { number: index + 1 })} </span>
              {score}
            </span>
          );
        })}
      </span>
      {match.rated && (
        <span className={`team-delta ${delta > 0 ? "positive" : delta < 0 ? "negative" : ""}`}>
          {delta > 0 ? "+" : ""}
          {delta}
        </span>
      )}
    </div>
  );
}

const submitNewMatch = createMatchSubmitter({
  slot: (signature) => `beachranker.pending.${signature}`,
  newKey: () => crypto.randomUUID(),
  get: (slot) => window.localStorage.getItem(slot),
  set: (slot, key) => window.localStorage.setItem(slot, key),
  remove: (slot) => window.localStorage.removeItem(slot),
});

function confirmRematch(match: Match, t: Translator) {
  return window.confirm(
    t("matchForm.confirmRematch", {
      teamA: match.teamA.map((player) => player.name).join(" / "),
      teamB: match.teamB.map((player) => player.name).join(" / "),
      scores: match.sets.map((set) => `${set.teamAPoints}–${set.teamBPoints}`).join(", "),
      enteredBy: t("matches.enteredBy", { name: match.enteredBy.displayName }),
    }),
  );
}

function MatchForm({
  userId,
  players,
  viewerPlayerId,
  existingMatches,
  editingMatch,
  t,
  onCancelEdit,
  onSaved,
}: {
  userId: string;
  players: Player[];
  viewerPlayerId: string | null;
  existingMatches: Match[];
  editingMatch: Match | null;
  t: Translator;
  onCancelEdit: () => void;
  onSaved: (stayOnForm?: boolean) => Promise<void>;
}) {
  const activePlayers = useMemo(() => players.filter((player) => player.active), [players]);
  // Snapshot a correction once: refreshing the same match must not reset edits.
  const [fields, setFields] = useState(() => (editingMatch ? initialFields(editingMatch) : readDraft(userId)));
  const [defaults] = useState(() => initialFields());
  const { playedAt, teamAPlayerIds, teamBPlayerIds, sets, isRanked } = fields ?? defaults;
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);

  function updateFields(changes: Partial<MatchFields> | null) {
    const next = changes && { ...(fields ?? defaults), ...changes };
    setFields(next);
    if (!editingMatch) storeDraft(userId, next);
  }

  const numericSets = useMemo(() => normalizeSets(sets), [sets]);
  const isTiebreak = sets.length >= 3;
  const selectedPlayerIds = useMemo(() => [...teamAPlayerIds, ...teamBPlayerIds], [teamAPlayerIds, teamBPlayerIds]);
  const selectedPlayers = players.filter((player) => selectedPlayerIds.includes(player.id));
  const mixed = new Set(selectedPlayers.map((player) => player.gender)).size > 1;
  const countsForRanking = isRanked && !mixed;
  const winner = numericSets && !validateMatchSets(numericSets, countsForRanking) ? deriveWinner(numericSets) : null;
  const duplicateMatch = hasSameDayLineup(existingMatches, playedAt, selectedPlayerIds, editingMatch?.id);
  const rotation =
    !editingMatch && sets.every((set) => set.teamAPoints === "" && set.teamBPoints === "")
      ? rotatePartners(selectedPlayerIds)
      : null;

  function setPlayer(team: "A" | "B", index: number, playerId: string) {
    if (playerId && selectedPlayerIds.includes(playerId)) {
      return;
    }

    const ids = [...(team === "A" ? teamAPlayerIds : teamBPlayerIds)];
    ids[index] = playerId;
    updateFields(team === "A" ? { teamAPlayerIds: ids } : { teamBPlayerIds: ids });
  }

  function updateSet(index: number, key: ScoreField, value: string) {
    updateFields({ sets: sets.map((set, i) => (i === index ? { ...set, [key]: parseEditableScore(value) } : set)) });
  }

  async function save(addAnother: boolean) {
    if (submitting.current) return;
    setError("");
    setSuccess("");

    if (selectedPlayers.length !== 4) {
      setError(t("matchForm.selectFourUnique"));
      return;
    }

    if (!playedAt) {
      setError(t("matchForm.missingDate"));
      return;
    }
    if (!numericSets) {
      setError(t("matchForm.missingScores"));
      return;
    }
    if (validateMatchSets(numericSets, countsForRanking)) {
      setError(t("matchForm.invalidScores"));
      return;
    }
    if (!winner) {
      setError(t("matchForm.scoresNeedWinner"));
      return;
    }

    const payload: MatchPayload = {
      playedAt: editingMatch?.playedAt.slice(0, 10) === playedAt ? editingMatch.playedAt : `${playedAt}T12:00:00.000Z`,
      teamAPlayerIds,
      teamBPlayerIds,
      sets: numericSets,
      isTiebreak,
      isRanked: countsForRanking,
    };

    submitting.current = true;
    setSaving(true);
    try {
      if (editingMatch) {
        await api.updateMatch(editingMatch.id, payload);
      } else {
        try {
          await submitNewMatch(userId, payload, api.createMatch);
        } catch (error) {
          if (!(error instanceof DuplicateMatchError)) throw error;
          if (!confirmRematch(error.match, t)) return;
          await submitNewMatch(userId, payload, (payload, key) => api.createMatch(payload, key, error.match.id));
        }
        updateFields(addAnother ? { sets: emptySets } : null);
        if (addAnother) setSuccess(t("matchForm.saved"));
      }
      await onSaved(Boolean(!editingMatch && addAnother));
    } catch (err) {
      setError(
        err instanceof SubmissionStorageError
          ? t("matchForm.submissionStorageFailed")
          : err instanceof Error
            ? err.message
            : t("matchForm.saveFailed"),
      );
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    await save(false);
  }

  return (
    <section className="surface match-entry">
      <div className="court-heading">
        <div>
          <h2>{editingMatch ? t("matchForm.correctTitle") : t("matchForm.addTitle")}</h2>
          <p>{t("matchForm.instructions")}</p>
        </div>
        <div className="court-switch" role="group" aria-label={t("matchForm.countForRanking")}>
          <button
            disabled={mixed}
            type="button"
            aria-pressed={countsForRanking}
            onClick={() => updateFields({ isRanked: true })}
          >
            {t("matchForm.ranked")}
          </button>
          <button type="button" aria-pressed={!countsForRanking} onClick={() => updateFields({ isRanked: false })}>
            {t("matchForm.unranked")}
          </button>
        </div>
      </div>
      <div className="match-body">
        {!editingMatch && window.location.hash.startsWith("#review=") && (
          <ExternalDraft
            key={window.location.hash}
            id={window.location.hash.slice(8)}
            players={players}
            t={t}
            disabled={saving}
            onPreview={({ playedOn, ...draft }) => {
              if (fields && !window.confirm(t("assistant.chatReplace"))) return false;
              updateFields({ ...draft, playedAt: playedOn });
              setError("");
              setSuccess("");
              return true;
            }}
          />
        )}
        <form className="match-form" onSubmit={submit} noValidate>
          <div className="match-tools">
            <label>
              {t("matchForm.playedOn")}
              <input
                value={playedAt}
                onChange={(event) => updateFields({ playedAt: event.target.value })}
                type="date"
              />
            </label>
            {!editingMatch && (
              <QuickLog
                t={t}
                players={players}
                viewerPlayerId={viewerPlayerId}
                disabled={saving}
                onPreview={(draft) => {
                  updateFields({
                    playedAt: draft.playedOn,
                    teamAPlayerIds: draft.teamAPlayerIds,
                    teamBPlayerIds: draft.teamBPlayerIds,
                    sets: draft.sets,
                    isRanked: draft.isRanked,
                  });
                  setError("");
                  setSuccess("");
                }}
              />
            )}
          </div>
          <div className="match-lineup">
            <div className="team-grid">
              <fieldset>
                <legend>{t("matchForm.teamA")}</legend>
                {[0, 1].map((index) => (
                  <PlayerSearchSelect
                    key={index}
                    label={t("matchForm.teamAPlayer", { number: index + 1 })}
                    players={activePlayers}
                    selectedPlayerIds={selectedPlayerIds}
                    t={t}
                    value={teamAPlayerIds[index]}
                    onChange={(playerId) => setPlayer("A", index, playerId)}
                  />
                ))}
              </fieldset>
              <fieldset>
                <legend>{t("matchForm.teamB")}</legend>
                {[0, 1].map((index) => (
                  <PlayerSearchSelect
                    key={index}
                    label={t("matchForm.teamBPlayer", { number: index + 1 })}
                    players={activePlayers}
                    selectedPlayerIds={selectedPlayerIds}
                    t={t}
                    value={teamBPlayerIds[index]}
                    onChange={(playerId) => setPlayer("B", index, playerId)}
                  />
                ))}
              </fieldset>
            </div>
            <div className="score-grid" role="group" aria-label={t("matchForm.scores")}>
              <div className="score-row score-heading" aria-hidden="true">
                <span>{t("matchForm.scores")}</span>
                <span>{t("matchForm.teamA")}</span>
                <span>{t("matchForm.teamB")}</span>
              </div>
              {sets.map((set, index) => (
                <div className="score-row" key={index}>
                  <span>{t("matchForm.set", { number: index + 1 })}</span>
                  <input
                    type="number"
                    min="0"
                    value={set.teamAPoints}
                    max="100"
                    inputMode="numeric"
                    placeholder="–"
                    onChange={(event) => updateSet(index, "teamAPoints", event.target.value)}
                    aria-label={t("matchForm.teamAPoints", { number: index + 1 })}
                  />
                  <input
                    type="number"
                    min="0"
                    value={set.teamBPoints}
                    max="100"
                    inputMode="numeric"
                    placeholder="–"
                    onChange={(event) => updateSet(index, "teamBPoints", event.target.value)}
                    aria-label={t("matchForm.teamBPoints", { number: index + 1 })}
                  />
                </div>
              ))}
              <div className="inline-actions">
                <button
                  type="button"
                  disabled={sets.length >= 3}
                  onClick={() => updateFields({ sets: [...sets, { teamAPoints: "", teamBPoints: "" }] })}
                >
                  {t("matchForm.addSet")}
                </button>
                <button
                  type="button"
                  onClick={() => updateFields({ sets: sets.slice(0, -1) })}
                  disabled={sets.length <= 1}
                >
                  {t("matchForm.removeSet")}
                </button>
              </div>
              <p role="status" className="form-success">
                {winner && t("matchForm.winner", { team: winner })}
              </p>
            </div>
            {rotation && (
              <div className="inline-actions">
                <button type="button" disabled={saving} onClick={() => updateFields(rotation)}>
                  {t("matchForm.rotatePartners")}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => updateFields({ teamAPlayerIds: ["", ""], teamBPlayerIds: ["", ""], isRanked: true })}
                >
                  {t("matchForm.clearTeams")}
                </button>
              </div>
            )}
          </div>
          {duplicateMatch && (
            <p className="form-warning" role="status">
              {t("matchForm.duplicateWarning")}
            </p>
          )}
          {mixed && (
            <p className="form-warning" role="status">
              {t("matchForm.mixed")}
            </p>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {success && <p className="form-success">{success}</p>}
          <div className="form-actions">
            <button className="primary-button" type="submit" disabled={saving}>
              {saving ? t("matchForm.saving") : editingMatch ? t("matchForm.saveCorrection") : t("matchForm.saveMatch")}
            </button>
            {!editingMatch && (
              <button className="secondary-button" type="button" disabled={saving} onClick={() => void save(true)}>
                {t("matchForm.saveAndKeepTeams")}
              </button>
            )}
            {!editingMatch && fields && (
              <button
                className="link-button"
                type="button"
                disabled={saving}
                onClick={() => {
                  updateFields(null);
                  setError("");
                  setSuccess("");
                }}
              >
                {t("matchForm.discardDraft")}
              </button>
            )}
            {editingMatch && (
              <button className="link-button" type="button" onClick={onCancelEdit}>
                {t("matchForm.cancelEdit")}
              </button>
            )}
          </div>
        </form>
      </div>
    </section>
  );
}

function PlayerSearchSelect({
  label,
  players,
  selectedPlayerIds,
  t,
  value,
  onChange,
}: {
  label: string;
  players: Player[];
  selectedPlayerIds: string[];
  t: Translator;
  value: string;
  onChange: (playerId: string) => void;
}) {
  const listboxId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const selectedPlayer = players.find((player) => player.id === value);
  const blockedPlayerIds = useMemo(
    () => new Set(selectedPlayerIds.filter((playerId) => playerId && playerId !== value)),
    [selectedPlayerIds, value],
  );
  const normalizedSearch = search.trim().toLowerCase();
  const visiblePlayers = players.filter((player) => player.name.toLowerCase().includes(normalizedSearch));
  const optionCount = visiblePlayers.length + (value ? 1 : 0);
  const activeOptionId = activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined;

  useEffect(() => {
    setActiveIndex(optionCount > 0 ? 0 : -1);
  }, [optionCount, search]);

  function selectPlayer(playerId: string) {
    if (blockedPlayerIds.has(playerId)) {
      return;
    }

    onChange(playerId);
    setSearch("");
    setActiveIndex(-1);
    setIsOpen(false);
  }

  function clearPlayer() {
    onChange("");
    setSearch("");
    setActiveIndex(-1);
    setIsOpen(false);
  }

  function selectActiveOption() {
    if (!isOpen || activeIndex < 0) {
      return;
    }

    if (value && activeIndex === 0) {
      clearPlayer();
      return;
    }

    const playerIndex = activeIndex - (value ? 1 : 0);
    const player = visiblePlayers[playerIndex];
    if (player) {
      selectPlayer(player.id);
    }
  }

  function moveActiveOption(direction: 1 | -1) {
    if (optionCount === 0) {
      setActiveIndex(-1);
      return;
    }

    setActiveIndex((current) => {
      if (current < 0) {
        return direction === 1 ? 0 : optionCount - 1;
      }
      return (current + direction + optionCount) % optionCount;
    });
  }

  function handleOptionKeyDown(event: KeyboardEvent, action: () => void) {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }

    event.preventDefault();
    action();
  }

  return (
    <div className="player-select">
      <input
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-activedescendant={activeOptionId}
        aria-autocomplete="list"
        placeholder={t("playerSelect.search")}
        value={isOpen ? search : (selectedPlayer?.name ?? "")}
        onFocus={() => {
          setSearch("");
          setIsOpen(true);
        }}
        onChange={(event) => {
          setSearch(event.target.value);
          setIsOpen(true);
        }}
        onBlur={(event) => {
          const nextFocus = event.relatedTarget;
          if (nextFocus instanceof Node && event.currentTarget.parentElement?.contains(nextFocus)) {
            return;
          }

          setSearch("");
          setActiveIndex(-1);
          setIsOpen(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setIsOpen(true);
            moveActiveOption(1);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setIsOpen(true);
            moveActiveOption(-1);
          } else if (event.key === "Enter") {
            if (isOpen && activeIndex >= 0) {
              event.preventDefault();
              selectActiveOption();
            }
          } else if (event.key === "Escape") {
            setSearch("");
            setActiveIndex(-1);
            setIsOpen(false);
          }
        }}
      />
      {isOpen && (
        <div className="player-options" role="listbox" id={listboxId} aria-label={t("playerSelect.options", { label })}>
          {value && (
            <button
              className="player-option muted"
              type="button"
              role="option"
              id={`${listboxId}-option-0`}
              aria-selected={false}
              onMouseDown={(event) => {
                event.preventDefault();
                clearPlayer();
              }}
              onClick={clearPlayer}
              onKeyDown={(event) => handleOptionKeyDown(event, clearPlayer)}
            >
              {t("playerSelect.clear")}
            </button>
          )}
          {visiblePlayers.map((player, index) => {
            const isBlocked = blockedPlayerIds.has(player.id);
            const optionIndex = index + (value ? 1 : 0);
            return (
              <button
                className={["player-option", isBlocked ? "disabled" : "", activeIndex === optionIndex ? "active" : ""]
                  .filter(Boolean)
                  .join(" ")}
                key={player.id}
                type="button"
                role="option"
                id={`${listboxId}-option-${optionIndex}`}
                aria-disabled={isBlocked}
                aria-selected={player.id === value}
                onMouseDown={(event) => {
                  event.preventDefault();
                  selectPlayer(player.id);
                }}
                onClick={() => selectPlayer(player.id)}
                onKeyDown={(event) => handleOptionKeyDown(event, () => selectPlayer(player.id))}
              >
                <span>{player.name}</span>
                {isBlocked && <span className="option-note">{t("playerSelect.alreadySelected")}</span>}
              </button>
            );
          })}
          {visiblePlayers.length === 0 && <div className="empty-option">{t("playerSelect.empty")}</div>}
        </div>
      )}
    </div>
  );
}

function AdminView({ players, t, onChanged }: { players: Player[]; t: Translator; onChanged: () => Promise<void> }) {
  const [playerName, setPlayerName] = useState("");
  const [initialRating, setInitialRating] = useState(1500);
  const [gender, setGender] = useState<PlayerGender>("MEN");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("PLAYER");
  const [playerId, setPlayerId] = useState("");
  const [pending, setPending] = useState<"player" | "user" | null>(null);
  const [feedback, setFeedback] = useState<{ form: "player" | "user"; error?: string } | null>(null);

  async function submit(event: FormEvent, form: "player" | "user") {
    event.preventDefault();
    if (pending) return;
    setPending(form);
    setFeedback(null);
    try {
      if (form === "player") await createPlayer();
      else await createUser();
      setFeedback({ form });
      await onChanged();
    } catch (error) {
      setFeedback({ form, error: error instanceof Error ? error.message : t("errors.requestFailed") });
    } finally {
      setPending(null);
    }
  }

  function formFeedback(form: "player" | "user") {
    if (feedback?.form !== form) return null;
    return feedback.error ? (
      <p role="alert" className="form-error">
        {feedback.error}
      </p>
    ) : (
      <p role="status" className="form-success">
        {t(form === "player" ? "admin.playerAdded" : "admin.userCreated")}
      </p>
    );
  }

  async function createPlayer() {
    await api.createPlayer(playerName, initialRating, gender);
    setPlayerName("");
    setInitialRating(1500);
    setGender("MEN");
  }

  async function createUser() {
    await api.createUser({
      email,
      displayName,
      password,
      role,
      playerId: playerId || undefined,
    });
    setEmail("");
    setDisplayName("");
    setPassword("");
    setRole("PLAYER");
    setPlayerId("");
  }

  return (
    <section className="admin-grid">
      <form
        className="surface form-stack"
        onSubmit={(event) => void submit(event, "player")}
        aria-busy={pending === "player"}
      >
        <div className="section-heading compact">
          <div>
            <h2>{t("admin.addPlayerTitle")}</h2>
            <p>{t("admin.addPlayerDescription")}</p>
          </div>
        </div>
        <label>
          {t("admin.playerName")}
          <input value={playerName} onChange={(event) => setPlayerName(event.target.value)} required />
        </label>
        <label>
          {t("admin.initialRating")}
          <select value={initialRating} onChange={(event) => setInitialRating(Number(event.target.value))}>
            {INITIAL_RATING_OPTIONS.map((rating) => (
              <option key={rating} value={rating}>
                {t("admin.initialRatingOption", { rating })}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("admin.gender")}
          <select value={gender} onChange={(event) => setGender(event.target.value as PlayerGender)}>
            <option value="MEN">{t("admin.men")}</option>
            <option value="WOMEN">{t("admin.women")}</option>
          </select>
        </label>
        {formFeedback("player")}
        <button className="primary-button" type="submit" disabled={pending !== null}>
          <Users size={18} />
          {t("admin.addPlayerButton")}
        </button>
      </form>

      <form
        className="surface form-stack"
        onSubmit={(event) => void submit(event, "user")}
        aria-busy={pending === "user"}
      >
        <div className="section-heading compact">
          <div>
            <h2>{t("admin.createUserTitle")}</h2>
            <p>{t("admin.createUserDescription")}</p>
          </div>
        </div>
        <label>
          {t("auth.email")}
          <input value={email} onChange={(event) => setEmail(event.target.value)} type="email" required />
        </label>
        <label>
          {t("admin.displayName")}
          <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} required />
        </label>
        <label>
          {t("admin.temporaryPassword")}
          <input
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            type="password"
            minLength={8}
            required
          />
        </label>
        <label>
          {t("admin.role")}
          <select value={role} onChange={(event) => setRole(event.target.value as Role)}>
            <option value="PLAYER">{t("admin.playerRole")}</option>
            <option value="ADMIN">{t("admin.adminRole")}</option>
          </select>
        </label>
        <label>
          {t("admin.linkedPlayer")}
          <select value={playerId} onChange={(event) => setPlayerId(event.target.value)}>
            <option value="">{t("admin.noLinkedPlayer")}</option>
            {players.map((player) => (
              <option key={player.id} value={player.id}>
                {player.name}
              </option>
            ))}
          </select>
        </label>
        {formFeedback("user")}
        <button className="primary-button" type="submit" disabled={pending !== null}>
          <Shield size={18} />
          {t("admin.createUserButton")}
        </button>
      </form>
    </section>
  );
}

import { hasLiveRank, rankingStatus } from "@beach-ranker/domain";
import { ChevronRight, CircleHelp, Search } from "lucide-react";
import type { TranslationPath } from "../../i18n";
import type { RankingGender } from "../../router";
import type { Ranking } from "../../types";
import "./standings.css";

type Translator = (path: TranslationPath, values?: Record<string, string | number>) => string;
export type RankingFilters = { search: string; sort: "rank" | "wins" | "winRate" | "played" };

function winRate(player: Ranking) {
  return player.matchesPlayed ? player.wins / player.matchesPlayed : -1;
}

function compare(left: Ranking, right: Ranking, sort: RankingFilters["sort"]) {
  const eligibility = Number(hasLiveRank(right)) - Number(hasLiveRank(left));
  if (eligibility) return eligibility;
  if (sort === "wins") return right.wins - left.wins || left.rank - right.rank;
  if (sort === "played") return right.matchesPlayed - left.matchesPlayed || left.rank - right.rank;
  if (sort === "winRate")
    return winRate(right) - winRate(left) || right.matchesPlayed - left.matchesPlayed || left.rank - right.rank;
  return left.rank - right.rank;
}

export function RankingsView({
  gender,
  rankings,
  viewerPlayerId,
  filters,
  onFilter,
  onNavigate,
  onViewPlayer,
  t,
}: {
  gender: RankingGender;
  rankings: Ranking[];
  viewerPlayerId: string | null;
  filters: RankingFilters;
  onFilter: (filters: RankingFilters) => void;
  onNavigate: (path: string) => void;
  onViewPlayer: (player: Ranking) => void;
  t: Translator;
}) {
  const division = rankings.filter((player) => player.gender === gender);
  const rankedCount = division.filter(hasLiveRank).length;
  const query = filters.search.trim().toLowerCase();
  const visible = division
    .filter((player) => player.name.toLowerCase().includes(query))
    .sort((a, b) => compare(a, b, filters.sort));
  const title = gender === "MEN" ? t("rankings.menTitle") : t("rankings.womenTitle");

  return (
    <section className="surface standings">
      <div className="standings-heading">
        <div>
          <h2>{title}</h2>
          <p role="status">
            {query
              ? t("rankings.filtered", { shown: visible.length, count: division.length })
              : t(rankedCount === 1 ? "rankings.single" : "rankings.subtitle", { count: rankedCount })}
          </p>
        </div>
        <div className="ranking-switch" role="group" aria-label={t("rankings.switchLabel")}>
          {(["MEN", "WOMEN"] as const).map((division) => (
            <button
              type="button"
              key={division}
              aria-pressed={gender === division}
              onClick={() => {
                onFilter({ ...filters, search: "" });
                onNavigate(`/rankings/${division.toLowerCase()}`);
              }}
            >
              {division === "MEN" ? t("rankings.men") : t("rankings.women")}
            </button>
          ))}
        </div>
      </div>
      <div className="standings-tools">
        <label className="player-search">
          <Search size={18} aria-hidden />
          <input
            type="search"
            value={filters.search}
            aria-label={t("filters.searchPlayers")}
            placeholder={t("filters.searchPlayers")}
            onChange={(event) => onFilter({ ...filters, search: event.target.value })}
          />
        </label>
        <label className="sort-picker">
          <span>{t("filters.sortBy")}</span>
          <select
            aria-label={t("filters.sortBy")}
            value={filters.sort}
            onChange={(event) => onFilter({ ...filters, sort: event.target.value as RankingFilters["sort"] })}
          >
            {(["rank", "wins", "winRate", "played"] as const).map((key) => (
              <option key={key} value={key}>
                {t(`filters.${key}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <table className="standings-table" aria-label={title}>
        <thead>
          <tr>
            <th scope="col" className="position">
              {t("rankings.rank")}
            </th>
            <th scope="col" className="identity">
              {t("rankings.player")}
            </th>
            <th scope="col" className="elo">
              {t("rankings.elo")}
            </th>
            <th scope="col" className="played">
              {t("rankings.played")}
            </th>
            <th scope="col" className="record">
              {t("rankings.record")}
            </th>
            <th scope="col" className="win-rate">
              {t("rankings.winRate")}
            </th>
            <th scope="col" className="form-column">
              {t("rankings.form")}
            </th>
            <th scope="col" className="row-arrow" aria-hidden />
          </tr>
        </thead>
        <tbody>
          {visible.map((player) => {
            const isViewer = player.id === viewerPlayerId;
            const status = rankingStatus(player);
            const results = player.recentResults ?? [];
            const form = t("rankings.formLabel", {
              results: results.map((result) => t(result === "W" ? "rankings.won" : "rankings.lost")).join(", "),
            });
            const delta = player.recentDelta;
            return (
              <tr key={player.id} className={isViewer ? "viewer" : undefined}>
                <td className="position">
                  {hasLiveRank(player) ? <span data-rank={player.rank}>#{player.rank}</span> : "—"}
                </td>
                <th scope="row" className="identity">
                  <button type="button" className="player-link" onClick={() => onViewPlayer(player)}>
                    {player.name}
                  </button>
                  {isViewer && <small>{t("rankings.me")}</small>}
                  {status !== "ranked" && <small className="ranking-status">{t(`rankings.${status}`)}</small>}
                </th>
                <td className="elo">
                  <strong>{player.rating}</strong>
                  {player.matchesPlayed > 0 && (
                    <span className={delta > 0 ? "positive" : delta < 0 ? "negative" : ""}>
                      <span className="visually-hidden">{t("rankings.last")} </span>
                      {delta > 0 ? "+" : ""}
                      {delta}
                    </span>
                  )}
                </td>
                <td className="played">{player.matchesPlayed}</td>
                <td className="record">
                  {player.wins}–{player.losses}
                </td>
                <td className="win-rate">{player.matchesPlayed ? `${Math.round(winRate(player) * 100)}%` : "—"}</td>
                <td className="form-column">
                  {results.length ? (
                    <span className="form-run" role="img" aria-label={form} title={form}>
                      {results.map((result, index) => (
                        <span key={index} data-result={result}>
                          {t(result === "W" ? "rankings.won" : "rankings.lost")[0]}
                        </span>
                      ))}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="row-arrow">
                  <ChevronRight size={16} aria-hidden />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!visible.length && (
        <div className="empty-state">
          {query ? (
            <>
              {t("filters.noPlayers")}{" "}
              <button className="link-button" type="button" onClick={() => onFilter({ search: "", sort: "rank" })}>
                {t("filters.clear")}
              </button>
            </>
          ) : (
            t("rankings.empty")
          )}
        </div>
      )}
      <details className="ranking-guide">
        <summary>
          <CircleHelp size={16} aria-hidden />
          {t("rankings.how")}
        </summary>
        <p>{t("rankings.rules")}</p>
      </details>
    </section>
  );
}

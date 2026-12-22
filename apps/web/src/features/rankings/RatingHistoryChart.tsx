import { useState } from "react";
import type { TranslationPath } from "../../i18n";
import type { PlayerInsights } from "../../types";

export function RatingHistoryChart({
  points,
  t,
}: {
  points: PlayerInsights["ratingHistory"];
  t: (path: TranslationPath, values?: Record<string, string | number>) => string;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  if (!points.length) return <p className="empty-state">{t("profile.noRatingHistory")}</p>;

  const start = points[0].rating - points[0].delta;
  const ratings = [start, ...points.map((point) => point.rating)];
  const min = Math.min(...ratings);
  const max = Math.max(...ratings);
  const coordinates = ratings.map((rating, index) => ({
    x: (index / points.length) * 100,
    y: min === max ? 50 : 95 - ((rating - min) / (max - min)) * 90,
  }));
  const path = coordinates.map(({ x, y }, i) => `${i ? "L" : "M"}${x} ${y}`).join(" ");
  const index = Math.min(selected ?? points.length, points.length);
  const point = points[index - 1];
  const label = point
    ? `${new Date(point.playedAt).toLocaleDateString(undefined, { timeZone: "UTC" })} · ${point.rating} Elo (${point.delta > 0 ? "+" : ""}${point.delta})`
    : `${t("profile.start")} · ${start} Elo`;
  return (
    <div className="rating-history">
      <div className="chart-axis" aria-hidden="true">
        <span>{max}</span>
        {min !== max && <span>{min}</span>}
      </div>
      <div className="chart-plot">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="img"
          aria-label={t("profile.chart", { start, end: ratings[points.length] })}
        >
          <path d={`${path} L100 100 L0 100 Z`} fill="currentColor" opacity="0.09" />
          <path
            d={path}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span className="chart-marker" style={{ left: `${coordinates[index].x}%`, top: `${coordinates[index].y}%` }} />
        <input
          type="range"
          min={0}
          max={points.length}
          value={index}
          aria-label={t("profile.ratingHistory")}
          aria-valuetext={label}
          onChange={(event) => setSelected(Number(event.target.value))}
        />
      </div>
      <div className="chart-caption">
        <span>
          {t("profile.start")} · {start}
        </span>
        <strong>{label}</strong>
      </div>
    </div>
  );
}

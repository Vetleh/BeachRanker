import { useEffect, useState } from "react";
import type { PendingDraft, Player } from "@beach-ranker/api-client";
import { api } from "../../api";
import type { TranslationPath } from "../../i18n";

export function ExternalDraft({
  id,
  players,
  t,
  onPreview,
  disabled,
}: {
  id: string;
  players: Player[];
  t: (key: TranslationPath) => string;
  onPreview: (draft: PendingDraft["value"]) => boolean;
  disabled: boolean;
}) {
  const [pending, setPending] = useState<PendingDraft | null>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api
      .assistant({ signal: controller.signal })
      .then(({ draft }) => {
        if (!controller.signal.aborted) setPending(draft?.id === id ? draft : null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [id]);
  async function consume() {
    setBusy(true);
    try {
      await api.clearExternalDraft(id);
      if (window.location.hash === `#review=${id}`) {
        window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      }
      setPending(undefined);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  if (failed) return <p role="alert">{t("assistant.failed")}</p>;
  if (pending === null) return <p role="alert">{t("assistant.missing")}</p>;
  if (!pending) return null;
  const team = (ids: string[]) => ids.map((pid) => players.find((p) => p.id === pid)?.name ?? "—").join(" / ");
  const draft = pending.value;
  return (
    <div className="mcp-review">
      <p>
        {draft.playedOn} · {team(draft.teamAPlayerIds)} – {team(draft.teamBPlayerIds)} ·{" "}
        {draft.sets.map((set) => `${set.teamAPoints}–${set.teamBPoints}`).join(", ")}
      </p>
      <div className="mcp-buttons">
        <button
          type="button"
          className="primary-button"
          disabled={busy || disabled}
          onClick={() => {
            if (onPreview(draft)) void consume();
          }}
        >
          {t("assistant.review")}
        </button>
        <button type="button" className="secondary-button" disabled={busy || disabled} onClick={() => void consume()}>
          {t("assistant.discard")}
        </button>
      </div>
    </div>
  );
}

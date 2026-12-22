import { useId, useRef, useState } from "react";
import { parseMatchDraft, type MatchDraft, type MatchDraftError } from "@beach-ranker/domain";
import type { TranslationPath } from "../../i18n";
import type { Player } from "../../types";

export function QuickLog({
  t,
  players,
  viewerPlayerId,
  disabled,
  onPreview,
}: {
  t: (path: TranslationPath) => string;
  players: Player[];
  viewerPlayerId: string | null;
  disabled: boolean;
  onPreview: (draft: MatchDraft) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<MatchDraftError>();
  const toggle = useRef<HTMLButtonElement>(null);
  const helpId = useId();

  function preview() {
    const result = parseMatchDraft(text, { players, viewerPlayerId, now: new Date() });
    if ("error" in result) return setError(result.error);
    onPreview(result.draft);
    setOpen(false);
    setText("");
    toggle.current?.focus();
  }

  return (
    <div className="quick-log">
      <button
        type="button"
        ref={toggle}
        className="secondary-button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {t("quickLog.title")} <span aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      {open && (
        <>
          <p id={helpId}>{t("quickLog.help")}</p>
          <label>
            {t("quickLog.description")}
            <textarea
              rows={3}
              aria-describedby={helpId}
              aria-invalid={Boolean(error)}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setError(undefined);
              }}
            />
          </label>
          {error && (
            <p role="alert" className="form-error">
              {t(`quickLog.${error}`)}
            </p>
          )}
          <button type="button" className="secondary-button" disabled={disabled || !text.trim()} onClick={preview}>
            {t("quickLog.preview")}
          </button>
        </>
      )}
    </div>
  );
}

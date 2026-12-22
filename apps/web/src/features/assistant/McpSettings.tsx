import { useState } from "react";
import { api } from "../../api";
import { translate, translations, type Language } from "../../i18n";

export function McpSettings({ language }: { language: Language }) {
  const copy = translations[language].assistant;
  const [expires, setExpires] = useState<number | null>();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function update(action: "load" | "create" | "revoke") {
    if (busy || (action === "revoke" && !window.confirm(copy.confirm))) return;
    setFailed(false);
    setBusy(true);
    setToken("");
    try {
      if (action === "create") {
        const access = await api.createMcpToken();
        setToken(access.token);
        setExpires(access.expiresAt);
      } else if (action === "revoke") {
        await api.revokeMcpToken();
        setExpires(null);
      } else setExpires((await api.assistant()).expiresAt);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="mcp-panel"
      onToggle={(event) => {
        if (event.currentTarget.open) void update("load");
        else setToken("");
      }}
    >
      <summary>{copy.mcp}</summary>
      <div>
        <p>{copy.scope}</p>
        <p>{copy.endpoint}</p>
        <code>{new URL("/api/mcp", import.meta.env.VITE_API_URL || window.location.origin).href}</code>
        {failed && <p role="alert">{copy.failed}</p>}
        {token && (
          <>
            <p>{copy.token}</p>
            <code>{token}</code>
          </>
        )}
        {expires ? (
          <>
            <p>
              {translate(language, "assistant.expires", {
                date: new Date(expires).toLocaleDateString(language === "no" ? "nb-NO" : "en-GB"),
              })}
            </p>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => void update("revoke")}>
              {copy.revoke}
            </button>
          </>
        ) : (
          expires === null && (
            <button type="button" className="secondary-button" disabled={busy} onClick={() => void update("create")}>
              {copy.issue}
            </button>
          )
        )}
      </div>
    </details>
  );
}

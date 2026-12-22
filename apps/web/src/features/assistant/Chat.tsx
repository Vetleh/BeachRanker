import { useEffect, useRef, useState } from "react";
import { MessageCircle, X } from "lucide-react";
import type { ChatMessage, Player } from "@beach-ranker/api-client";
import { parseMatchDraft, type MatchDraft } from "@beach-ranker/domain";
import { api } from "../../api";
import { translations, type Language } from "../../i18n";
import "./assistant.css";

export function Chat({
  language,
  players,
  viewerPlayerId,
  onPreview,
}: {
  language: Language;
  players: Player[];
  viewerPlayerId: string | null;
  onPreview: (draft: MatchDraft) => boolean | void;
}) {
  const labels = translations[language].assistant;
  const dialog = useRef<HTMLDialogElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [history, setHistory] = useState<ChatMessage[]>([]);
  const [text, setText] = useState("");
  const [stats, setStats] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [history, pending]);
  async function send() {
    const content = text.trim();
    if (!content || active.current) return;
    setError(false);
    const parsed = parseMatchDraft(content, { players, viewerPlayerId, now: new Date() });
    if ("draft" in parsed) {
      if (onPreview(parsed.draft) !== false) {
        setText("");
        dialog.current?.close();
      }
      return;
    }
    const next: ChatMessage[] = [...history, { role: "user", content }];
    const controller = new AbortController();
    active.current = controller;
    setPending(content);
    setText("");
    try {
      const { reply } = await api.chat(next, language, stats, { signal: controller.signal });
      if (!controller.signal.aborted) setHistory([...next, { role: "assistant", content: reply }]);
    } catch {
      if (!controller.signal.aborted) {
        setText(content);
        setError(true);
      }
    } finally {
      active.current = null;
      setPending("");
      input.current?.focus();
    }
  }
  return (
    <>
      <button
        type="button"
        className="icon-button"
        title={labels.chatTitle}
        aria-label={labels.chatTitle}
        onClick={() => {
          dialog.current?.showModal();
          input.current?.focus();
        }}
      >
        <MessageCircle size={19} />
        <span>{labels.chatTitle}</span>
      </button>
      <dialog ref={dialog} aria-label={labels.chatTitle} className="br-chat">
        <div className="chat-head">
          <strong>{labels.chatTitle}</strong>
          <button
            type="button"
            className="link-button"
            disabled={!!pending}
            onClick={() => {
              setHistory([]);
              setStats(false);
              setText("");
              setError(false);
            }}
          >
            {labels.chatClear}
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={labels.close}
            onClick={() => dialog.current?.close()}
          >
            <X size={20} />
          </button>
        </div>
        <div className="chat-log" role="log" ref={log}>
          {!history.length && !pending && <p>{labels.chatEmpty}</p>}
          {history.map((message, i) => (
            <p key={i} className={message.role}>
              {message.content}
            </p>
          ))}
          {pending && (
            <>
              <p className="user">{pending}</p>
              <p>{labels.chatWait}</p>
            </>
          )}
          {error && <p role="alert">{labels.chatError}</p>}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <label>
            <input type="checkbox" checked={stats} disabled={!!pending} onChange={(e) => setStats(e.target.checked)} />
            {labels.chatStats}
          </label>
          <div className="chat-compose">
            <textarea
              ref={input}
              rows={2}
              readOnly={!!pending}
              aria-label={labels.chatMessage}
              placeholder={labels.chatMessage}
              maxLength={2000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <button className="primary-button" disabled={!text.trim() || !!pending}>
              {labels.chatSend}
            </button>
          </div>
          <small>{labels.chatHint}</small>
        </form>
      </dialog>
    </>
  );
}

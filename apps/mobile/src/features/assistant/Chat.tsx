import { useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { ChatMessage, Player, createBeachRankerApi } from "@beach-ranker/api-client";
import { parseMatchDraft, type MatchDraft } from "@beach-ranker/domain";
import { translate, type Language, type TranslationKey } from "../../i18n";

export function Chat({
  language,
  players,
  viewerPlayerId,
  chat,
  onPreview,
  disabled,
}: {
  language: Language;
  players: Player[];
  viewerPlayerId: string | null;
  chat: ReturnType<typeof createBeachRankerApi>["chat"];
  onPreview: (draft: MatchDraft) => void;
  disabled?: boolean;
}) {
  const t = (k: TranslationKey) => translate(language, k);
  const [open, setOpen] = useState(false);
  const log = useRef<ScrollView>(null);
  const [history, setHistory] = useState<ChatMessage[]>([]);
  const [text, setText] = useState("");
  const [stats, setStats] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function send() {
    const content = text.trim();
    if (!content || active.current || disabled) return;
    setError(false);
    const parsed = parseMatchDraft(content, { players, viewerPlayerId, now: new Date() });
    if ("draft" in parsed) {
      onPreview(parsed.draft);
      setOpen(false);
      setText("");
      return;
    }
    const next: ChatMessage[] = [...history, { role: "user", content }];
    const controller = new AbortController();
    active.current = controller;
    setPending(content);
    setText("");
    try {
      const { reply } = await chat(next, language, stats, { signal: controller.signal });
      if (!controller.signal.aborted) setHistory([...next, { role: "assistant", content: reply }]);
    } catch {
      if (!controller.signal.aborted) {
        setText(content);
        setError(true);
      }
    } finally {
      active.current = null;
      setPending("");
    }
  }
  return (
    <>
      <Pressable accessibilityRole="button" style={s.open} disabled={disabled} onPress={() => setOpen(true)}>
        <Text style={s.action}>{t("chatTitle")}</Text>
      </Pressable>
      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <SafeAreaView style={s.full}>
          <KeyboardAvoidingView style={s.full} behavior={Platform.OS === "ios" ? "padding" : "height"}>
            <View style={s.row}>
              <Text style={s.title}>{t("chatTitle")}</Text>
              <Pressable
                accessibilityRole="button"
                disabled={!!pending}
                onPress={() => {
                  setHistory([]);
                  setStats(false);
                  setText("");
                  setError(false);
                }}
              >
                <Text style={s.action}>{t("chatClear")}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setOpen(false)}>
                <Text style={s.action}>{t("close")}</Text>
              </Pressable>
            </View>
            <ScrollView
              ref={log}
              style={s.log}
              contentContainerStyle={s.content}
              onContentSizeChange={() => log.current?.scrollToEnd()}
            >
              {!history.length && !pending && <Text style={s.message}>{t("chatEmpty")}</Text>}
              {history.map((message, i) => (
                <Text selectable key={i} style={[s.message, message.role === "user" && s.mine]}>
                  {message.content}
                </Text>
              ))}
              {!!pending && (
                <>
                  <Text style={[s.message, s.mine]}>{pending}</Text>
                  <Text>{t("chatWait")}</Text>
                </>
              )}
              {error && <Text accessibilityRole="alert">{t("chatError")}</Text>}
            </ScrollView>
            <View style={s.row}>
              <Switch disabled={!!pending} accessibilityLabel={t("chatStats")} value={stats} onValueChange={setStats} />
              <Text style={s.label}>{t("chatStats")}</Text>
            </View>
            <View style={s.row}>
              <TextInput
                multiline
                maxLength={2000}
                editable={!pending}
                style={s.input}
                accessibilityLabel={t("chatMessage")}
                placeholder={t("chatMessage")}
                value={text}
                onChangeText={setText}
              />
              <Pressable accessibilityRole="button" disabled={!text.trim() || !!pending} onPress={() => void send()}>
                <Text style={s.action}>{t("chatSend")}</Text>
              </Pressable>
            </View>
            <Text style={s.hint}>{t("chatHint")}</Text>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>
    </>
  );
}
const s = StyleSheet.create({
  full: { flex: 1, backgroundColor: "white" },
  open: { alignItems: "center", borderWidth: 1, borderColor: "#bad4cf", borderRadius: 12 },
  row: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 6, gap: 14 },
  content: { padding: 14, gap: 10 },
  label: { flex: 1, color: "#425c58" },
  hint: { color: "#425c58", paddingHorizontal: 16, paddingBottom: 10, fontSize: 13 },
  action: { fontWeight: "700", paddingVertical: 13, minWidth: 44, color: "#08675e" },
  title: { flex: 1, fontWeight: "700", fontSize: 20, color: "#153837" },
  log: { flex: 1, backgroundColor: "#f1f6f5" },
  message: {
    alignSelf: "flex-start",
    padding: 12,
    fontSize: 16,
    lineHeight: 23,
    maxWidth: "92%",
    backgroundColor: "white",
    borderRadius: 12,
    color: "#153837",
  },
  mine: { alignSelf: "flex-end", backgroundColor: "#08675e", color: "white" },
  input: {
    flex: 1,
    minHeight: 48,
    maxHeight: 100,
    padding: 10,
    borderRadius: 10,
    borderColor: "#bad4cf",
    borderWidth: 1,
    fontSize: 16,
    color: "#153837",
  },
});

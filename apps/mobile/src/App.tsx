import { uuid } from "expo-modules-core";
import * as SecureStore from "expo-secure-store";
import { NavigationContainer, useNavigation } from "@react-navigation/native";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { createNativeStackNavigator, type NativeStackScreenProps } from "@react-navigation/native-stack";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  createMatchSubmitter,
  DuplicateMatchError,
  SubmissionStorageError,
  type Match,
  type MatchPayload,
  type MatchSet,
  type Player,
  type PlayerGender,
  type PlayerInsights,
  type Ranking,
  type Role,
} from "@beach-ranker/api-client";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import {
  deriveWinnerFromSets,
  hasLiveRank,
  rankingStatus,
  validateMatchSets,
  hasSameDayLineup,
  INITIAL_RATING_OPTIONS,
  parseMatchDraft,
  rotatePartners,
  type MatchDraft,
  type MatchDraftError,
} from "@beach-ranker/domain";
import { languageOptions } from "./i18n";
import {
  blankSet,
  dateFromPlayedAt,
  toMatchPlayedAtIso,
  emptySets,
  normalizeSets,
  parseEditableScore,
  type EditableMatchSet,
  type ScoreField,
} from "./features/matches/model";
import { AuthContext, apiBaseUrl, type AuthState, useAuth, useAuthContext } from "./features/auth/AuthProvider";
import { mergeMatches } from "./features/data/matches";
import { AppDataProvider, useDataContext } from "./features/data/DataProvider";
import { LocaleContext, type LocaleState, useLocale, useLocaleContext } from "./features/locale/LocaleProvider";
import { Chat } from "./features/assistant/Chat";
import { Segmented } from "./components/Segmented";
import Svg, { Polyline } from "react-native-svg";

type RankingsStackParamList = {
  RankingsHome: { gender: PlayerGender };
  PlayerProfile: { playerId: string };
};

type MatchesStackParamList = {
  MatchesHome: undefined;
  MatchEditor: { match: Match };
};

type AddStackParamList = {
  AddHome: undefined;
};

type ProfileStackParamList = {
  ProfileHome: undefined;
};

type AdminStackParamList = {
  AdminHome: undefined;
};

type RootTabParamList = {
  Rankings: undefined;
  Matches: undefined;
  Add: undefined;
  Profile: undefined;
  Admin: undefined;
};

const RankingsStack = createNativeStackNavigator<RankingsStackParamList>();
const MatchesStack = createNativeStackNavigator<MatchesStackParamList>();
const AddStack = createNativeStackNavigator<AddStackParamList>();
const ProfileStack = createNativeStackNavigator<ProfileStackParamList>();
const AdminStack = createNativeStackNavigator<AdminStackParamList>();
const Tabs = createBottomTabNavigator<RootTabParamList>();

export default function App() {
  const auth = useAuth();
  const locale = useLocale();

  if (auth.loading) {
    return (
      <SafeAreaProvider>
        <LocaleContext.Provider value={locale}>
          <Centered label={locale.t("loadingApp")} />
        </LocaleContext.Provider>
      </SafeAreaProvider>
    );
  }

  if (!auth.user) {
    return (
      <SafeAreaProvider>
        <LocaleContext.Provider value={locale}>
          <LoginScreen auth={auth} />
        </LocaleContext.Provider>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <LocaleContext.Provider value={locale}>
        <AuthContext.Provider value={auth}>
          <AppDataProvider>
            <MatchRefreshNotice />
            <NavigationContainer>
              <Tabs.Navigator screenOptions={{ headerShown: false, tabBarActiveTintColor: colors.green }}>
                <Tabs.Screen
                  name="Rankings"
                  component={RankingsNavigator}
                  options={{
                    title: locale.t("rankings"),
                    tabBarIcon: ({ color, size }) => <TabIcon name="rankings" color={color} size={size} />,
                  }}
                />
                <Tabs.Screen
                  name="Matches"
                  component={MatchesNavigator}
                  options={{
                    title: locale.t("matches"),
                    tabBarIcon: ({ color, size }) => <TabIcon name="matches" color={color} size={size} />,
                  }}
                />
                <Tabs.Screen
                  name="Add"
                  component={AddNavigator}
                  options={{
                    title: locale.t("add"),
                    tabBarIcon: ({ color, size }) => <TabIcon name="add" color={color} size={size} />,
                  }}
                />
                <Tabs.Screen
                  name="Profile"
                  component={ProfileNavigator}
                  options={{
                    title: locale.t("profile"),
                    tabBarIcon: ({ color, size }) => <TabIcon name="profile" color={color} size={size} />,
                  }}
                />
                {auth.user.role === "ADMIN" && (
                  <Tabs.Screen
                    name="Admin"
                    component={AdminNavigator}
                    options={{
                      title: locale.t("admin"),
                      tabBarIcon: ({ color, size }) => <TabIcon name="admin" color={color} size={size} />,
                    }}
                  />
                )}
              </Tabs.Navigator>
            </NavigationContainer>
          </AppDataProvider>
        </AuthContext.Provider>
      </LocaleContext.Provider>
    </SafeAreaProvider>
  );
}

function TabIcon({
  name,
  color,
  size,
}: {
  name: "rankings" | "matches" | "add" | "profile" | "admin";
  color: string;
  size: number;
}) {
  if (name === "rankings") {
    return (
      <View style={[styles.tabIcon, { width: size, height: size }]}>
        <View style={styles.podium}>
          <View style={[styles.podiumBar, styles.podiumSecond, { backgroundColor: color }]} />
          <View style={[styles.podiumBar, styles.podiumFirst, { backgroundColor: color }]} />
          <View style={[styles.podiumBar, styles.podiumThird, { backgroundColor: color }]} />
        </View>
      </View>
    );
  }

  if (name === "matches") {
    return (
      <View style={[styles.tabIcon, { width: size, height: size }]}>
        <View style={[styles.matchIconCard, { borderColor: color }]}>
          <View style={[styles.matchIconLine, { backgroundColor: color }]} />
          <View style={[styles.matchIconLineShort, { backgroundColor: color }]} />
        </View>
      </View>
    );
  }

  if (name === "add") {
    return (
      <View style={[styles.tabIcon, { width: size, height: size }]}>
        <View style={[styles.addIconRing, { borderColor: color }]}>
          <View style={[styles.addIconHorizontal, { backgroundColor: color }]} />
          <View style={[styles.addIconVertical, { backgroundColor: color }]} />
        </View>
      </View>
    );
  }

  if (name === "profile") {
    return (
      <View style={[styles.tabIcon, { width: size, height: size }]}>
        <View style={[styles.profileIconHead, { borderColor: color }]} />
        <View style={[styles.profileIconBody, { borderColor: color }]} />
      </View>
    );
  }

  return (
    <View style={[styles.tabIcon, { width: size, height: size }]}>
      <View style={[styles.adminIconHead, { borderColor: color }]} />
      <View style={[styles.adminIconBody, { borderColor: color }]} />
    </View>
  );
}

function LoginScreen({ auth }: { auth: AuthState }) {
  const { t } = useLocaleContext();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await auth.login(email, password);
    } catch (error) {
      Alert.alert(t("loginFailed"), error instanceof Error ? error.message : t("couldNotSignIn"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.login}>
      <Text style={styles.brand}>BeachRanker</Text>
      <Text style={styles.subtitle}>{t("tagline")}</Text>
      <LanguageDropdown compact />
      <TextInput
        style={styles.input}
        autoCapitalize="none"
        keyboardType="email-address"
        placeholder={t("email")}
        value={email}
        onChangeText={setEmail}
      />
      <TextInput
        style={styles.input}
        placeholder={t("password")}
        secureTextEntry
        value={password}
        onChangeText={setPassword}
      />
      <PrimaryButton
        label={busy ? t("signingIn") : t("signIn")}
        disabled={busy || !email || !password}
        onPress={submit}
      />
      {auth.startupError && (
        <Text style={styles.help}>
          {t("startupCheckFailed")} {auth.startupError}
        </Text>
      )}
      {!apiBaseUrl && <Text style={styles.help}>{t("apiHint")}</Text>}
      {apiBaseUrl && <Text style={styles.help}>API: {apiBaseUrl}</Text>}
    </View>
  );
}

function RankingsNavigator() {
  const { t } = useLocaleContext();
  return (
    <RankingsStack.Navigator>
      <RankingsStack.Screen
        name="RankingsHome"
        component={RankingsScreen}
        initialParams={{ gender: "MEN" }}
        options={{ title: t("rankings") }}
      />
      <RankingsStack.Screen name="PlayerProfile" component={PlayerProfileScreen} options={{ title: t("player") }} />
    </RankingsStack.Navigator>
  );
}

function RankingsScreen({ route, navigation }: NativeStackScreenProps<RankingsStackParamList, "RankingsHome">) {
  const { rankings, loading, revision, reload } = useDataContext();
  const { t } = useLocaleContext();
  const gender = route.params.gender;
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const visibleRankings = rankings.filter(
    (player) => player.gender === gender && player.name.toLowerCase().includes(query),
  );

  if (loading && !revision) {
    return <Centered label={t("loadingRankings")} />;
  }

  return (
    <Screen scroll={false}>
      <Segmented
        value={gender}
        options={[
          { label: t("men"), value: "MEN" },
          { label: t("women"), value: "WOMEN" },
        ]}
        onChange={(next) => navigation.setParams({ gender: next })}
      />
      <View style={styles.searchBar}>
        <TextInput
          accessibilityLabel={t("searchPlayers")}
          placeholder={t("searchPlayers")}
          placeholderTextColor={colors.muted}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          style={[styles.input, styles.searchInput]}
          value={search}
          onChangeText={setSearch}
        />
        {search.length > 0 && (
          <Pressable accessibilityRole="button" style={styles.clearSearch} onPress={() => setSearch("")}>
            <Text style={styles.secondaryButtonText}>{t("clearSearch")}</Text>
          </Pressable>
        )}
      </View>
      <FlatList
        style={styles.list}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        data={visibleRankings}
        refreshing={loading}
        onRefresh={reload}
        keyExtractor={(player) => player.id}
        renderItem={({ item }) => (
          <RankingRow player={item} onPress={() => navigation.navigate("PlayerProfile", { playerId: item.id })} />
        )}
        ListEmptyComponent={<EmptyState label={query ? t("noPlayerResults") : t("noRankedPlayers")} />}
      />
    </Screen>
  );
}

function RankingRow({ player, onPress }: { player: Ranking; onPress: () => void }) {
  const { t } = useLocaleContext();
  const { rank, name, rating, matchesPlayed, wins, losses, recentDelta } = player;
  const status = rankingStatus(player);
  const place = [hasLiveRank(player) && `${t("rank")} ${rank}`, status !== "ranked" && t(status)]
    .filter(Boolean)
    .join(", ");
  const winRate = matchesPlayed ? `${Math.round((wins / matchesPlayed) * 100)}%` : "—";
  const change = matchesPlayed ? `${recentDelta > 0 ? "+" : ""}${recentDelta}` : "—";
  const summary = [
    `${place}, ${name}, ${rating} Elo`,
    matchesPlayed
      ? `${t("wins")}: ${wins}, ${t("losses")}: ${losses}, ${t("winRate")}: ${winRate}, ${t("latestChange")}: ${change}`
      : status === "inactive"
        ? t("noRatingHistory")
        : null,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={summary}
      accessibilityHint={t("openPlayer")}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      onPress={onPress}
    >
      <View style={styles.rankBadge}>
        <Text style={styles.rank}>{hasLiveRank(player) ? `#${rank}` : "—"}</Text>
      </View>
      <View style={styles.rowMain}>
        <Text style={styles.rowTitle}>{name}</Text>
        {status !== "ranked" && <Text style={styles.rowMeta}>{t(status)}</Text>}
        <Text style={styles.rowMeta}>
          {wins}–{losses} · {matchesPlayed} {t("played")} · {winRate}
        </Text>
      </View>
      <View style={styles.ratingColumn}>
        <Text style={styles.rating}>
          {rating} <Text style={styles.rowMeta}>Elo</Text>
        </Text>
        <Text style={[styles.delta, recentDelta > 0 && styles.gain, recentDelta < 0 && styles.loss]}>
          {t("latest")} {change}
        </Text>
      </View>
    </Pressable>
  );
}

function PlayerProfileScreen({ route }: NativeStackScreenProps<RankingsStackParamList, "PlayerProfile">) {
  const { rankings, revision } = useDataContext();
  const { t } = useLocaleContext();
  const player = rankings.find((candidate) => candidate.id === route.params.playerId);
  return player ? (
    <PlayerProfile key={`${player.id}:${revision}`} player={player} />
  ) : (
    <EmptyState label={t("playerNotFound")} />
  );
}

function PlayerProfile({ player }: { player: Ranking }) {
  const { api } = useAuthContext();
  const { t } = useLocaleContext();
  const [matches, setMatches] = useState<Match[]>([]);
  const [insights, setInsights] = useState<PlayerInsights | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const offset = useRef(0);

  const loadPage = useCallback(async () => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    setLoading(true);
    setFailed(false);
    try {
      const [page, stats] = await Promise.all([
        api.matches(player.id, { limit: 200, offset: offset.current }, { signal }),
        offset.current === 0 ? api.playerInsights(player.id, { signal }) : null,
      ]);
      if (signal.aborted) return;
      if (stats) setInsights(stats.insights);
      // Overlapping pages still consume the full number of rows returned by the API.
      offset.current += page.matches.length;
      setMatches((current) => mergeMatches(current, page.matches));
      setHasMore(page.hasMore && page.matches.length > 0);
    } catch {
      if (!signal.aborted) setFailed(true);
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setLoading(false);
      }
    }
  }, [api, player.id]);

  useEffect(() => {
    void loadPage();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [loadPage]);

  const status = rankingStatus(player);
  const place = [hasLiveRank(player) && `#${player.rank}`, status !== "ranked" && t(status)]
    .filter(Boolean)
    .join(" · ");
  return (
    <Screen scroll={false}>
      <ScreenHeader
        title={player.name}
        subtitle={`${place} · ${player.rating} Elo · ${player.wins}-${player.losses}`}
      />
      {loading && !matches.length ? (
        <Centered label={t("loadingMatches")} />
      ) : (
        <MatchList
          header={insights && <ProfileInsights insights={insights} />}
          matches={matches}
          hasMore={hasMore}
          loadingMore={loading}
          loadFailed={failed}
          onLoadMore={loadPage}
        />
      )}
    </Screen>
  );
}

function ProfileInsights({ insights }: { insights: PlayerInsights }) {
  const { dateLocale, t } = useLocaleContext();
  const points = insights.ratingHistory;
  const ratings = points.map((point) => point.rating);
  const min = Math.min(...ratings);
  const max = Math.max(...ratings);
  const range = max - min || 1;
  const polylinePoints = points
    .map((point, index) => {
      const x = 12 + (index / Math.max(points.length - 1, 1)) * 276;
      const y = 120 - 12 - ((point.rating - min) / range) * 96;
      return `${x},${y}`;
    })
    .join(" ");

  return (
    <View style={styles.insightsCard}>
      <Text style={styles.sectionTitle}>{t("ratingHistory")}</Text>
      <View style={styles.insightSummary}>
        <InsightMetric label={t("current")} value={insights.summary.currentRating} />
        <InsightMetric label={t("peak")} value={insights.summary.peakRating} />
        <InsightMetric label={t("ratedMatches")} value={insights.summary.ratedMatches} />
      </View>
      {points.length === 0 ? (
        <Text style={styles.rowMeta}>{t("noRatingHistory")}</Text>
      ) : (
        <>
          <Svg width="100%" height={120} viewBox="0 0 300 120" style={styles.ratingChart}>
            <Polyline points={polylinePoints} fill="none" stroke={colors.green} strokeWidth={3} />
          </Svg>
          <View style={styles.chartDates}>
            <Text style={styles.rowMeta}>
              {new Date(points[0].playedAt).toLocaleDateString(dateLocale, { timeZone: "UTC" })}
            </Text>
            <Text style={styles.rowMeta}>
              {new Date(points.at(-1)?.playedAt ?? "").toLocaleDateString(dateLocale, { timeZone: "UTC" })}
            </Text>
          </View>
        </>
      )}
      <Text style={styles.sectionTitle}>{t("headToHead")}</Text>
      {insights.headToHead.length === 0 ? (
        <Text style={styles.rowMeta}>{t("noHeadToHead")}</Text>
      ) : (
        insights.headToHead.map((record) => (
          <View key={record.playerId} style={styles.headToHeadRow}>
            <Text style={styles.rowTitle}>{record.playerName}</Text>
            <Text style={styles.rowMeta}>
              {record.wins}-{record.losses}
            </Text>
            <Text style={styles.rowMeta}>{Math.round((record.wins / record.matchesPlayed) * 100)}%</Text>
          </View>
        ))
      )}
    </View>
  );
}

function InsightMetric({ label, value }: { label: string; value: number }) {
  return (
    <View style={styles.insightMetric}>
      <Text style={styles.rowMeta}>{label}</Text>
      <Text style={styles.rating}>{value}</Text>
    </View>
  );
}

function MatchRefreshNotice() {
  const { matchRefreshFailed, refreshAfterMatchChange, loading } = useDataContext();
  const { t } = useLocaleContext();
  if (!matchRefreshFailed) return null;
  return (
    <SafeAreaView edges={["top"]}>
      <Text accessibilityRole="alert" style={styles.help}>
        {t("matchRefreshFailed")}
      </Text>
      <SecondaryButton label={t("retryRefresh")} disabled={loading} onPress={refreshAfterMatchChange} />
    </SafeAreaView>
  );
}

function MatchesNavigator() {
  const { t } = useLocaleContext();
  return (
    <MatchesStack.Navigator>
      <MatchesStack.Screen name="MatchesHome" component={MatchesScreen} options={{ title: t("matches") }} />
      <MatchesStack.Screen name="MatchEditor" component={MatchEditorScreen} options={{ title: t("correctMatch") }} />
    </MatchesStack.Navigator>
  );
}

function confirmMatch(action: "delete" | "rematch", match: Match, { t, dateLocale }: LocaleState) {
  const deleting = action === "delete";
  const details = [
    new Date(match.playedAt).toLocaleDateString(dateLocale, { timeZone: "UTC" }),
    `${t("teamA")}: ${match.teamA.map((player) => player.name).join(" / ")}`,
    `${t("teamB")}: ${match.teamB.map((player) => player.name).join(" / ")}`,
    formatScore(match.sets),
    `${t("enteredBy")} ${match.enteredBy.displayName}`,
  ].join("\n");
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      t(deleting ? "confirmDelete" : "confirmRematch"),
      deleting ? details : `${t("duplicateResult")}\n\n${details}`,
      [
        { text: t("cancel"), style: "cancel", onPress: () => resolve(false) },
        {
          text: t(deleting ? "delete" : "saveRematch"),
          style: deleting ? "destructive" : "default",
          onPress: () => resolve(true),
        },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

function MatchesScreen({ navigation }: NativeStackScreenProps<MatchesStackParamList, "MatchesHome">) {
  const { user, api } = useAuthContext();
  const locale = useLocaleContext();
  const deleting = useRef(false);
  const [deletePending, setDeletePending] = useState(false);
  const {
    viewerPlayerId,
    matchScope,
    changeMatchScope,
    matches,
    matchesHasMore,
    loadingMoreMatches,
    loadMoreMatches,
    refreshAfterMatchChange,
    loading,
    matchRefreshFailed,
  } = useDataContext();

  return (
    <Screen scroll={false}>
      {user?.role === "ADMIN" && viewerPlayerId && (
        <Segmented
          value={matchScope}
          options={[
            { label: locale.t("myMatches"), value: "mine" },
            { label: locale.t("allMatches"), value: "all" },
          ]}
          onChange={changeMatchScope}
        />
      )}
      <MatchList
        matches={matches}
        hasMore={matchesHasMore}
        loadingMore={loadingMoreMatches}
        onLoadMore={loadMoreMatches}
        canEdit={user?.role === "ADMIN" && !loading && !matchRefreshFailed && !deletePending}
        onEdit={(match) => navigation.navigate("MatchEditor", { match })}
        onDelete={async (match) => {
          if (deleting.current) return;
          deleting.current = true;
          try {
            if (!(await confirmMatch("delete", match, locale))) return;
            setDeletePending(true);
            await api.deleteMatch(match.id);
            await refreshAfterMatchChange();
          } finally {
            deleting.current = false;
            setDeletePending(false);
          }
        }}
      />
    </Screen>
  );
}

function AddMatchScreen() {
  return <MatchForm />;
}

function AddNavigator() {
  const { t } = useLocaleContext();
  return (
    <AddStack.Navigator>
      <AddStack.Screen name="AddHome" component={AddMatchScreen} options={{ title: t("addMatch") }} />
    </AddStack.Navigator>
  );
}

function MatchEditorScreen({ route }: NativeStackScreenProps<MatchesStackParamList, "MatchEditor">) {
  // The edited match may fall outside the first page after a refresh.
  return <MatchForm editingMatch={route.params.match} />;
}

const submitNewMatch = createMatchSubmitter({
  slot: (signature) => `beachranker.pending.${uuid.v5(signature, uuid.namespace.url)}`,
  newKey: uuid.v4,
  get: SecureStore.getItemAsync,
  set: SecureStore.setItemAsync,
  remove: SecureStore.deleteItemAsync,
});

function QuickLog({ disabled, onPreview }: { disabled: boolean; onPreview: (draft: MatchDraft) => void }) {
  const { players, viewerPlayerId } = useDataContext();
  const { t } = useLocaleContext();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<MatchDraftError>();

  function preview() {
    const result = parseMatchDraft(text, { players, viewerPlayerId, now: new Date() });
    if ("error" in result) return setError(result.error);
    Keyboard.dismiss();
    onPreview(result.draft);
    setOpen(false);
    setText("");
  }

  return (
    <View style={styles.field}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={t("quickLog")}
        style={styles.secondaryButton}
        onPress={() => setOpen(!open)}
      >
        <Text style={styles.secondaryButtonText}>
          {t("quickLog")} {open ? "−" : "+"}
        </Text>
      </Pressable>
      {open && (
        <>
          <Text style={styles.help}>{t("quickLogHelp")}</Text>
          <TextInput
            multiline
            style={[styles.input, styles.quickLogInput]}
            value={text}
            accessibilityLabel={t("quickLogDescription")}
            placeholder={t("quickLogDescription")}
            placeholderTextColor={colors.muted}
            onChangeText={(value) => {
              setText(value);
              setError(undefined);
            }}
          />
          {error && (
            <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.help}>
              {t(`quickLog_${error}`)}
            </Text>
          )}
          <SecondaryButton disabled={disabled || !text.trim()} label={t("quickLogPreview")} onPress={preview} />
        </>
      )}
    </View>
  );
}

function MatchForm({ editingMatch }: { editingMatch?: Match }) {
  const { api, user } = useAuthContext();
  const submitting = useRef(false);
  const { players, matches, refreshAfterMatchChange, viewerPlayerId } = useDataContext();
  const locale = useLocaleContext();
  const { t } = locale;
  const navigation = useNavigation();
  const [playedAt, setPlayedAt] = useState(() => dateFromPlayedAt(editingMatch?.playedAt));
  const [teamAPlayerIds, setTeamAPlayerIds] = useState(
    () => editingMatch?.teamA.map((player) => player.id) ?? ["", ""],
  );
  const [teamBPlayerIds, setTeamBPlayerIds] = useState(
    () => editingMatch?.teamB.map((player) => player.id) ?? ["", ""],
  );
  const [sets, setSets] = useState<EditableMatchSet[]>(() => editingMatch?.sets ?? emptySets);
  const [isRanked, setIsRanked] = useState(() => editingMatch?.isRanked ?? true);
  const [busy, setBusy] = useState(false);
  const activePlayers = players.filter((player) => player.active);
  const selected = [...teamAPlayerIds, ...teamBPlayerIds];
  const divisions = new Set(players.filter((player) => selected.includes(player.id)).map((player) => player.gender));
  const mixedDivisions = divisions.size > 1;
  const countsForRanking = isRanked && !mixedDivisions;
  const playedOn = toMatchPlayedAtIso(playedAt).slice(0, 10);
  const duplicate = hasSameDayLineup(matches, playedOn, selected, editingMatch?.id);
  const rotation =
    !editingMatch && sets.every((set) => set.teamAPoints === "" && set.teamBPoints === "")
      ? rotatePartners(selected)
      : null;

  function setPlayer(team: "A" | "B", index: number, playerId: string) {
    const setter = team === "A" ? setTeamAPlayerIds : setTeamBPlayerIds;
    setter((current) => current.map((value, currentIndex) => (currentIndex === index ? playerId : value)));
  }

  function setSet(index: number, key: ScoreField, value: string) {
    setSets((current) =>
      current.map((set, currentIndex) => (currentIndex === index ? { ...set, [key]: parseEditableScore(value) } : set)),
    );
  }

  async function submit(keepTeams: boolean) {
    if (!user || submitting.current) return;
    if (selected.some((id) => !id) || new Set(selected).size !== 4) {
      Alert.alert(t("selectFourUnique"));
      return;
    }
    const numericSets = normalizeSets(sets);
    if (!numericSets) {
      Alert.alert(t("enterScores"));
      return;
    }
    if (validateMatchSets(numericSets, countsForRanking) || !deriveWinnerFromSets(numericSets)) {
      Alert.alert(t("invalidScores"));
      return;
    }
    const payload: MatchPayload = {
      playedAt: toMatchPlayedAtIso(playedAt, editingMatch?.playedAt),
      teamAPlayerIds,
      teamBPlayerIds,
      sets: numericSets,
      isTiebreak: sets.length >= 3,
      isRanked: countsForRanking,
    };
    submitting.current = true;
    setBusy(true);
    try {
      if (editingMatch) {
        await api.updateMatch(editingMatch.id, payload);
      } else {
        try {
          await submitNewMatch(user.id, payload, api.createMatch);
        } catch (error) {
          if (!(error instanceof DuplicateMatchError)) throw error;
          if (!(await confirmMatch("rematch", error.match, locale))) return;
          await submitNewMatch(user.id, payload, (intent, key) => api.createMatch(intent, key, error.match.id));
        }
      }
    } catch (error) {
      const message =
        error instanceof SubmissionStorageError
          ? t("submissionStorageFailed")
          : error instanceof Error
            ? error.message
            : t("requestFailed");
      Alert.alert(t("couldNotSaveMatch"), message);
      return;
    } finally {
      submitting.current = false;
      setBusy(false);
    }

    if (!editingMatch) {
      setSets(emptySets);
      setTeamAPlayerIds(keepTeams ? payload.teamAPlayerIds : ["", ""]);
      setTeamBPlayerIds(keepTeams ? payload.teamBPlayerIds : ["", ""]);
      if (!keepTeams) {
        setPlayedAt(dateFromPlayedAt());
        setIsRanked(true);
      }
    }
    if (!keepTeams && navigation.canGoBack()) {
      navigation.goBack();
    }
    await refreshAfterMatchChange();
  }

  function preview(draft: MatchDraft) {
    setPlayedAt(dateFromPlayedAt(draft.playedOn));
    setTeamAPlayerIds(draft.teamAPlayerIds);
    setTeamBPlayerIds(draft.teamBPlayerIds);
    setSets(draft.sets);
    setIsRanked(draft.isRanked);
  }

  return (
    <Screen compactTop>
      {!editingMatch && (
        <>
          <QuickLog disabled={busy} onPreview={preview} />
          <Chat
            key={user?.id}
            disabled={busy}
            players={players}
            viewerPlayerId={viewerPlayerId}
            language={locale.language}
            chat={api.chat}
            onPreview={(draft) => {
              if (selected.some(Boolean) || sets.some((s) => s.teamAPoints !== "" || s.teamBPoints !== "")) {
                Alert.alert(t("chatReplace"), undefined, [
                  { text: t("cancel"), style: "cancel" },
                  { text: t("quickLogPreview"), onPress: () => preview(draft) },
                ]);
              } else preview(draft);
            }}
          />
        </>
      )}
      <DateField key={playedOn} label={t("playedOn")} value={playedAt} onChange={setPlayedAt} />
      {teamAPlayerIds.map((value, index) => (
        <PlayerPicker
          key={`a-${index}`}
          label={`${t("teamA")} ${t("player").toLowerCase()} ${index + 1}`}
          players={activePlayers}
          value={value}
          onChange={(id) => setPlayer("A", index, id)}
        />
      ))}
      {teamBPlayerIds.map((value, index) => (
        <PlayerPicker
          key={`b-${index}`}
          label={`${t("teamB")} ${t("player").toLowerCase()} ${index + 1}`}
          players={activePlayers}
          value={value}
          onChange={(id) => setPlayer("B", index, id)}
        />
      ))}
      {sets.map((set, index) => (
        <View key={index} style={styles.setRow}>
          <Text style={styles.label}>
            {t("set")} {index + 1}
          </Text>
          <TextInput
            style={styles.scoreInput}
            accessibilityLabel={`${t("set")} ${index + 1}, ${t("teamA")}`}
            placeholder={t("teamA")}
            placeholderTextColor={colors.muted}
            keyboardType="number-pad"
            value={String(set.teamAPoints)}
            onChangeText={(value) => setSet(index, "teamAPoints", value)}
          />
          <TextInput
            style={styles.scoreInput}
            accessibilityLabel={`${t("set")} ${index + 1}, ${t("teamB")}`}
            placeholder={t("teamB")}
            placeholderTextColor={colors.muted}
            keyboardType="number-pad"
            value={String(set.teamBPoints)}
            onChangeText={(value) => setSet(index, "teamBPoints", value)}
          />
        </View>
      ))}
      {sets.length < 3 && <SecondaryButton label={t("addSet")} onPress={() => setSets([...sets, blankSet()])} />}
      {sets.length > 1 && (
        <SecondaryButton label={t("removeSet")} onPress={() => setSets((current) => current.slice(0, -1))} />
      )}
      {rotation && (
        <>
          <SecondaryButton
            label={t("rotatePartners")}
            disabled={busy}
            onPress={() => {
              setTeamAPlayerIds(rotation.teamAPlayerIds);
              setTeamBPlayerIds(rotation.teamBPlayerIds);
            }}
          />
          <SecondaryButton
            label={t("clearTeams")}
            disabled={busy}
            onPress={() => {
              setTeamAPlayerIds(["", ""]);
              setTeamBPlayerIds(["", ""]);
              setIsRanked(true);
            }}
          />
        </>
      )}
      <Pressable
        style={styles.checkboxRow}
        accessibilityRole="switch"
        accessibilityLabel={t("countForRanking")}
        accessibilityState={{ checked: countsForRanking, disabled: mixedDivisions }}
        disabled={mixedDivisions}
        onPress={() => setIsRanked((current) => !current)}
      >
        <Switch accessible={false} value={countsForRanking} disabled={mixedDivisions} onValueChange={setIsRanked} />
        <Text style={styles.checkboxLabel}>{t("countForRanking")}</Text>
      </Pressable>
      {duplicate && (
        <Text accessibilityLiveRegion="polite" style={styles.help}>
          {t("duplicateWarning")}
        </Text>
      )}
      {mixedDivisions && (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.help}>
          {t("mixedDivisions")}
        </Text>
      )}
      <PrimaryButton
        label={busy ? t("saving") : editingMatch ? t("saveCorrection") : t("saveMatch")}
        disabled={busy}
        onPress={() => void submit(false)}
      />
      {!editingMatch && (
        <SecondaryButton label={t("saveAndKeepTeams")} disabled={busy} onPress={() => void submit(true)} />
      )}
    </Screen>
  );
}

function AdminNavigator() {
  const { t } = useLocaleContext();
  return (
    <AdminStack.Navigator>
      <AdminStack.Screen name="AdminHome" component={AdminScreen} options={{ title: t("admin") }} />
    </AdminStack.Navigator>
  );
}

function ProfileScreen() {
  const { user, logout } = useAuthContext();
  const { t } = useLocaleContext();

  return (
    <Screen scroll={false} compactTop>
      <View style={styles.profileCard}>
        <Text style={styles.profileName}>{user?.displayName}</Text>
        <Text style={styles.profileMeta}>{user?.email}</Text>
        <Text style={styles.profileMeta}>{user?.role}</Text>
      </View>
      <LanguageDropdown />
      <PrimaryButton
        label={t("logOut")}
        onPress={() => logout().catch((error: Error) => Alert.alert(t("couldNotLogOut"), error.message))}
      />
    </Screen>
  );
}

function ProfileNavigator() {
  const { t } = useLocaleContext();
  return (
    <ProfileStack.Navigator>
      <ProfileStack.Screen name="ProfileHome" component={ProfileScreen} options={{ title: t("profile") }} />
    </ProfileStack.Navigator>
  );
}

function AdminScreen() {
  const { api } = useAuthContext();
  const { players, refresh } = useDataContext();
  const { t } = useLocaleContext();
  const [playerName, setPlayerName] = useState("");
  const [gender, setGender] = useState<PlayerGender>("MEN");
  const [rating, setRating] = useState(1500);
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("PLAYER");
  const [linkedPlayerId, setLinkedPlayerId] = useState("");

  async function createPlayer() {
    await api.createPlayer(playerName, rating, gender);
    setPlayerName("");
    await refresh();
  }

  async function createUser() {
    await api.createUser({
      email,
      displayName,
      password,
      role,
      playerId: linkedPlayerId || undefined,
    });
    setEmail("");
    setDisplayName("");
    setPassword("");
    setRole("PLAYER");
    setLinkedPlayerId("");
  }

  return (
    <Screen>
      <ScreenHeader title={t("admin")} subtitle={t("addPlayersAndUsers")} />
      <Text style={styles.sectionTitle}>{t("addPlayer")}</Text>
      <TextInput style={styles.input} placeholder={t("playerName")} value={playerName} onChangeText={setPlayerName} />
      <SelectField
        label={t("gender")}
        value={gender}
        options={[
          { label: t("men"), value: "MEN" },
          { label: t("women"), value: "WOMEN" },
        ]}
        onChange={setGender}
      />
      <SelectField
        label={t("initialRating")}
        value={rating}
        options={INITIAL_RATING_OPTIONS.map((option) => ({ label: `${option} Elo`, value: option }))}
        onChange={setRating}
      />
      <PrimaryButton
        label={t("addPlayer")}
        disabled={!playerName}
        onPress={() => createPlayer().catch((error: Error) => Alert.alert(t("couldNotAddPlayer"), error.message))}
      />

      <Text style={styles.sectionTitle}>{t("createUser")}</Text>
      <TextInput
        style={styles.input}
        autoCapitalize="none"
        keyboardType="email-address"
        placeholder={t("email")}
        value={email}
        onChangeText={setEmail}
      />
      <TextInput
        style={styles.input}
        placeholder={t("displayName")}
        value={displayName}
        onChangeText={setDisplayName}
      />
      <TextInput
        style={styles.input}
        placeholder={t("temporaryPassword")}
        secureTextEntry
        value={password}
        onChangeText={setPassword}
      />
      <SelectField
        label={t("role")}
        value={role}
        options={[
          { label: t("playerRole"), value: "PLAYER" },
          { label: t("adminRole"), value: "ADMIN" },
        ]}
        onChange={setRole}
      />
      <PlayerPicker
        label={t("linkedPlayer")}
        players={players}
        value={linkedPlayerId}
        onChange={setLinkedPlayerId}
        optional
      />
      <PrimaryButton
        label={t("createUser")}
        disabled={!email || !displayName || password.length < 8}
        onPress={() => createUser().catch((error: Error) => Alert.alert(t("couldNotCreateUser"), error.message))}
      />
    </Screen>
  );
}

function MatchList({
  header,
  loadFailed = false,
  matches,
  canEdit = false,
  onEdit,
  onDelete,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
}: {
  header?: React.ReactElement | null;
  loadFailed?: boolean;
  matches: Match[];
  canEdit?: boolean;
  onEdit?: (match: Match) => void;
  onDelete?: (match: Match) => Promise<void>;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => Promise<void>;
}) {
  const { t, dateLocale } = useLocaleContext();
  const { loading, reload } = useDataContext();
  return (
    <FlatList
      style={styles.list}
      refreshing={loading}
      onRefresh={reload}
      ListHeaderComponent={header}
      ListEmptyComponent={loadFailed ? null : <EmptyState label={t("noMatchesFound")} />}
      data={matches}
      keyExtractor={(match) => match.id}
      renderItem={({ item }) => (
        <View style={styles.card}>
          <Text style={styles.rowMeta}>
            {new Date(item.playedAt).toLocaleDateString(dateLocale, { timeZone: "UTC" })}{" "}
            {item.rated ? "" : `· ${t("unrated")}`}
          </Text>
          <Text style={styles.rowTitle}>
            {t("teamA")}: {item.teamA.map((player) => player.name).join(" / ")}
          </Text>
          <Text style={styles.rowTitle}>
            {t("teamB")}: {item.teamB.map((player) => player.name).join(" / ")}
          </Text>
          <Text style={styles.rowMeta}>
            {formatScore(item.sets)} · {t("enteredBy")} {item.enteredBy.displayName}
          </Text>
          {canEdit && (
            <View style={styles.actions}>
              <SecondaryButton label={t("edit")} onPress={() => onEdit?.(item)} />
              <SecondaryButton
                label={t("delete")}
                onPress={() =>
                  void onDelete?.(item).catch((error: Error) => Alert.alert(t("couldNotDeleteMatch"), error.message))
                }
              />
            </View>
          )}
        </View>
      )}
      ListFooterComponent={
        (hasMore || loadFailed) && onLoadMore ? (
          <View>
            {loadFailed && (
              <Text accessibilityRole="alert" style={styles.help}>
                {t("loadMatchesFailed")}
              </Text>
            )}
            <SecondaryButton
              label={loadingMore ? t("loadingMore") : hasMore ? t("loadMore") : t("retry")}
              disabled={loadingMore}
              onPress={() => {
                onLoadMore().catch(() => Alert.alert(t("loadMatchesFailed")));
              }}
            />
          </View>
        ) : null
      }
    />
  );
}

function PlayerPicker({
  label,
  players,
  value,
  onChange,
  optional = false,
}: {
  label: string;
  players: Player[];
  value: string;
  onChange: (playerId: string) => void;
  optional?: boolean;
}) {
  const { t } = useLocaleContext();
  const options = [
    optional ? { label: t("noLinkedPlayer"), value: "" } : { label: t("selectPlayer"), value: "" },
    ...players.map((player) => ({ label: player.name, value: player.id })),
  ];

  return (
    <SelectField
      label={label}
      value={value}
      options={options}
      placeholder={optional ? t("noLinkedPlayer") : t("selectPlayer")}
      onChange={onChange}
    />
  );
}

function LanguageDropdown({ compact = false }: { compact?: boolean }) {
  const { language, setLanguage, t } = useLocaleContext();
  const options = languageOptions.map((option) => ({
    label: compact ? option.shortLabel : option.label,
    value: option.value,
  }));

  return (
    <SelectField
      label={t("language")}
      value={language}
      options={options}
      onChange={(nextLanguage) => {
        setLanguage(nextLanguage).catch(() => undefined);
      }}
    />
  );
}

function SelectField<T extends string | number>({
  label,
  value,
  options,
  placeholder,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ label: string; value: T }>;
  placeholder?: string;
  onChange: (value: T) => void;
}) {
  const { t } = useLocaleContext();
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);
  const fallbackLabel = placeholder ?? t("select");
  const displayLabel = String(selected?.value ?? "") === "" ? fallbackLabel : (selected?.label ?? fallbackLabel);

  function select(next: T) {
    onChange(next);
    setOpen(false);
  }

  return (
    <Field label={label}>
      <Pressable style={styles.selectButton} onPress={() => setOpen(true)}>
        <Text style={[styles.selectText, !selected && styles.selectPlaceholder]}>{displayLabel}</Text>
        <Text style={styles.selectChevron}>v</Text>
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.selectModal}>
            <View style={styles.selectModalHeader}>
              <Text style={styles.selectModalTitle}>{label}</Text>
              <Pressable onPress={() => setOpen(false)}>
                <Text style={styles.logoutText}>{t("close")}</Text>
              </Pressable>
            </View>
            <FlatList
              data={options}
              keyExtractor={(option) => String(option.value)}
              renderItem={({ item }) => (
                <Pressable
                  style={[styles.selectOption, item.value === value && styles.selectOptionActive]}
                  onPress={() => select(item.value)}
                >
                  <Text style={[styles.selectOptionText, item.value === value && styles.selectOptionTextActive]}>
                    {item.label}
                  </Text>
                </Pressable>
              )}
            />
          </Pressable>
        </Pressable>
      </Modal>
    </Field>
  );
}

function DateField({ label, value, onChange }: { label: string; value: Date; onChange: (value: Date) => void }) {
  const { dateLocale, t } = useLocaleContext();
  const [open, setOpen] = useState(false);
  const [monthCursor, setMonthCursor] = useState(() => startOfMonth(value));
  const days = buildMonthDays(monthCursor);

  function selectDate(next: Date) {
    onChange(next);
    setMonthCursor(startOfMonth(next));
    setOpen(false);
  }

  return (
    <Field label={label}>
      <Pressable style={styles.selectButton} onPress={() => setOpen(true)}>
        <Text style={styles.selectText}>{formatDisplayDate(value, dateLocale)}</Text>
        <Text style={styles.selectChevron}>v</Text>
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.dateModal}>
            <View style={styles.selectModalHeader}>
              <Text style={styles.selectModalTitle}>{label}</Text>
              <Pressable onPress={() => setOpen(false)}>
                <Text style={styles.logoutText}>{t("close")}</Text>
              </Pressable>
            </View>
            <View style={styles.monthHeader}>
              <Pressable
                style={styles.monthNavButton}
                onPress={() => setMonthCursor((current) => addMonths(current, -1))}
              >
                <Text style={styles.monthNavText}>{"<"}</Text>
              </Pressable>
              <Text style={styles.monthTitle}>{formatMonthYear(monthCursor, dateLocale)}</Text>
              <Pressable
                style={styles.monthNavButton}
                onPress={() => setMonthCursor((current) => addMonths(current, 1))}
              >
                <Text style={styles.monthNavText}>{">"}</Text>
              </Pressable>
            </View>
            <View style={styles.weekdayRow}>
              {["S", "M", "T", "W", "T", "F", "S"].map((weekday, index) => (
                <Text key={`${weekday}-${index}`} style={styles.weekdayText}>
                  {weekday}
                </Text>
              ))}
            </View>
            <View style={styles.calendarGrid}>
              {days.map((day, index) =>
                day ? (
                  <Pressable
                    key={day.toISOString()}
                    style={[styles.calendarDay, sameDay(day, value) && styles.calendarDaySelected]}
                    onPress={() => selectDate(day)}
                  >
                    <Text style={[styles.calendarDayText, sameDay(day, value) && styles.calendarDayTextSelected]}>
                      {day.getDate()}
                    </Text>
                  </Pressable>
                ) : (
                  <View key={`empty-${index}`} style={styles.calendarDay} />
                ),
              )}
            </View>
            <PrimaryButton label={t("today")} onPress={() => selectDate(new Date())} />
          </Pressable>
        </Pressable>
      </Modal>
    </Field>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      {children}
    </View>
  );
}

function ScreenHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <View style={styles.screenHeader}>
      <Text style={styles.screenHeaderTitle}>{title}</Text>
      {subtitle ? <Text style={styles.screenHeaderSubtitle}>{subtitle}</Text> : null}
    </View>
  );
}

function startOfMonth(value: Date) {
  return new Date(value.getFullYear(), value.getMonth(), 1);
}

function addMonths(value: Date, delta: number) {
  return new Date(value.getFullYear(), value.getMonth() + delta, 1);
}

function buildMonthDays(month: Date) {
  const firstDay = month.getDay();
  const totalDays = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: Array<Date | null> = [];
  for (let index = 0; index < firstDay; index += 1) {
    cells.push(null);
  }
  for (let day = 1; day <= totalDays; day += 1) {
    cells.push(new Date(month.getFullYear(), month.getMonth(), day));
  }
  return cells;
}

function sameDay(left: Date, right: Date) {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

function formatDisplayDate(value: Date, locale: string) {
  return value.toLocaleDateString(locale, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatMonthYear(value: Date, locale: string) {
  return value.toLocaleDateString(locale, {
    month: "long",
    year: "numeric",
  });
}

function PrimaryButton({ label, disabled, onPress }: { label: string; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      style={[styles.primaryButton, disabled && styles.disabled]}
      disabled={disabled}
      onPress={onPress}
    >
      <Text style={styles.primaryButtonText}>{label}</Text>
    </Pressable>
  );
}

function SecondaryButton({ label, disabled, onPress }: { label: string; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      style={[styles.secondaryButton, disabled && styles.disabled]}
      disabled={disabled}
      onPress={onPress}
    >
      <Text style={styles.secondaryButtonText}>{label}</Text>
    </Pressable>
  );
}

function Screen({
  children,
  scroll = true,
  compactTop = false,
}: {
  children: ReactNode;
  scroll?: boolean;
  compactTop?: boolean;
}) {
  const contentStyle = compactTop ? styles.screenCompact : styles.screen;
  const containerStyle = compactTop ? styles.screenContainerCompact : styles.screenContainer;

  if (!scroll) {
    return (
      <SafeAreaView edges={["left", "right"]} style={styles.safeScreen}>
        <View style={containerStyle}>{children}</View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={["left", "right"]} style={styles.safeScreen}>
      <ScrollView style={styles.scrollScreen} contentContainerStyle={contentStyle} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

function Centered({ label }: { label: string }) {
  return (
    <View style={styles.centered}>
      <ActivityIndicator color={colors.green} />
      <Text style={styles.subtitle}>{label}</Text>
    </View>
  );
}

function EmptyState({ label }: { label: string }) {
  return (
    <View style={styles.empty}>
      <Text accessibilityLiveRegion="polite" style={styles.subtitle}>
        {label}
      </Text>
    </View>
  );
}

function formatScore(sets: MatchSet[]) {
  return sets.map((set) => `${set.teamAPoints}-${set.teamBPoints}`).join(", ");
}

const colors = {
  green: "#19705f",
  ink: "#17211d",
  muted: "#65726b",
  line: "#d9e1d7",
  bg: "#f3f7f2",
  card: "#ffffff",
};

const styles = StyleSheet.create({
  login: {
    flex: 1,
    justifyContent: "center",
    gap: 14,
    padding: 24,
    backgroundColor: colors.bg,
  },
  safeScreen: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  scrollScreen: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  screen: {
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16,
    backgroundColor: colors.bg,
  },
  screenCompact: {
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16,
    backgroundColor: colors.bg,
  },
  screenContainer: {
    flex: 1,
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16,
    backgroundColor: colors.bg,
  },
  screenContainerCompact: {
    flex: 1,
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16,
    backgroundColor: colors.bg,
  },
  screenHeader: {
    gap: 4,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    padding: 14,
    backgroundColor: colors.card,
  },
  screenHeaderTitle: {
    color: colors.ink,
    fontSize: 20,
    fontWeight: "900",
  },
  screenHeaderSubtitle: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
  },
  sectionTitle: {
    color: colors.ink,
    fontSize: 16,
    fontWeight: "800",
  },
  list: {
    flex: 1,
  },
  tabIcon: {
    alignItems: "center",
    justifyContent: "center",
  },
  podium: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 2,
    height: 20,
  },
  podiumBar: {
    width: 5,
    borderRadius: 2,
  },
  podiumFirst: {
    height: 20,
  },
  podiumSecond: {
    height: 14,
    opacity: 0.75,
  },
  podiumThird: {
    height: 10,
    opacity: 0.55,
  },
  matchIconCard: {
    width: 21,
    height: 17,
    justifyContent: "center",
    gap: 4,
    borderWidth: 2,
    borderRadius: 4,
    paddingHorizontal: 4,
  },
  matchIconLine: {
    width: 10,
    height: 2,
    borderRadius: 1,
  },
  matchIconLineShort: {
    width: 7,
    height: 2,
    borderRadius: 1,
  },
  addIconRing: {
    width: 22,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderRadius: 11,
  },
  addIconHorizontal: {
    position: "absolute",
    width: 11,
    height: 2,
    borderRadius: 1,
  },
  addIconVertical: {
    position: "absolute",
    width: 2,
    height: 11,
    borderRadius: 1,
  },
  adminIconHead: {
    width: 8,
    height: 8,
    borderWidth: 2,
    borderRadius: 4,
  },
  adminIconBody: {
    width: 18,
    height: 9,
    marginTop: 2,
    borderWidth: 2,
    borderTopLeftRadius: 9,
    borderTopRightRadius: 9,
    borderBottomWidth: 0,
  },
  profileIconHead: {
    width: 9,
    height: 9,
    borderWidth: 2,
    borderRadius: 4.5,
  },
  profileIconBody: {
    width: 18,
    height: 8,
    marginTop: 2,
    borderWidth: 2,
    borderTopLeftRadius: 9,
    borderTopRightRadius: 9,
    borderBottomWidth: 0,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    backgroundColor: colors.bg,
  },
  brand: {
    color: colors.ink,
    fontSize: 34,
    fontWeight: "800",
  },
  subtitle: {
    color: colors.muted,
    fontSize: 15,
  },
  help: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
  },
  quickLogInput: {
    minHeight: 84,
    paddingVertical: 10,
    textAlignVertical: "top",
  },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    paddingHorizontal: 12,
    color: colors.ink,
    backgroundColor: colors.card,
  },
  field: {
    gap: 6,
  },
  selectButton: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    paddingHorizontal: 12,
    backgroundColor: colors.card,
  },
  selectText: {
    flex: 1,
    color: colors.ink,
    fontSize: 15,
    fontWeight: "700",
  },
  selectPlaceholder: {
    color: colors.muted,
  },
  selectChevron: {
    marginLeft: 8,
    color: colors.green,
    fontSize: 13,
    fontWeight: "900",
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0, 0, 0, 0.28)",
  },
  selectModal: {
    maxHeight: "72%",
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    padding: 16,
    backgroundColor: colors.bg,
  },
  dateModal: {
    maxHeight: "78%",
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    padding: 16,
    backgroundColor: colors.bg,
  },
  selectModalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  monthHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  monthNavButton: {
    minWidth: 40,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    backgroundColor: colors.card,
  },
  monthNavText: {
    color: colors.green,
    fontSize: 18,
    fontWeight: "900",
  },
  monthTitle: {
    color: colors.ink,
    fontSize: 16,
    fontWeight: "900",
  },
  weekdayRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  weekdayText: {
    width: 36,
    color: colors.muted,
    textAlign: "center",
    fontSize: 12,
    fontWeight: "800",
  },
  calendarGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginBottom: 12,
  },
  calendarDay: {
    width: "14.2857%",
    aspectRatio: 1,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 6,
    borderRadius: 8,
  },
  calendarDaySelected: {
    backgroundColor: colors.green,
  },
  calendarDayText: {
    color: colors.ink,
    fontWeight: "700",
  },
  calendarDayTextSelected: {
    color: "#ffffff",
    fontWeight: "900",
  },
  selectModalTitle: {
    color: colors.ink,
    fontSize: 18,
    fontWeight: "900",
  },
  selectOption: {
    minHeight: 46,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    marginBottom: 8,
    paddingHorizontal: 12,
    backgroundColor: colors.card,
  },
  selectOptionActive: {
    borderColor: colors.green,
    backgroundColor: "#e8efe5",
  },
  selectOptionText: {
    color: colors.ink,
    fontSize: 15,
    fontWeight: "700",
  },
  selectOptionTextActive: {
    color: colors.green,
    fontWeight: "900",
  },
  label: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: "700",
  },
  primaryButton: {
    minHeight: 46,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    backgroundColor: colors.green,
  },
  primaryButtonText: {
    color: "#ffffff",
    fontWeight: "800",
  },
  secondaryButton: {
    minHeight: 38,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    paddingHorizontal: 12,
    backgroundColor: colors.card,
  },
  secondaryButtonText: {
    color: colors.green,
    fontWeight: "800",
  },
  disabled: {
    opacity: 0.5,
  },
  segmented: {
    flexDirection: "row",
    gap: 6,
    padding: 4,
    borderRadius: 10,
    backgroundColor: "#e8efe5",
  },
  segment: {
    flex: 1,
    alignItems: "center",
    borderRadius: 8,
    paddingVertical: 10,
  },
  segmentActive: {
    backgroundColor: colors.green,
  },
  segmentText: {
    color: colors.muted,
    fontWeight: "800",
  },
  segmentTextActive: {
    color: "#ffffff",
  },
  searchBar: {
    flexDirection: "row",
    gap: 8,
  },
  searchInput: {
    flex: 1,
  },
  clearSearch: {
    minHeight: 44,
    paddingHorizontal: 6,
    justifyContent: "center",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    marginBottom: 8,
    padding: 12,
    backgroundColor: colors.card,
  },
  rowPressed: {
    borderColor: colors.green,
    backgroundColor: "#edf6f1",
  },
  rankBadge: {
    minWidth: 36,
    alignItems: "center",
    paddingHorizontal: 5,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: "#e8efe5",
  },
  rank: {
    color: colors.green,
    fontWeight: "900",
    fontVariant: ["tabular-nums"],
  },
  rowMain: {
    flex: 1,
    gap: 4,
  },
  ratingColumn: {
    alignItems: "flex-end",
    gap: 2,
  },
  delta: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  gain: {
    color: colors.green,
  },
  loss: {
    color: "#a23b32",
  },
  rowTitle: {
    color: colors.ink,
    fontSize: 16,
    fontWeight: "800",
  },
  rowMeta: {
    color: colors.muted,
    fontSize: 13,
  },
  rating: {
    color: colors.ink,
    fontSize: 18,
    fontWeight: "900",
  },
  card: {
    gap: 8,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    marginBottom: 12,
    padding: 14,
    backgroundColor: colors.card,
  },
  actions: {
    flexDirection: "row",
    gap: 8,
  },
  setRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  checkboxRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  checkboxLabel: {
    color: colors.ink,
    flex: 1,
  },
  scoreInput: {
    flex: 1,
    maxWidth: 112,
    minHeight: 42,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    paddingHorizontal: 10,
    backgroundColor: colors.card,
  },
  empty: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 160,
  },
  accountBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    padding: 12,
    backgroundColor: colors.card,
  },
  accountName: {
    color: colors.ink,
    fontWeight: "800",
  },
  profileCard: {
    gap: 6,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    padding: 14,
    backgroundColor: colors.card,
  },
  profileName: {
    color: colors.ink,
    fontSize: 18,
    fontWeight: "900",
  },
  profileMeta: {
    color: colors.muted,
    fontSize: 14,
  },
  insightsCard: {
    gap: 10,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    padding: 14,
    backgroundColor: colors.card,
  },
  insightSummary: {
    flexDirection: "row",
    gap: 8,
  },
  insightMetric: {
    flex: 1,
    gap: 2,
    borderRadius: 8,
    padding: 8,
    backgroundColor: "#f4f7f2",
  },
  ratingChart: {
    borderRadius: 8,
    backgroundColor: "#f4f7f2",
  },
  chartDates: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  headToHeadRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderRadius: 8,
    padding: 10,
    backgroundColor: "#f4f7f2",
  },
  logoutText: {
    color: colors.green,
    fontWeight: "800",
  },
});

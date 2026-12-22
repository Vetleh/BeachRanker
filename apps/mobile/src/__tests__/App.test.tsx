import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Alert, AppState } from "react-native";
import { DuplicateMatchError, type Match, type Ranking } from "@beach-ranker/api-client";
import * as SecureStore from "expo-secure-store";
import App from "../App";

const mockStorage = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => mockStorage.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    mockStorage.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    mockStorage.delete(key);
  }),
}));

const player: Ranking = {
  id: "a",
  name: "Anders",
  gender: "MEN",
  active: true,
  initialRating: 1500,
  rating: 1520,
  rank: 1,
  wins: 2,
  losses: 1,
  matchesPlayed: 3,
  recentDelta: 12,
};
const rankings: Ranking[] = [
  player,
  { ...player, id: "b", name: "Bjørn", recentDelta: -8 },
  { ...player, id: "d", name: "David", rank: 3, rating: 1480, wins: 0, losses: 3, recentDelta: 0 },
  { ...player, id: "c", name: "Carl", rank: 0, rating: 1500, wins: 0, losses: 0, matchesPlayed: 0, recentDelta: 0 },
  {
    ...player,
    id: "f",
    name: "Finn",
    active: false,
    rank: 0,
    rating: 1700,
    wins: 5,
    losses: 0,
    matchesPlayed: 5,
    recentDelta: 9,
  },
  { ...player, id: "e", name: "Carla", gender: "WOMEN" },
];
const match: Match = {
  id: "first",
  playedAt: "2026-07-01T12:00:00Z",
  teamA: rankings.slice(0, 2).map((member) => ({ ...member, delta: 10 })),
  teamB: rankings.slice(2, 4).map((member) => ({ ...member, delta: -10 })),
  winningTeam: "A",
  sets: [{ teamAPoints: 21, teamBPoints: 18 }],
  isRanked: true,
  rated: true,
  isTiebreak: false,
  enteredBy: { id: "user-1", displayName: "Admin" },
};
const mockUser = { id: "user-1", role: "PLAYER" };
const mockApi = {
  rankings: jest.fn(async () => ({ rankings, viewerPlayerId: "a" })),
  players: jest.fn(async () => ({ players: rankings })),
  matches: jest.fn<
    Promise<{ matches: Match[]; hasMore: boolean }>,
    [string?, { limit: number; offset: number; scope?: "all" }?, { signal?: AbortSignal }?]
  >(),
  playerInsights: jest.fn().mockResolvedValue({
    insights: {
      summary: { currentRating: 1520, peakRating: 1520, ratedMatches: 3 },
      ratingHistory: [],
      headToHead: [],
    },
  }),
  createMatch: jest.fn(),
  updateMatch: jest.fn(),
  deleteMatch: jest.fn(),
};

jest.mock("../features/auth/AuthProvider", () => {
  const AuthContext = jest.requireActual("react").createContext(null);
  return {
    AuthContext,
    useAuth: () => ({ user: mockUser, api: mockApi }),
    useAuthContext: () => jest.requireActual("react").useContext(AuthContext),
  };
});
jest.mock("@beach-ranker/domain", () => jest.requireActual("../../../../packages/domain/dist/index.js"), {
  virtual: true,
});
// Jest resolves CommonJS while the shared client exposes only its ESM entry point.
jest.mock("@beach-ranker/api-client", () => jest.requireActual("../../../../packages/api-client/src/matchSubmission"), {
  virtual: true,
});
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

it("searches the selected division without changing tied ranks and clears a miss", async () => {
  await render(<App />);
  await screen.findByText("Anders");
  expect(screen.getAllByText("#1")).toHaveLength(2);
  expect(screen.getByText("#3")).toBeTruthy();
  expect(screen.getAllByText("Foreløpig")).toHaveLength(3);
  expect(screen.getByRole("button", { name: /Plass 1.*Foreløpig.*Anders/ })).toBeTruthy();
  const search = screen.getByLabelText("Søk etter spiller");
  await fireEvent.changeText(search, "  cArL ");
  expect(screen.getByText("Ingen rangerte kamper")).toBeTruthy();
  expect(screen.queryByText(/^#/)).toBeNull();
  expect(screen.queryByText("Carla")).toBeNull();
  expect(screen.queryByText("Anders")).toBeNull();
  await fireEvent.changeText(search, "missing");
  expect(screen.getByText("Ingen spillere passer søket.")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Tøm søk" }));
  expect(screen.getByDisplayValue("")).toBeTruthy();
  expect(screen.getByText("Anders")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Kvinner" }));
  expect(screen.getByText("Carla")).toBeTruthy();
  expect(screen.queryByText("Carl")).toBeNull();
});

it("opens an inactive profile without assigning a rank", async () => {
  await render(<App />);
  await screen.findByText("Finn");
  expect(screen.getByText("Inaktiv")).toBeTruthy();
  expect(screen.queryByText("#0")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: /^Inaktiv, Finn/ }));
  expect(await screen.findByText("Inaktiv · 1700 Elo · 5-0")).toBeTruthy();
  expect(await screen.findByText("Ingen kamper funnet.")).toBeTruthy();
});

it("shows win rate and latest Elo change, distinguishing unplayed from zero", async () => {
  await render(<App />);
  await screen.findByText("Anders");
  expect(screen.getAllByText(/67%/)).toHaveLength(2);
  expect(screen.getByText("Sist +12")).toBeTruthy();
  expect(screen.getByText("Sist -8")).toBeTruthy();
  expect(screen.getByText("Sist 0")).toBeTruthy();
  expect(screen.getByText("Sist —")).toBeTruthy();
  expect(screen.getByText(/0 spilt · —/)).toBeTruthy();
  expect(screen.getByText(/3 spilt · 0%/)).toBeTruthy();
  expect(
    screen.getByRole("button", { name: /Anders.*1520 Elo.*Seiersprosent: 67%.*Siste Elo-endring: \+12/ }),
  ).toBeTruthy();
});

beforeEach(() => {
  jest.clearAllMocks();
  mockStorage.clear();
  mockUser.id = "user-1";
  mockUser.role = "PLAYER";
  mockApi.matches.mockReset().mockResolvedValue({ matches: [], hasMore: false });
});

it("retries a failed first profile page instead of showing an empty history", async () => {
  await render(<App />);
  const row = await screen.findByText("Anders");
  mockApi.matches.mockRejectedValueOnce(new Error("offline"));
  await fireEvent.press(row);
  expect(screen.queryByText("Ingen kamper funnet.")).toBeNull();
  await fireEvent.press(screen.getByText("Prøv igjen"));
  expect(screen.getByText("Ingen kamper funnet.")).toBeTruthy();
});

async function openProfile() {
  await render(<App />);
  const row = await screen.findByText("Anders");
  mockApi.matches.mockResolvedValueOnce({ matches: [match], hasMore: true });
  await fireEvent.press(row);
  expect(screen.getByText(/Registrert av Admin/)).toBeTruthy();
}

it("pages a player profile by raw offset, keeping matches on errors and suppressing duplicates", async () => {
  await openProfile();
  mockApi.matches.mockRejectedValueOnce(new Error("offline"));
  await fireEvent.press(screen.getByText("Last flere"));
  expect(screen.getByRole("alert")).toHaveTextContent(/Kunne ikke hente kamper/);
  expect(screen.getByText(/Registrert av Admin/)).toBeTruthy();
  mockApi.matches.mockResolvedValueOnce({ matches: [match, { ...match, id: "second" }], hasMore: true });
  await fireEvent.press(screen.getByText("Last flere"));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getAllByText(/Registrert av Admin/)).toHaveLength(2);
  await fireEvent.press(screen.getByText("Last flere"));
  expect(screen.queryByText("Last flere")).toBeNull();
  expect(mockApi.matches.mock.calls.slice(1).map(([id, page]) => [id, page?.offset])).toEqual([
    ["a", 0],
    ["a", 1],
    ["a", 1],
    ["a", 3],
  ]);
  expect(mockApi.playerInsights).toHaveBeenCalledTimes(1);
});

it("cancels an in-flight page when leaving the profile and ignores a late result", async () => {
  await openProfile();
  let finish!: () => void;
  mockApi.matches.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ matches: [{ ...match, id: "late" }], hasMore: false });
      }),
  );
  const button = screen.getByText("Last flere");
  await fireEvent.press(button);
  await fireEvent.press(screen.getByText("Laster…"));
  expect(mockApi.matches).toHaveBeenCalledTimes(3);
  const signal = mockApi.matches.mock.calls[2][2]?.signal;
  await screen.unmount();
  expect(signal?.aborted).toBe(true);
  await render(<App />);
  await fireEvent.press(await screen.findByText("Bjørn"));
  await act(async () => finish());
  expect(screen.getByText("Ingen kamper funnet.")).toBeTruthy();
  expect(screen.queryByText(/Registrert av Admin/)).toBeNull();
});

async function openMatchForm() {
  await render(<App />);
  await screen.findByText("Anders");
  await fireEvent.press(screen.getByText("Legg til"));
}

async function selectMixedTeams() {
  await openMatchForm();
  for (const name of ["Anders", "Bjørn", "Carl", "Carla"]) {
    await fireEvent.press(screen.getAllByText("Velg spiller")[0]);
    await fireEvent.press(screen.getByText(name));
  }
}

async function enterSetScores() {
  for (const set of [1, 2]) {
    await fireEvent.changeText(screen.getByLabelText(`Sett ${set}, Lag A`), "21");
    await fireEvent.changeText(screen.getByLabelText(`Sett ${set}, Lag B`), "0");
  }
}

it("reuses a pending submission key from SecureStore only for that user until success", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    mockApi.createMatch.mockRejectedValueOnce(new Error("offline"));
    await selectMixedTeams();
    await enterSetScores();
    await fireEvent.press(screen.getByText("Lagre kamp"));
    expect(alert).toHaveBeenCalledWith("Kunne ikke lagre kampen", "offline");
    const key = mockApi.createMatch.mock.calls[0][1];
    expect(key).toMatch(/^[a-zA-Z0-9-]{1,128}$/);
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(expect.stringMatching(/^[\w.-]+$/), key);
    await screen.unmount();
    for (const user of ["user-2", "user-1", "user-1"]) {
      mockUser.id = user;
      await selectMixedTeams();
      await enterSetScores();
      await fireEvent.press(screen.getByText("Lagre kamp"));
      await screen.unmount();
    }
    const calls = mockApi.createMatch.mock.calls;
    expect(calls[1][1]).not.toBe(key);
    expect(calls[2]).toEqual(calls[0]);
    expect(calls[3][1]).not.toBe(key);
    expect(mockStorage.size).toBe(0);
  } finally {
    alert.mockRestore();
  }
});

it("keeps a cancelled duplicate draft and confirms a rematch once with the original submission key", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    const duplicate = new DuplicateMatchError({
      ...match,
      teamB: [rankings[3], rankings[5]].map((member) => ({ ...member, delta: 0 })),
      sets: [1, 2].map(() => ({ teamAPoints: 21, teamBPoints: 0 })),
    });
    await selectMixedTeams();
    await enterSetScores();
    mockApi.createMatch.mockRejectedValueOnce(duplicate);
    await fireEvent.press(screen.getByText("Lagre kamp"));
    expect(mockApi.createMatch).toHaveBeenCalledTimes(1);
    const [title, details, buttons] = alert.mock.calls[0];
    expect(title).toBe("Er dette en ny kamp?");
    expect(details).toMatch(/Anders \/ Bjørn[\s\S]*Carl \/ Carla[\s\S]*21-0, 21-0[\s\S]*Registrert av Admin/);
    expect(buttons?.[0]).toMatchObject({ text: "Avbryt", style: "cancel" });
    await act(async () => buttons?.[0].onPress?.());
    expect(mockApi.createMatch).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Sett 2, Lag B")).toHaveDisplayValue("0");
    expect(screen.getByText("Carla")).toBeTruthy();
    mockApi.createMatch.mockRejectedValueOnce(duplicate);
    await fireEvent.press(screen.getByText("Lagre og behold lagene"));
    const confirm = alert.mock.calls[1][2]?.[1];
    expect(confirm?.text).toBe("Lagre som ny kamp");
    await act(async () => {
      confirm?.onPress?.();
      confirm?.onPress?.();
    });
    const [payload, key] = mockApi.createMatch.mock.calls[0];
    expect(mockApi.createMatch.mock.calls.slice(1)).toEqual([
      [payload, key],
      [payload, key, match.id],
    ]);
    expect(mockStorage.size).toBe(0);
    expect(screen.getByText("Carla")).toBeTruthy();
    expect(screen.getAllByDisplayValue("")).toHaveLength(4);
  } finally {
    alert.mockRestore();
  }
});

it("disables repeat taps while a submission is pending", async () => {
  await selectMixedTeams();
  await enterSetScores();
  let complete!: () => void;
  mockApi.createMatch.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      complete = resolve;
    }),
  );
  await fireEvent.press(screen.getByText("Lagre kamp"));
  await fireEvent.press(screen.getByText("Lagrer..."));
  expect(mockApi.createMatch).toHaveBeenCalledTimes(1);
  expect(mockStorage.size).toBe(1);
  await act(async () => complete());
  expect(mockStorage.size).toBe(0);
});

it("does not reuse a confirmed submission key if SecureStore deletion fails", async () => {
  jest.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error("busy"));
  for (let i = 0; i < 2; i++) {
    await selectMixedTeams();
    await enterSetScores();
    await fireEvent.press(screen.getByText("Lagre kamp"));
    await screen.unmount();
  }
  const [first, second] = mockApi.createMatch.mock.calls;
  expect(second[1]).not.toBe(first[1]);
});

it("persists the submission key before dispatching a create request", async () => {
  await selectMixedTeams();
  await enterSetScores();
  jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error("No storage"));
  await fireEvent.press(screen.getByText("Lagre kamp"));
  expect(mockApi.createMatch).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText("Lagre kamp"));
  expect(mockApi.createMatch).toHaveBeenCalledTimes(1);
});

it("previews a dictated training match and a duplicate warning before one explicit save", async () => {
  const members = rankings.map(({ id, name }) => ({ id, name, delta: 0 }));
  mockApi.matches.mockResolvedValueOnce({
    matches: [
      {
        id: "previous",
        playedAt: "2026-01-02T12:00:00Z",
        teamA: members.slice(2, 4),
        teamB: members.slice(0, 2),
        winningTeam: "A",
        isRanked: false,
        rated: false,
        isTiebreak: false,
        sets: [{ teamAPoints: 21, teamBPoints: 17 }],
        enteredBy: { id: "u", displayName: "Admin" },
      },
    ],
    hasMore: false,
  });
  await openMatchForm();
  await fireEvent.press(screen.getByRole("button", { name: "Hurtigføring", expanded: false }));
  const description = screen.getByLabelText("Kampbeskrivelse");
  const preview = screen.getByRole("button", { name: "Forhåndsvis kamp" });
  await fireEvent.changeText(description, "Jeg og Bjørn tapte mot Carl og David 21-17");
  await fireEvent.press(preview);
  expect(screen.getByRole("alert")).toHaveTextContent(/vinner/i);
  await fireEvent.changeText(description, "Trening: Jeg og Bjørn vant mot Carl og David 21 til 17 2026-01-02");
  await fireEvent.press(preview);
  expect(screen.queryByLabelText("Kampbeskrivelse")).toBeNull();
  expect(screen.getByText(/allerede en kamp/i)).toBeTruthy();
  expect(screen.getByRole("switch", { checked: false, disabled: false })).toBeTruthy();
  expect(screen.getByLabelText("Sett 1, Lag B")).toHaveDisplayValue("17");
  expect(mockApi.createMatch).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText("Sett 1, Lag B"), "16");
  await fireEvent.press(screen.getByText("Lagre kamp"));
  expect(mockApi.createMatch).toHaveBeenCalledTimes(1);
  expect(mockApi.createMatch.mock.calls[0][0]).toMatchObject({
    teamAPlayerIds: ["a", "b"],
    teamBPlayerIds: ["c", "d"],
    playedAt: "2026-01-02T12:00:00.000Z",
    sets: [{ teamAPoints: 21, teamBPoints: 16 }],
    isRanked: false,
  });
});

it("explains why mixed divisions cannot count and submits an unranked match", async () => {
  await selectMixedTeams();
  expect(screen.getByText("Kamper på tvers av divisjoner teller ikke i rangeringen.")).toBeTruthy();
  expect(screen.getByRole("switch", { disabled: true, checked: false })).toBeTruthy();
  await enterSetScores();
  await fireEvent.press(screen.getByText("Lagre kamp"));
  expect(mockApi.createMatch).toHaveBeenCalledWith(
    expect.objectContaining({ teamAPlayerIds: ["a", "b"], teamBPlayerIds: ["c", "e"], isRanked: false }),
    expect.any(String),
  );
});

async function openHistory() {
  await render(<App />);
  await screen.findByText("Anders");
  await fireEvent.press(screen.getByText("Kamper"));
}

async function resumeApp() {
  const change = jest.mocked(AppState.addEventListener).mock.calls.find(([type]) => type === "change")?.[1];
  await act(async () => {
    change?.("background");
    change?.("inactive");
    change?.("active");
    change?.("active");
  });
}

it("refreshes on resume without losing draft teams or scores and detaches on unmount", async () => {
  const remove = jest.fn();
  jest.mocked(AppState.addEventListener).mockReturnValueOnce({ remove });
  await selectMixedTeams();
  await enterSetScores();
  await resumeApp();
  expect(mockApi.rankings).toHaveBeenCalledTimes(2);
  expect(mockApi.players).toHaveBeenCalledTimes(2);
  expect(mockApi.matches).toHaveBeenCalledTimes(2);
  expect(screen.getByText("Carla")).toBeTruthy();
  expect(screen.getByLabelText("Sett 1, Lag A")).toHaveDisplayValue("21");
  expect(mockApi.createMatch).not.toHaveBeenCalled();
  await screen.unmount();
  expect(remove).toHaveBeenCalled();
});

it("keeps the original update target when the resumed page no longer contains the edited match", async () => {
  mockUser.role = "ADMIN";
  mockApi.matches.mockResolvedValueOnce({ matches: [match], hasMore: false });
  await openHistory();
  await fireEvent.press(screen.getByText("Rediger"));
  await fireEvent.changeText(screen.getByLabelText("Sett 1, Lag B"), "16");
  await resumeApp();
  expect(mockApi.matches).toHaveBeenCalledTimes(2);
  await fireEvent.press(screen.getByText("Lagre korrigering"));
  expect(mockApi.updateMatch).toHaveBeenCalledWith(
    match.id,
    expect.objectContaining({ sets: [{ teamAPoints: 21, teamBPoints: 16 }] }),
  );
  expect(mockApi.createMatch).not.toHaveBeenCalled();
});

it("pulls fresh rankings, match history and profile data", async () => {
  await render(<App />);
  const row = await screen.findByText("Anders");
  mockApi.matches.mockResolvedValueOnce({ matches: [match], hasMore: false });
  await fireEvent(row, "refresh");
  expect(mockApi.rankings).toHaveBeenCalledTimes(2);
  await fireEvent.press(screen.getByText("Kamper"));
  await fireEvent(screen.getByText(/Registrert av Admin/), "refresh");
  expect(screen.getByText("Ingen kamper funnet.")).toBeTruthy();
  await fireEvent.press(screen.getByText("Rangering"));
  await fireEvent.press(screen.getByText("Anders"));
  await fireEvent(screen.getByText("Ingen kamper funnet."), "refresh");
  expect(mockApi.playerInsights).toHaveBeenCalledTimes(2);
  expect(mockApi.matches.mock.calls.at(-1)?.[0]).toBe("a");
});

it("lets linked admins page all matches and correct another player's match without losing scope", async () => {
  mockUser.role = "ADMIN";
  await openHistory();
  expect(mockApi.matches.mock.calls[0].slice(0, 2)).toEqual([undefined, { limit: 200, offset: 0 }]);
  expect(screen.getByRole("button", { name: "Mine kamper", selected: true })).toBeTruthy();
  const other = {
    ...match,
    id: "other",
    teamA: [{ id: "g", name: "Geir", delta: 10 }, match.teamA[1]],
    enteredBy: { id: "user-2", displayName: "Geir" },
  };
  mockApi.matches.mockResolvedValueOnce({ matches: [other], hasMore: true });
  await fireEvent.press(screen.getByText("Alle kamper"));
  expect(screen.getByText(/Registrert av Geir/)).toBeTruthy();
  mockApi.matches.mockResolvedValueOnce({ matches: [other, match], hasMore: true });
  await fireEvent.press(screen.getByText("Last flere"));
  expect(screen.getAllByText("Rediger")).toHaveLength(2);
  await fireEvent.press(screen.getByText("Last flere"));
  await fireEvent.press(screen.getAllByText("Rediger")[0]);
  await fireEvent.changeText(screen.getByLabelText("Sett 1, Lag B"), "17");
  await fireEvent.press(screen.getByText("Lagre korrigering"));
  expect(mockApi.updateMatch).toHaveBeenCalledWith("other", expect.objectContaining({ teamAPlayerIds: ["g", "b"] }));
  expect(mockApi.matches.mock.calls.slice(1).map(([id, page]) => [id, page])).toEqual(
    [0, 1, 3, 0].map((offset) => [undefined, { limit: 200, offset, scope: "all" }]),
  );
  await fireEvent.press(screen.getByText("Mine kamper"));
  expect(mockApi.matches.mock.calls.at(-1)?.[1]).toEqual({ limit: 200, offset: 0 });
});

it("never offers the all-matches scope or corrections to a player", async () => {
  mockApi.matches.mockResolvedValueOnce({ matches: [match], hasMore: true });
  await openHistory();
  expect(screen.queryByText("Alle kamper")).toBeNull();
  expect(screen.queryByText("Rediger")).toBeNull();
  await fireEvent.press(screen.getByText("Last flere"));
  expect(mockApi.matches.mock.calls[1][1]).toEqual({ limit: 200, offset: 1 });
});

it.each(["switch", "resume"])("ignores a late all-matches page after a %s", async (action) => {
  mockUser.role = "ADMIN";
  await openHistory();
  mockApi.matches.mockResolvedValueOnce({ matches: [match], hasMore: true });
  await fireEvent.press(screen.getByText("Alle kamper"));
  let finish!: () => void;
  mockApi.matches.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ matches: [{ ...match, id: "late" }], hasMore: true });
      }),
  );
  await fireEvent.press(screen.getByText("Last flere"));
  if (action === "switch") {
    await fireEvent.press(screen.getByText("Mine kamper"));
  } else {
    await resumeApp();
    expect(mockApi.matches.mock.calls.at(-1)?.[1]).toEqual({ limit: 200, offset: 0, scope: "all" });
  }
  await act(async () => finish());
  expect(screen.getByText("Ingen kamper funnet.")).toBeTruthy();
  expect(screen.queryByText("Last flere")).toBeNull();
});

it("identifies the match before deleting and allows cancellation without a write", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    mockUser.role = "ADMIN";
    mockApi.matches.mockResolvedValueOnce({ matches: [match], hasMore: false });
    await openHistory();
    await fireEvent.press(screen.getByText("Slett"));
    expect(mockApi.deleteMatch).not.toHaveBeenCalled();
    const [title, message, buttons] = alert.mock.calls[0];
    expect(title).toBe("Slett kampen?");
    expect(message).toMatch(/Anders \/ Bjørn[\s\S]*David \/ Carl[\s\S]*21-18/);
    expect(buttons?.[0]).toMatchObject({ text: "Avbryt", style: "cancel" });
    await act(async () => buttons?.[0].onPress?.());
    expect(mockApi.deleteMatch).not.toHaveBeenCalled();
    expect(mockApi.matches).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Slett")).toBeTruthy();
  } finally {
    alert.mockRestore();
  }
});

it.each([
  { action: "create", mutation: mockApi.createMatch, button: "Lagre kamp" },
  { action: "edit", mutation: mockApi.updateMatch, button: "Lagre korrigering" },
  { action: "delete", mutation: mockApi.deleteMatch, button: "Slett" },
])("retries only refresh after a successful $action", async ({ action, mutation, button }) => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    if (action === "create") {
      await selectMixedTeams();
      await enterSetScores();
    } else {
      mockUser.role = "ADMIN";
      mockApi.matches.mockResolvedValueOnce({ matches: [match], hasMore: false });
      await openHistory();
      if (action === "edit") await fireEvent.press(screen.getByText("Rediger"));
    }
    mockApi.matches.mockRejectedValueOnce(new Error("offline"));
    await fireEvent.press(screen.getByText(button));
    if (action === "delete") {
      expect(mutation).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByText(button));
      expect(alert).toHaveBeenCalledTimes(1);
      const confirm = alert.mock.calls[0][2]?.[1];
      expect(confirm).toMatchObject({ text: "Slett", style: "destructive" });
      await act(async () => {
        confirm?.onPress?.();
        confirm?.onPress?.();
      });
      expect(mutation).toHaveBeenCalledWith(match.id);
      expect(alert).toHaveBeenCalledTimes(1);
    } else {
      expect(alert).not.toHaveBeenCalled();
    }
    expect(mutation).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent(/Endringen er lagret/);
    expect(screen.queryByText("Lagre korrigering")).toBeNull();
    expect(screen.queryByText("Slett")).toBeNull();
    await fireEvent.press(screen.getByText("Oppdater på nytt"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mockApi.matches).toHaveBeenCalledTimes(3);
    expect(mutation).toHaveBeenCalledTimes(1);
    if (action === "create") {
      await fireEvent.press(screen.getByText("Legg til"));
      expect(screen.getAllByText("Velg spiller")).toHaveLength(4);
      expect(screen.getAllByDisplayValue("")).toHaveLength(4);
    }
  } finally {
    alert.mockRestore();
  }
});

it("keeps manual teams for a rematch and saves rotated partners only after new scores", async () => {
  await selectMixedTeams();
  await enterSetScores();
  expect(screen.queryByText("Bytt partnere")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Lagre og behold lagene" }));
  expect(screen.getAllByDisplayValue("")).toHaveLength(4);
  expect(screen.queryByText("Velg spiller")).toBeNull();
  for (const player of ["Anders", "Bjørn", "Carl", "Carla"]) expect(screen.getByText(player)).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Bytt partnere" }));
  expect(mockApi.createMatch).toHaveBeenCalledTimes(1);
  expect(mockApi.createMatch.mock.calls[0][0]).toMatchObject({
    teamAPlayerIds: ["a", "b"],
    teamBPlayerIds: ["c", "e"],
  });
  await enterSetScores();
  await fireEvent.press(screen.getByText("Lagre kamp"));
  expect(mockApi.createMatch).toHaveBeenCalledTimes(2);
  expect(mockApi.createMatch.mock.calls[1][0]).toMatchObject({
    teamAPlayerIds: ["a", "c"],
    teamBPlayerIds: ["e", "b"],
    isRanked: false,
  });
});

it("restores the ranking switch when the teams return to a single division", async () => {
  await selectMixedTeams();
  await fireEvent.press(screen.getByText("Carla"));
  await fireEvent.press(screen.getByText("David"));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("switch", { disabled: false, checked: true })).toBeTruthy();
  await enterSetScores();
  await fireEvent.press(screen.getByText("Lagre kamp"));
  expect(mockApi.createMatch).toHaveBeenCalledWith(expect.objectContaining({ isRanked: true }), expect.any(String));
});

it("requires an explicit score even for zero after clearing and blurring a field", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    await selectMixedTeams();
    await enterSetScores();
    const score = screen.getByLabelText("Sett 2, Lag B");
    await fireEvent.changeText(score, "");
    await fireEvent(score, "blur");
    await fireEvent.press(screen.getByText("Lagre kamp"));
    expect(mockApi.createMatch).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith("Skriv inn poeng for begge lag i hvert sett, også 0.");
    await fireEvent.changeText(score, "0");
    await fireEvent.press(screen.getByText("Lagre kamp"));
    expect(mockApi.createMatch.mock.calls[0][0].sets[1]).toEqual({ teamAPoints: 21, teamBPoints: 0 });
  } finally {
    alert.mockRestore();
  }
});

it("prevents a third set after two straight wins", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    await selectMixedTeams();
    await enterSetScores();
    await fireEvent.press(screen.getByText("Legg til sett"));
    await fireEvent.changeText(screen.getByLabelText("Sett 3, Lag A"), "15");
    await fireEvent.changeText(screen.getByLabelText("Sett 3, Lag B"), "13");
    await fireEvent.press(screen.getByText("Lagre kamp"));
    expect(mockApi.createMatch).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith(expect.stringMatching(/tredje sett/i));
  } finally {
    alert.mockRestore();
  }
});

it("starts every set blank and allows adding a third set but not a fourth", async () => {
  await openMatchForm();
  expect(screen.getAllByDisplayValue("")).toHaveLength(4);
  await fireEvent.press(screen.getByText("Legg til sett"));
  expect(screen.getByText("Sett 3")).toBeTruthy();
  expect(screen.getAllByDisplayValue("")).toHaveLength(6);
  expect(screen.queryByText("Legg til sett")).toBeNull();
  await fireEvent.press(screen.getByText("Fjern sett"));
  expect(screen.getByText("Legg til sett")).toBeTruthy();
});

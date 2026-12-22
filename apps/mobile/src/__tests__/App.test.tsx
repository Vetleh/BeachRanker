import { fireEvent, render, screen } from "@testing-library/react-native";
import { Alert } from "react-native";
import type { Ranking } from "@beach-ranker/api-client";
import App from "../App";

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
  { ...player, id: "c", name: "Carl", rank: 3, rating: 1500, wins: 0, losses: 0, matchesPlayed: 0, recentDelta: 0 },
  { ...player, id: "d", name: "David", rank: 4, rating: 1480, wins: 0, losses: 3, recentDelta: 0 },
  { ...player, id: "e", name: "Carla", gender: "WOMEN" },
];
const mockApi = {
  rankings: async () => ({ rankings }),
  players: async () => ({ players: rankings }),
  matches: async () => ({ matches: [], hasMore: false }),
  createMatch: jest.fn(),
};

jest.mock("../features/auth/AuthProvider", () => {
  const AuthContext = jest.requireActual("react").createContext(null);
  return {
    AuthContext,
    useAuth: () => ({ user: { role: "PLAYER" }, api: mockApi }),
    useAuthContext: () => jest.requireActual("react").useContext(AuthContext),
  };
});
jest.mock(
  "@beach-ranker/domain",
  () => ({ ...jest.requireActual("../../../../packages/domain/src/matchRules"), INITIAL_RATING_OPTIONS: [1500] }),
  { virtual: true },
);
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

it("searches the selected division without changing tied ranks and clears a miss", async () => {
  await render(<App />);
  await screen.findByText("Anders");
  expect(screen.getAllByText("#1")).toHaveLength(2);
  const search = screen.getByLabelText("Søk etter spiller");
  await fireEvent.changeText(search, "  cArL ");
  expect(screen.getByText("#3")).toBeTruthy();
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

async function openMatchForm() {
  mockApi.createMatch.mockClear();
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

it("explains why mixed divisions cannot count and submits an unranked match", async () => {
  await selectMixedTeams();
  expect(screen.getByText("Kamper på tvers av divisjoner teller ikke i rangeringen.")).toBeTruthy();
  expect(screen.getByRole("switch", { disabled: true, checked: false })).toBeTruthy();
  await enterSetScores();
  await fireEvent.press(screen.getByText("Lagre kamp"));
  expect(mockApi.createMatch).toHaveBeenCalledWith(
    expect.objectContaining({ teamAPlayerIds: ["a", "b"], teamBPlayerIds: ["c", "e"], isRanked: false }),
  );
});

it("restores the ranking switch when the teams return to a single division", async () => {
  await selectMixedTeams();
  await fireEvent.press(screen.getByText("Carla"));
  await fireEvent.press(screen.getByText("David"));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("switch", { disabled: false, checked: true })).toBeTruthy();
  await enterSetScores();
  await fireEvent.press(screen.getByText("Lagre kamp"));
  expect(mockApi.createMatch).toHaveBeenCalledWith(expect.objectContaining({ isRanked: true }));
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

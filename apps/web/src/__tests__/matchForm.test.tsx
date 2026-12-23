import { DuplicateMatchError } from "@beach-ranker/api-client";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { api } from "../api";

vi.mock("../api", () => ({
  api: {
    me: vi.fn(),
    login: vi.fn(),
    playerInsights: vi.fn(),
    players: vi.fn(),
    rankings: vi.fn(),
    matches: vi.fn(),
    createPlayer: vi.fn(),
    createUser: vi.fn(),
    createMatch: vi.fn(),
    updateMatch: vi.fn(),
    deleteMatch: vi.fn(),
    logout: vi.fn(),
  },
}));

const players = [
  { id: "alice", name: "Alice Anders", active: true, initialRating: 1500, gender: "WOMEN" as const },
  { id: "bob", name: "Bob Berg", active: true, initialRating: 1500, gender: "MEN" as const },
  { id: "cara", name: "Cara Coast", active: true, initialRating: 1500, gender: "WOMEN" as const },
  { id: "dan", name: "Dan Dune", active: true, initialRating: 1500, gender: "MEN" as const },
];

function choosePlayer(label: string, playerName: string) {
  const select = screen.getByRole("combobox", { name: label });
  fireEvent.focus(select);
  const listbox = screen.getByRole("listbox", { name: `${label} options` });
  fireEvent.mouseDown(within(listbox).getByRole("option", { name: playerName }));
}

describe("match player selection", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    const storage = new Map<string, string>();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem: vi.fn((key: string) => storage.get(key) ?? null),
        setItem: vi.fn((key: string, value: string) => storage.set(key, value)),
        removeItem: vi.fn((key: string) => storage.delete(key)),
        clear: vi.fn(() => storage.clear()),
      },
    });
    window.localStorage.setItem("beachranker-language", "en");
    vi.mocked(api.me).mockResolvedValue({
      user: {
        id: "user-1",
        email: "admin@example.com",
        displayName: "Admin",
        role: "ADMIN",
        active: true,
      },
    });
    vi.mocked(api.players).mockResolvedValue({ players });
    vi.mocked(api.rankings).mockResolvedValue({ rankings: [] });
    vi.mocked(api.matches).mockResolvedValue({ matches: [], hasMore: false });
  });

  it("fetches the league after sign-in without a page reload", async () => {
    vi.mocked(api.me).mockRejectedValue(new Error("Authentication required"));
    vi.mocked(api.login).mockResolvedValue({
      user: { id: "u", displayName: "Sam", role: "PLAYER", email: "sam@example.org", active: true },
    });
    vi.mocked(api.rankings).mockResolvedValue({
      rankings: [{ ...players[1], rank: 1, rating: 1516, matchesPlayed: 1, wins: 1, losses: 0, recentDelta: 16 }],
    });
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "sam@example.org" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "example" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await within(await screen.findByRole("table")).findByText("Bob Berg")).toBeInTheDocument();
    expect(screen.getByText("1 ranked player")).toBeInTheDocument();
  });

  it("compares win rates without giving unplayed players a percentage or renumbering results", async () => {
    vi.mocked(api.rankings).mockResolvedValue({
      rankings: [
        {
          ...players[1],
          rank: 1,
          rating: 1520,
          matchesPlayed: 3,
          wins: 2,
          losses: 1,
          recentDelta: -6,
          recentResults: ["W", "W", "L"],
        },
        {
          ...players[3],
          rank: 0,
          rating: 1500,
          matchesPlayed: 0,
          wins: 0,
          losses: 0,
          recentDelta: 0,
          recentResults: [],
        },
        {
          ...players[3],
          id: "eve",
          name: "Evan",
          rank: 2,
          rating: 1480,
          matchesPlayed: 1,
          wins: 1,
          losses: 0,
          recentDelta: 8,
          recentResults: ["W"],
        },
      ],
    });
    render(<App />);
    const table = within(await screen.findByRole("table"));
    expect(screen.getByText("2 ranked players")).toBeInTheDocument();
    expect(table.getAllByText("Provisional")).toHaveLength(2);
    expect(table.getAllByRole("row")[3]).toHaveTextContent("No rated matches");
    expect(table.queryByText("#0")).not.toBeInTheDocument();
    expect(table.getByText("67%")).toBeInTheDocument();
    expect(table.getByLabelText("Recent results, oldest first: Win, Win, Loss")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "winRate" } });
    const rows = table.getAllByRole("row");
    expect(rows[1]).toHaveTextContent("Evan");
    expect(rows[3]).toHaveTextContent("Dan Dune");
    expect(rows[3]).not.toHaveTextContent("%");
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "evan" } });
    expect(table.getByText("#2")).toBeInTheDocument();
    expect(table.queryByText("Bob Berg")).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: "missing" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(table.getAllByRole("row")[1]).toHaveTextContent("Bob Berg");
  });

  it("keeps inactive players searchable and opens their history without a live place", async () => {
    const row = { ...players[1], rating: 1516, rank: 1, matchesPlayed: 5, wins: 4, losses: 1, recentDelta: 8 };
    vi.mocked(api.rankings).mockResolvedValue({
      rankings: [row, { ...row, ...players[3], active: false, rank: 0, rating: 1900, wins: 5, losses: 0 }],
    });
    vi.mocked(api.playerInsights).mockResolvedValue({
      insights: {
        summary: { currentRating: 1900, peakRating: 1900, ratedMatches: 5 },
        ratingHistory: [],
        headToHead: [],
      },
    });
    vi.mocked(api.matches).mockResolvedValue({ matches: [morningMatch()], hasMore: false });
    render(<App />);
    const table = within(await screen.findByRole("table"));
    expect(screen.getByText("1 ranked player")).toBeInTheDocument();
    expect(table.queryByText("Provisional")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "wins" } });
    expect(table.getAllByRole("row")[1]).toHaveTextContent("Bob Berg");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Dan" } });
    expect(table.getByText("Inactive")).toBeInTheDocument();
    fireEvent.click(table.getByRole("button", { name: "Dan Dune" }));
    expect(await screen.findByText(/Inactive · 1900 Elo/)).toBeInTheDocument();
    expect(await screen.findByRole("article")).toHaveTextContent("Dan Dune");
    expect(screen.queryByText(/#0/)).not.toBeInTheDocument();
  });

  it("restarts history at zero, cancels stale pages and never loads an invalid date range", async () => {
    window.history.pushState(null, "", "/matches");
    const match = {
      id: "older",
      playedAt: "2026-05-01T12:00:00Z",
      winningTeam: "A" as const,
      rated: true,
      isRanked: true,
      isTiebreak: false,
      teamA: [{ id: "bob", name: "Bob Berg", delta: 16 }],
      teamB: [{ id: "dan", name: "Dan Dune", delta: -16 }],
      sets: [],
      enteredBy: { id: "1", displayName: "Admin" },
    };
    const apiMatches = vi.mocked(api.matches);
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    apiMatches.mockImplementation(async (_, page) => {
      if (page?.offset) {
        await delayed;
        return { matches: [{ ...match, id: "late", rated: false }], hasMore: false };
      }
      return page?.search === "Bob" ? { matches: [match], hasMore: true } : { matches: [], hasMore: false };
    });
    render(<App />);
    fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "Bob" } });
    expect(await screen.findByText("Bob Berg")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(apiMatches).toHaveBeenLastCalledWith(
      undefined,
      expect.objectContaining({ offset: 1, search: "Bob" }),
      expect.anything(),
    );
    const signal = apiMatches.mock.calls.at(-1)?.[2]?.signal;
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-05-01" } });
    expect(signal?.aborted).toBe(true);
    const count = apiMatches.mock.calls.length;
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-04-30" } });
    expect(screen.getByRole("alert")).toHaveTextContent(/end date/);
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
    expect(apiMatches).toHaveBeenCalledTimes(count);
    fireEvent.change(screen.getByLabelText("Rating status"), { target: { value: "rated" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-05-01" } });
    await screen.findByText("Bob Berg");
    expect(apiMatches).toHaveBeenLastCalledWith(
      undefined,
      expect.objectContaining({
        offset: 0,
        search: "Bob",
        fromDate: "2026-05-01",
        toDate: "2026-05-01",
        rating: "rated",
      }),
      expect.anything(),
    );
    await act(async () => release());
    expect(screen.queryByText("Unrated", { selector: "span" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "absent" } });
    expect(await screen.findByText("No matches match your filters.")).toBeInTheDocument();
  });

  it("retries the current filter without letting a late first page overwrite it", async () => {
    window.history.pushState(null, "", "/matches");
    render(<App />);
    const input = await screen.findByRole("searchbox");
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(api.matches)
      .mockImplementationOnce(async () => {
        await delayed;
        return { matches: [], hasMore: true };
      })
      .mockRejectedValueOnce(new Error("offline"));
    fireEvent.change(input, { target: { value: "a" } });
    const signal = vi.mocked(api.matches).mock.calls.at(-1)?.[2]?.signal;
    fireEvent.change(input, { target: { value: "ab" } });
    expect(signal?.aborted).toBe(true);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load matches");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(api.matches).toHaveBeenLastCalledWith(undefined, { search: "ab", limit: 200, offset: 0 }, expect.anything());
    await act(async () => release());
    expect(await screen.findByText("No matches match your filters.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("opens my stats, shows a first rating change and pages through my profile results", async () => {
    const row = { ...players[1], rank: 1, rating: 1516, matchesPlayed: 1, wins: 1, losses: 0, recentDelta: 16 };
    vi.mocked(api.rankings).mockResolvedValue({ viewerPlayerId: row.id, rankings: [row] });
    const playedAt = "2026-05-01T12:00:00Z";
    const match = {
      id: "first",
      playedAt,
      winningTeam: "A" as const,
      rated: true,
      isRanked: true,
      isTiebreak: false,
      teamA: [{ id: row.id, name: row.name, delta: 16 }],
      teamB: [{ id: "dan", name: "Dan Dune", delta: -16 }],
      sets: [{ teamAPoints: 21, teamBPoints: 18 }],
      enteredBy: { id: "1", displayName: "Admin" },
    };
    vi.mocked(api.matches).mockImplementation(async (playerId, page) => {
      if (!playerId) return { matches: [], hasMore: false };
      return page?.offset === 1
        ? { matches: [{ ...match, id: "other", rated: false, isRanked: false }], hasMore: false }
        : { matches: [match], hasMore: true };
    });
    vi.mocked(api.playerInsights).mockResolvedValue({
      insights: {
        summary: { currentRating: 1516, peakRating: 1516, ratedMatches: 1 },
        ratingHistory: [{ matchId: match.id, playedAt, rating: 1516, delta: 16 }],
        headToHead: [],
      },
    });
    render(<App />);
    expect(await screen.findByText("You")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Profile" }));
    fireEvent.click(screen.getByRole("button", { name: "My player stats" }));
    expect(await screen.findByText(/#1 · Provisional · 1516 Elo/)).toBeInTheDocument();
    expect(await screen.findByRole("img", { name: /1500.*1516/ })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Unrated", { selector: "span" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Rating status"), { target: { value: "rated" } });
    await waitFor(() =>
      expect(api.matches).toHaveBeenLastCalledWith(
        row.id,
        expect.objectContaining({ offset: 0, rating: "rated" }),
        expect.anything(),
      ),
    );
    expect(screen.queryByText("Unrated", { selector: "span" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Unrated", { selector: "span" })).toBeInTheDocument();
    expect(api.matches).toHaveBeenLastCalledWith(row.id, { limit: 200, offset: 1 }, expect.anything());
  });

  function morningMatch() {
    const members = players.map(({ id, name }) => ({ id, name, delta: 0 }));
    return {
      id: "morning",
      playedAt: "2026-07-01T08:00:00.000Z",
      winningTeam: "A" as const,
      teamA: members.slice(0, 2),
      teamB: members.slice(2),
      sets: [{ teamAPoints: 21, teamBPoints: 18 }],
      isRanked: false,
      rated: false,
      isTiebreak: false,
      enteredBy: { id: "user-1", displayName: "Admin" },
    };
  }

  it("defaults to personal history and carries a linked admin's all scope through filters and paging", async () => {
    window.history.replaceState(null, "", "/matches");
    vi.mocked(api.rankings).mockResolvedValue({ rankings: [], viewerPlayerId: "bob" });
    const matches = vi
      .mocked(api.matches)
      .mockImplementation(async (_, page) =>
        page?.scope === "all" ? { matches: [morningMatch()], hasMore: true } : { matches: [], hasMore: false },
      );
    render(<App />);
    const all = await screen.findByRole("button", { name: "All matches", pressed: false });
    expect(matches).toHaveBeenLastCalledWith(undefined, { offset: 0, limit: 200 }, expect.anything());
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Dan" } });
    fireEvent.click(all);
    expect(await screen.findByRole("article")).toHaveTextContent("Dan Dune");
    expect(matches).toHaveBeenLastCalledWith(
      undefined,
      { offset: 0, limit: 200, scope: "all", search: "Dan" },
      expect.anything(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(matches).toHaveBeenLastCalledWith(
      undefined,
      { offset: 1, limit: 200, scope: "all", search: "Dan" },
      expect.anything(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(matches).toHaveBeenLastCalledWith(undefined, { offset: 0, limit: 200, scope: "all" }, expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "My Matches" }));
    expect(await screen.findByText("No matches found.")).toBeInTheDocument();
    expect(matches.mock.calls.at(-1)?.[1]?.scope).toBeUndefined();
  });

  it("does not offer all matches to a linked player", async () => {
    window.history.replaceState(null, "", "/matches");
    vi.mocked(api.me).mockResolvedValue({
      user: { id: "user-2", email: "other@example.org", displayName: "Other", role: "PLAYER", active: true },
    });
    vi.mocked(api.rankings).mockResolvedValue({ rankings: [], viewerPlayerId: "bob" });
    render(<App />);
    await screen.findByRole("heading", { name: "My Matches" });
    expect(screen.queryByRole("button", { name: "All matches" })).not.toBeInTheDocument();
  });

  it("refreshes stale standings and history on focus, visibility and return, preserving filters and edits", async () => {
    const clock = vi.spyOn(Date, "now");
    const advance = () => clock.mockReturnValue(Date.now() + 60_000);
    const row = { ...players[1], rank: 1, rating: 1516, matchesPlayed: 1, wins: 1, losses: 0, recentDelta: 16 };
    vi.mocked(api.rankings).mockResolvedValue({ rankings: [row] });
    vi.mocked(api.matches).mockImplementation(async () => ({ matches: [morningMatch()], hasMore: false }));
    try {
      render(<App />);
      fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "Bob" } });
      fireEvent.focus(window);
      expect(api.rankings).toHaveBeenCalledTimes(1);
      advance();
      vi.mocked(api.rankings).mockResolvedValue({ rankings: [{ ...row, rating: 1530 }] });
      await act(async () => {
        fireEvent.focus(window);
        fireEvent(document, new Event("visibilitychange"));
      });
      expect(screen.getByText("1530")).toBeInTheDocument();
      expect(screen.getByRole("searchbox")).toHaveValue("Bob");
      expect(api.rankings).toHaveBeenCalledTimes(2);
      expect(api.matches).toHaveBeenCalledTimes(2);
      fireEvent.click(screen.getByRole("button", { name: "Matches" }));
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Dan" } });
      await screen.findByRole("article");
      advance();
      await act(async () => fireEvent(document, new Event("visibilitychange")));
      expect(api.rankings).toHaveBeenCalledTimes(3);
      expect(api.matches).toHaveBeenLastCalledWith(
        undefined,
        { search: "Dan", offset: 0, limit: 200 },
        expect.anything(),
      );
      fireEvent.click(screen.getByRole("button", { name: "Edit" }));
      fireEvent.change(screen.getByLabelText("Set 1 Team B points"), { target: { value: "12" } });
      advance();
      await act(async () => fireEvent.focus(window));
      expect(screen.getByLabelText("Set 1 Team B points")).toHaveValue(12);
      const count = vi.mocked(api.rankings).mock.calls.length;
      advance();
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Matches" })));
      expect(api.rankings).toHaveBeenCalledTimes(count + 1);
      expect(screen.getByRole("searchbox")).toHaveValue("Dan");
    } finally {
      clock.mockRestore();
    }
  });

  it("lets a new filter supersede a manual refresh without losing the admin scope", async () => {
    window.history.replaceState(null, "", "/matches");
    vi.mocked(api.rankings).mockResolvedValue({ rankings: [], viewerPlayerId: "bob" });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "All matches" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Dan" } });
    await screen.findByText("No matches match your filters.");
    let release!: () => void;
    vi.mocked(api.matches).mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return { matches: [morningMatch()], hasMore: false };
    });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(api.matches).toHaveBeenLastCalledWith(
      undefined,
      { scope: "all", search: "Dan", offset: 0, limit: 200 },
      expect.anything(),
    );
    const signal = vi.mocked(api.matches).mock.calls.at(-1)?.[2]?.signal;
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Nobody" } });
    expect(signal?.aborted).toBe(true);
    await act(async () => release());
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveValue("Nobody");
    expect(screen.getByRole("button", { name: "All matches", pressed: true })).toBeInTheDocument();
    expect(api.me).toHaveBeenCalledTimes(1);
  });

  it("keeps standings on a failed manual refresh and retries without claiming a change was saved", async () => {
    render(<App />);
    const refresh = await screen.findByRole("button", { name: "Refresh" });
    vi.mocked(api.rankings).mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(refresh);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not refresh");
    expect(screen.getByRole("table")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(api.rankings).toHaveBeenCalledTimes(3);
  });

  it("opens the latest result shown by search rather than a stale correction", async () => {
    const match = morningMatch();
    vi.mocked(api.matches)
      .mockResolvedValueOnce({ matches: [match], hasMore: false })
      .mockResolvedValue({
        matches: [{ ...match, sets: [{ teamAPoints: 21, teamBPoints: 17 }] }],
        hasMore: false,
      });
    window.history.pushState(null, "", "/matches");
    render(<App />);
    fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "Bob" } });
    await screen.findByText("Matching results: 1");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect((await screen.findByLabelText<HTMLInputElement>("Set 1 Team B points")).value).toBe("17");
  });

  it("keeps a corrected match in replay order and distinguishes a saved change from a failed refresh", async () => {
    const match = morningMatch();
    vi.mocked(api.matches).mockResolvedValue({ matches: [match], hasMore: false });
    window.history.pushState(null, "", "/matches/morning/edit");
    render(<App />);
    const score = await screen.findByLabelText("Set 1 Team B points");
    expect(screen.queryByRole("button", { name: "Quick log" })).not.toBeInTheDocument();
    fireEvent.change(score, { target: { value: "17" } });
    vi.mocked(api.rankings).mockRejectedValueOnce(new Error("Network unavailable"));
    fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
    expect(api.updateMatch).toHaveBeenCalledWith(
      match.id,
      expect.objectContaining({ playedAt: match.playedAt, sets: [{ teamAPoints: 21, teamBPoints: 17 }] }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(/change saved/i);
    expect(screen.queryByRole("button", { name: "Save correction" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(api.updateMatch).toHaveBeenCalledTimes(1);
    expect(api.rankings).toHaveBeenCalledTimes(3);
    expect(screen.getByText("1 saved match")).toBeInTheDocument();
  });

  it("keeps admin feedback in the submitted form and retains input for retry", async () => {
    vi.mocked(api.createPlayer).mockRejectedValueOnce(new Error("Player already exists"));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Admin" }));
    const field = screen.getByLabelText("Player name");
    const form = within(field.closest("form")!);
    fireEvent.change(field, { target: { value: "Alex" } });
    fireEvent.click(form.getByRole("button", { name: "Add player" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Player already exists");
    expect(field).toHaveValue("Alex");
    fireEvent.click(form.getByRole("button", { name: "Add player" }));
    expect(await form.findByRole("status")).toHaveTextContent("Player added.");
    expect(field).toHaveValue("");
    expect(form.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("previews a local draft in the editable form and saves only the reviewed result", async () => {
    vi.mocked(api.rankings).mockResolvedValue({ rankings: [], viewerPlayerId: "alice" });
    const members = players.map(({ id, name }) => ({ id, name, delta: 0 }));
    vi.mocked(api.matches).mockResolvedValue({
      matches: [
        {
          id: "previous",
          playedAt: "2026-01-02T12:00:00Z",
          teamA: members.slice(2),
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
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /add match/i }));
    const toggle = screen.getByRole("button", { name: "Quick log", expanded: false });
    choosePlayer("Team A player 1", "Dan Dune");
    fireEvent.click(toggle);
    const description = screen.getByLabelText("Match description");
    const preview = screen.getByRole("button", { name: "Preview match" });
    fireEvent.change(description, { target: { value: "Me and Bob beat Cara and Dan 2-0" } });
    fireEvent.click(preview);
    expect(screen.getByRole("alert")).toHaveTextContent(/points/i);
    expect(screen.getByLabelText("Team A player 1")).toHaveValue("Dan Dune");
    fireEvent.change(description, { target: { value: "Me and Bob beat Cara and Dan 21 to 18 2026-01-02" } });
    fireEvent.click(preview);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByLabelText("Team A player 1")).toHaveValue("Alice Anders");
    expect(screen.getByLabelText("Played on")).toHaveValue("2026-01-02");
    expect(screen.getByText(/already exists on this date/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Unranked", pressed: true })).toBeInTheDocument();
    expect(api.createMatch).not.toHaveBeenCalled();
    expect(api.matches).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText("Set 1 Team B points"), { target: { value: "16" } });
    fireEvent.click(screen.getByRole("button", { name: "Save match" }));
    await waitFor(() => expect(api.createMatch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.createMatch).mock.calls[0][0]).toMatchObject({
      teamAPlayerIds: ["alice", "bob"],
      teamBPlayerIds: ["cara", "dan"],
      playedAt: "2026-01-02T12:00:00.000Z",
      sets: [{ teamAPoints: 21, teamBPoints: 16 }],
      isRanked: false,
    });
  });

  it("searches player select options and blocks already selected players across teams", async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: /add match/i }));

    const teamAPlayer1 = screen.getByRole("combobox", { name: "Team A player 1" });
    fireEvent.focus(teamAPlayer1);
    fireEvent.change(teamAPlayer1, { target: { value: "ali" } });
    expect(screen.getByRole("option", { name: "Alice Anders" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Bob Berg" })).not.toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole("option", { name: "Alice Anders" }));
    expect(teamAPlayer1).toHaveValue("Alice Anders");

    const teamBPlayer1 = screen.getByRole("combobox", { name: "Team B player 1" });
    fireEvent.focus(teamBPlayer1);
    const teamBListbox = screen.getByRole("listbox", { name: "Team B player 1 options" });
    expect(within(teamBListbox).getByRole("option", { name: "Alice Anders Already selected" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    fireEvent.mouseDown(within(teamBListbox).getByRole("option", { name: "Alice Anders Already selected" }));
    expect(teamBPlayer1).toHaveValue("");
  });

  it("selects player options with the keyboard", async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: /add match/i }));

    const teamAPlayer1 = screen.getByRole("combobox", { name: "Team A player 1" });
    fireEvent.focus(teamAPlayer1);
    fireEvent.change(teamAPlayer1, { target: { value: "bob" } });
    fireEvent.keyDown(teamAPlayer1, { key: "ArrowDown" });
    fireEvent.keyDown(teamAPlayer1, { key: "Enter" });

    expect(teamAPlayer1).toHaveValue("Bob Berg");
  });

  it("activates focused player options with the keyboard", async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: /add match/i }));

    const teamAPlayer1 = screen.getByRole("combobox", { name: "Team A player 1" });
    fireEvent.focus(teamAPlayer1);

    const option = screen.getByRole("option", { name: "Cara Coast" });
    option.focus();
    fireEvent.keyDown(option, { key: "Enter" });

    expect(teamAPlayer1).toHaveValue("Cara Coast");
  });

  async function openNewMatch() {
    window.history.replaceState(null, "", "/matches/new");
    const view = render(<App />);
    await screen.findByRole("combobox", { name: "Team A player 1" });
    choosePlayer("Team A player 1", "Alice Anders");
    choosePlayer("Team A player 2", "Bob Berg");
    choosePlayer("Team B player 1", "Cara Coast");
    choosePlayer("Team B player 2", "Dan Dune");
    for (const set of [1, 2]) {
      fireEvent.change(screen.getByLabelText(`Set ${set} Team A points`), { target: { value: "21" } });
      fireEvent.change(screen.getByLabelText(`Set ${set} Team B points`), { target: { value: "18" } });
    }
    return view;
  }

  it("announces the current winner alongside the scores and clears it for an unfinished set", async () => {
    await openNewMatch();
    const scores = within(screen.getByRole("group", { name: "Scores" }));
    expect(scores.getByRole("status")).toHaveTextContent("Current winner: Team A");
    fireEvent.change(scores.getByLabelText("Set 2 Team A points"), { target: { value: "" } });
    expect(scores.getByRole("status")).toBeEmptyDOMElement();
  });

  it("restores a partial draft across tabs and reloads only for its author until discarded", async () => {
    window.history.replaceState(null, "", "/matches/new");
    const first = render(<App />);
    fireEvent.change(await screen.findByLabelText("Played on"), { target: { value: "2026-04-15" } });
    choosePlayer("Team A player 2", "Bob Berg");
    choosePlayer("Team B player 1", "Dan Dune");
    fireEvent.click(screen.getByRole("button", { name: "Unranked" }));
    fireEvent.click(screen.getByRole("button", { name: "Add set" }));
    fireEvent.change(screen.getByLabelText("Set 3 Team B points"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Matches" }));
    fireEvent.click(screen.getByRole("button", { name: "Add Match" }));
    expect(screen.getByLabelText("Team A player 2")).toHaveValue("Bob Berg");
    first.unmount();

    vi.mocked(api.me).mockResolvedValueOnce({
      user: { id: "user-2", email: "other@example.org", displayName: "Other", role: "PLAYER", active: true },
    });
    const other = render(<App />);
    expect(await screen.findByLabelText("Team A player 2")).toHaveValue("");
    other.unmount();

    const restored = render(<App />);
    expect(await screen.findByLabelText("Played on")).toHaveValue("2026-04-15");
    expect(screen.getByLabelText("Team B player 1")).toHaveValue("Dan Dune");
    expect(screen.getByLabelText("Set 3 Team B points")).toHaveValue(0);
    expect(screen.getByLabelText("Set 3 Team A points")).toHaveValue(null);
    expect(screen.getByRole("button", { name: "Unranked", pressed: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
    expect(screen.getByRole("button", { name: "Ranked", pressed: true })).toBeInTheDocument();
    expect(screen.getAllByRole("spinbutton")).toHaveLength(4);
    restored.unmount();
    render(<App />);
    expect(await screen.findByLabelText("Team A player 2")).toHaveValue("");
    expect(api.createMatch).not.toHaveBeenCalled();
  });

  it("clears the draft on successful save and logout", async () => {
    const view = await openNewMatch();
    fireEvent.click(screen.getByRole("button", { name: "Save match" }));
    await waitFor(() => expect(window.location.pathname).toBe("/matches"));
    fireEvent.click(screen.getByRole("button", { name: "Add Match" }));
    expect(screen.getByLabelText("Team A player 1")).toHaveValue("");
    choosePlayer("Team A player 1", "Dan Dune");
    fireEvent.click(screen.getByRole("button", { name: "Profile" }));
    fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    await screen.findByRole("button", { name: "Sign in" });
    view.unmount();
    window.history.replaceState(null, "", "/matches/new");
    render(<App />);
    expect(await screen.findByLabelText("Team A player 1")).toHaveValue("");
  });

  it("reuses only the same user's pending submission key across reloads, not after success", async () => {
    const create = vi.mocked(api.createMatch);
    create.mockRejectedValueOnce(new Error("Connection lost"));
    const first = await openNewMatch();
    const save = screen.getByRole("button", { name: "Save match" });
    fireEvent.click(save);
    fireEvent.submit(save.closest("form")!);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("alert")).toHaveTextContent("Connection lost");
    const key = create.mock.calls[0][1];
    expect(key).toMatch(/^[a-zA-Z0-9-]{1,128}$/);
    expect(window.localStorage.setItem).toHaveBeenCalledWith(expect.any(String), key);
    first.unmount();

    vi.mocked(api.me).mockResolvedValueOnce({
      user: { id: "user-2", email: "other@example.org", displayName: "Other", role: "PLAYER", active: true },
    });
    const other = await openNewMatch();
    fireEvent.click(screen.getByRole("button", { name: "Save and keep teams" }));
    await screen.findByText(/Ready for another match/);
    expect(create.mock.calls[1][1]).not.toBe(key);
    other.unmount();

    const retry = await openNewMatch();
    fireEvent.change(screen.getByLabelText("Set 1 Team B points"), { target: { value: "17" } });
    create.mockRejectedValueOnce(new Error("Timed out"));
    fireEvent.click(screen.getByRole("button", { name: "Save match" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Timed out");
    expect(create.mock.calls[2][1]).not.toBe(key);
    fireEvent.change(screen.getByLabelText("Set 1 Team B points"), { target: { value: "18" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and keep teams" }));
    await screen.findByText(/Ready for another match/);
    expect(create.mock.calls[3]).toEqual(create.mock.calls[0]);
    retry.unmount();

    await openNewMatch();
    fireEvent.click(screen.getByRole("button", { name: "Save match" }));
    await waitFor(() => expect(window.location.pathname).toBe("/matches"));
    expect(create.mock.calls[4][1]).not.toBe(key);
  });

  it("keeps a cancelled duplicate and only confirms a rematch with the original submission key", async () => {
    const match = { ...morningMatch(), enteredBy: { id: "other", displayName: "Alex" } };
    const conflict = new DuplicateMatchError(match);
    const create = vi.mocked(api.createMatch).mockRejectedValueOnce(conflict).mockRejectedValueOnce(conflict);
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
      await openNewMatch();
      fireEvent.click(screen.getByRole("button", { name: "Save match" }));
      await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
      const prompt = confirm.mock.calls[0][0];
      for (const { name } of players) expect(prompt).toContain(name);
      expect(prompt).toContain("21–18");
      expect(prompt).toContain("Entered by Alex");
      expect(create).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText("Set 2 Team B points")).toHaveValue(18);
      fireEvent.click(screen.getByRole("button", { name: "Save and keep teams" }));
      await screen.findByText(/Ready for another match/);
      expect(create).toHaveBeenCalledTimes(3);
      expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
      expect(create.mock.calls[2]).toEqual([...create.mock.calls[0], match.id]);
      expect(screen.getByLabelText("Set 2 Team B points")).toHaveValue(null);
    } finally {
      confirm.mockRestore();
    }
  });

  it("does not create a match without persisting its submission key", async () => {
    await openNewMatch();
    vi.mocked(window.localStorage.setItem).mockImplementationOnce(() => {
      throw new Error("quota");
    });
    fireEvent.click(screen.getByRole("button", { name: "Save match" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/storage/i);
    expect(api.createMatch).not.toHaveBeenCalled();
  });

  it("marks a match as tiebreak only when a third set is added", async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: /add match/i }));
    expect(screen.queryByRole("checkbox", { name: /tiebreak match/i })).not.toBeInTheDocument();

    choosePlayer("Team A player 1", "Alice Anders");
    choosePlayer("Team A player 2", "Bob Berg");
    choosePlayer("Team B player 1", "Cara Coast");
    choosePlayer("Team B player 2", "Dan Dune");

    expect(screen.getByRole("spinbutton", { name: "Set 1 Team A points" })).toHaveValue(null);
    fireEvent.click(screen.getByRole("button", { name: "Save match" }));
    expect(api.createMatch).not.toHaveBeenCalled();
    expect(screen.getByText(/mixed divisions/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ranked" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Unranked" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Add set" }));
    expect(screen.getByRole("button", { name: "Add set" })).toBeDisabled();
    [
      [21, 18],
      [18, 21],
      [15, 13],
    ].forEach(([a, b], i) => {
      fireEvent.change(screen.getByLabelText(`Set ${i + 1} Team A points`), { target: { value: String(a) } });
      fireEvent.change(screen.getByLabelText(`Set ${i + 1} Team B points`), { target: { value: String(b) } });
    });
    fireEvent.change(screen.getByLabelText("Set 2 Team B points"), { target: { value: "16" } });
    fireEvent.change(screen.getByLabelText("Set 2 Team A points"), { target: { value: "21" } });
    fireEvent.click(screen.getByRole("button", { name: "Save match" }));
    expect(api.createMatch).not.toHaveBeenCalled();
    expect(screen.getByText(/third set only/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Set 2 Team B points"), { target: { value: "21" } });
    fireEvent.change(screen.getByLabelText("Set 2 Team A points"), { target: { value: "18" } });
    fireEvent.click(screen.getByRole("button", { name: "Save match" }));

    await waitFor(() => expect(api.createMatch).toHaveBeenCalled());
    expect(vi.mocked(api.createMatch).mock.calls[0][0]).toMatchObject({
      isTiebreak: true,
      isRanked: false,
      sets: [
        { teamAPoints: 21, teamBPoints: 18 },
        { teamAPoints: 18, teamBPoints: 21 },
        { teamAPoints: 15, teamBPoints: 13 },
      ],
    });
  });

  it("keeps the saved teams, clears all scores and cycles partners without writing another match", async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /add match/i }));
    fireEvent.click(screen.getByRole("button", { name: "Quick log" }));
    fireEvent.change(screen.getByLabelText("Match description"), {
      target: { value: "Alice/Bob vs Cara/Dan 21-18 16-21 15-12 2026-01-02" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview match" }));
    expect(screen.queryByRole("button", { name: "Rotate partners" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save and keep teams" }));
    const rotate = await screen.findByRole("button", { name: "Rotate partners" });
    const teams = () => screen.getAllByRole<HTMLInputElement>("combobox").map((field) => field.value);
    const names = players.map((player) => player.name);
    expect(teams()).toEqual(names);
    expect(screen.getByLabelText("Played on")).toHaveValue("2026-01-02");
    expect(screen.getAllByRole("spinbutton")).toHaveLength(4);
    for (const field of screen.getAllByRole("spinbutton")) expect(field).toHaveValue(null);
    fireEvent.click(rotate);
    expect(teams()).toEqual([names[0], names[2], names[3], names[1]]);
    fireEvent.click(rotate);
    expect(teams()).toEqual([names[0], names[3], names[1], names[2]]);
    fireEvent.click(rotate);
    expect(teams()).toEqual(names);
    fireEvent.click(screen.getByRole("button", { name: "Clear teams" }));
    expect(teams()).toEqual(["", "", "", ""]);
    expect(api.createMatch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.createMatch).mock.calls[0][0].sets).toHaveLength(3);
  });

  it("distinguishes a blank score from an explicit zero after blur", async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: /add match/i }));

    const teamAPoints = screen.getByRole("spinbutton", { name: "Set 1 Team A points" });
    fireEvent.change(teamAPoints, { target: { value: "" } });

    expect(teamAPoints).toHaveValue(null);

    fireEvent.blur(teamAPoints);

    expect(teamAPoints).toHaveValue(null);
    fireEvent.change(teamAPoints, { target: { value: "0" } });
    expect(teamAPoints).toHaveValue(0);
  });
});

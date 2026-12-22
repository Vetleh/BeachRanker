import { describe, expect, it } from "vitest";
import { parseMatchDraft } from "./index.js";

const players = ["Liv Sol", "Håkon Bakke", "Andreas Lund", "Magnus Berg"].map((name, index) => ({
  id: String(index),
  name,
  gender: "MEN",
  active: true,
}));
const context = { players, viewerPlayerId: "0", now: new Date(2026, 0, 1, 0, 5) };

describe("parseMatchDraft", () => {
  it.each([
    "Jeg og Håkon vant 21-17 mot Andreas og Magnus",
    "Jeg og Håkon slo Andreas og Magnus med 21-17",
    "Jeg og Håkon vant med 21 til 17 over Andreas og Magnus.",
    "Jeg og Håkon vant over Andreas og Magnus, 21 17!",
    "Me and Håkon won 21 to 17 against Andreas and Magnus",
    "Me and Håkon won 21–17 over Andreas and Magnus",
    "Me and Håkon beat Andreas and Magnus by 21 to 17",
    "Me and Håkon beat Andreas and Magnus with a score of 21-17",
  ])("understands a spoken win with scores before or after the opponents: %s", (text) => {
    expect(parseMatchDraft(text, context)).toEqual({
      draft: {
        playedOn: "2026-01-01",
        teamAPlayerIds: ["0", "1"],
        teamBPlayerIds: ["2", "3"],
        sets: [{ teamAPoints: 21, teamBPoints: 17 }],
        isRanked: true,
      },
    });
  });

  it.each([
    "Jeg og Håkon tapte 17 til 21 og 19-21 mot Andreas og Magnus i går",
    "I går, jeg og Håkon tapte mot Andreas og Magnus med 17–21, 19–21",
    "Yesterday, me and Håkon lost 17 to 21 and 19-21 to Andreas and Magnus",
    "Me and Håkon lost 17-21, 19-21 against Andreas and Magnus yesterday",
  ])("keeps the first team's scores for losses: %s", (text) => {
    expect(parseMatchDraft(text, context)).toMatchObject({
      draft: {
        playedOn: "2025-12-31",
        sets: [
          { teamAPoints: 17, teamBPoints: 21 },
          { teamAPoints: 19, teamBPoints: 21 },
        ],
      },
    });
  });

  it("accepts dictated losses, keeps set order and subtracts a local calendar day", () => {
    const result = parseMatchDraft(
      "Yesterday, Me and Håk lost to Andreas L. and Mag 17 to 21, 21-18 and 10:15. Training!",
      context,
    );
    expect(result).toEqual({
      draft: {
        playedOn: "2025-12-31",
        teamAPlayerIds: ["0", "1"],
        teamBPlayerIds: ["2", "3"],
        isRanked: false,
        sets: [
          { teamAPoints: 17, teamBPoints: 21 },
          { teamAPoints: 21, teamBPoints: 18 },
          { teamAPoints: 10, teamBPoints: 15 },
        ],
      },
    });
    expect(context.now.getDate()).toBe(1);
  });

  it.each([
    ["Trening: Liv og Håkon tapte mot Andreas og Magnus 16 til 21 i går", "2025-12-31"],
    ["Liv/Håkon vs Andreas/Magnus 21-0 2024-02-29 unranked", "2024-02-29"],
    ["Jeg og Håkon mot Andreas og Magnus 21 17 i dag, uranket", "2026-01-01"],
    ["I and H. Bakke won against Andreas and Magnus 21-17 today, practice", "2026-01-01"],
  ])("understands dates and unranked play: %s", (text, playedOn) => {
    expect(parseMatchDraft(text, context)).toMatchObject({ draft: { isRanked: false, playedOn } });
  });

  it("never ranks mixed divisions", () => {
    expect(
      parseMatchDraft("Liv & Håkon beat Andreas & Magnus 21-19", {
        ...context,
        players: [{ ...players[0], gender: "WOMEN" }, ...players.slice(1)],
      }),
    ).toMatchObject({ draft: { isRanked: false } });
  });

  it("accepts a custom single-set training score only for unranked play", () => {
    const description = "Liv/Håkon vs Andreas/Magnus 11-7";
    expect(parseMatchDraft(description, context)).toEqual({ error: "scores" });
    expect(parseMatchDraft(`Trening: ${description}`, context)).toMatchObject({ draft: { isRanked: false } });
  });

  it("requires an active linked viewer and a unique active name", () => {
    const text = "Jeg og Håkon vant mot Andreas og Magnus 21–17";
    const other = { ...players[1], id: "4", name: "Håkon Bye" };
    expect(parseMatchDraft(text, { ...context, viewerPlayerId: null })).toEqual({ error: "player" });
    expect(parseMatchDraft(text, { ...context, players: players.slice(1) })).toEqual({ error: "player" });
    expect(parseMatchDraft(text, { ...context, players: [...players, other] })).toEqual({ error: "ambiguous" });
    expect(
      parseMatchDraft("Jeg og Håkon vant 21-17 mot Andreas og Magnus", { ...context, players: [...players, other] }),
    ).toEqual({ error: "ambiguous" });
    expect(parseMatchDraft(text, { ...context, players: [...players, { ...other, active: false }] })).toHaveProperty(
      "draft",
    );
    expect(
      parseMatchDraft(text.replace("Håkon", "Håkon Ba"), { ...context, players: [...players, other] }),
    ).toHaveProperty("draft");
  });

  it.each([
    "Jeg og Liv vant mot Andreas og Magnus 21–17",
    "Jeg vant mot Håkon og Andreas og Magnus 21–17",
    "Jeg og Håkon vant mot Andreas og Magnus 17–21",
    "Jeg og Håkon vant 17-21 mot Andreas og Magnus",
    "Jeg og Håkon vant 21-17 mot Andreas og Magnus 21-18",
    "Jeg og Håkon vant 21-17 og 15- mot Andreas og Magnus",
    "Jeg og Håkon slo Andreas og Magnus med 2-0",
    "Me and Håkon lost 21-17 to Andreas and Magnus",
    "Me and Håkon won 21-17 and 19-21 against Andreas and Magnus",
    "Me and Håkon won 21-17 2-0 against Andreas and Magnus",
    "Me and Håkon won 21-17 against Andreas and Magnus tomorrow",
    "Me and Håkon lost to Andreas and Magnus 21-17",
    "Jeg og Håkon vant mot Andreas og Magnus 21–17–15",
    "Liv/Håkon vs Andreas/Magnus 21-17 21-19 21-16 21-13",
    "Liv/Håkon vs Andreas/Magnus 21-17 16-21",
    "Liv/Håkon vs Andreas/Magnus 21-17 2-0",
    "Liv/Håkon vs Andreas/Magnus 0-2",
    "Liv/Håkon vs Andreas/Magnus 21-17 15-",
    "Liv/Håkon vs Andreas/Magnus 21-17 15",
    "Liv/Håkon vs Andreas/Magnus 21-20",
    "Liv/Håkon vs Andreas/Magnus 21-17 tomorrow",
    "Liv/Håkon vs Andreas/Magnus 21-17 today yesterday",
    "2026-02-29 Liv/Håkon vs Andreas/Magnus 21-17",
    "Liv/Håkon vs Andreas/Magnus 21-17 and",
  ])("rejects incomplete, conflicting or extra input: %s", (text) => {
    expect(parseMatchDraft(text, context)).toHaveProperty("error");
  });

  it("keeps the first team's perspective and resolves the viewer and short names locally", () => {
    expect(parseMatchDraft("Jeg og Håkon vant mot Andreas og Magnus, 21–17 og 23–21", context)).toEqual({
      draft: {
        playedOn: "2026-01-01",
        teamAPlayerIds: ["0", "1"],
        teamBPlayerIds: ["2", "3"],
        sets: [
          { teamAPoints: 21, teamBPoints: 17 },
          { teamAPoints: 23, teamBPoints: 21 },
        ],
        isRanked: true,
      },
    });
  });
});

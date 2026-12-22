import { dateFromPlayedAt, toMatchPlayedAtIso } from "../model";

it("keeps the original replay time when correcting a score on the same date", () => {
  const original = "2026-07-01T08:30:00.000Z";
  expect(toMatchPlayedAtIso(dateFromPlayedAt(original), original)).toBe(original);
});

it("stores the calendar day selected on the phone at UTC noon for new and moved matches", () => {
  const day = new Date(2028, 1, 29);
  expect(toMatchPlayedAtIso(day)).toBe("2028-02-29T12:00:00.000Z");
  expect(toMatchPlayedAtIso(day, "2028-02-28T16:00:00.000Z")).toBe("2028-02-29T12:00:00.000Z");
});

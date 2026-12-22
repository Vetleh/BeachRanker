import { render, fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Chat } from "../features/assistant/Chat";
import { ExternalDraft } from "../features/assistant/ExternalDraft";
import { api } from "../api";
vi.mock("../api", () => ({
  api: { chat: vi.fn(), assistant: vi.fn(async () => ({ draft: null })), clearExternalDraft: vi.fn() },
}));
const players = ["Liv", "Håkon", "Andreas", "Magnus"].map((name) => ({
  id: name,
  name,
  active: true,
  initialRating: 1500,
  gender: "MEN" as const,
}));
it("continues a general conversation and hands match descriptions to review without posting", async () => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  vi.mocked(api.chat).mockResolvedValueOnce({ reply: "Ciao!" }).mockResolvedValueOnce({ reply: "Hello!" });
  const preview = vi.fn();
  render(<Chat language="en" players={players} viewerPlayerId="Liv" onPreview={preview} />);
  fireEvent.click(screen.getByRole("button", { name: "Chat" }));
  const send = (value: string) => {
    fireEvent.change(screen.getByRole("textbox"), { target: { value } });
    fireEvent.click(screen.getByText("Send"));
  };
  send("Teach me Italian");
  await screen.findByText("Ciao!");
  send("Translate it");
  await screen.findByText("Hello!");
  expect(vi.mocked(api.chat).mock.calls[1][0]).toHaveLength(3);
  send("Me and Håkon beat Andreas and Magnus 21-17");
  await waitFor(() =>
    expect(preview).toHaveBeenCalledWith(expect.objectContaining({ teamAPlayerIds: ["Liv", "Håkon"] })),
  );
  expect(api.chat).toHaveBeenCalledTimes(2);
});

it("keeps local work when review is declined and never removes a newer review link", async () => {
  const value = {
    teamAPlayerIds: ["Liv", "Håkon"],
    teamBPlayerIds: ["Andreas", "Magnus"],
    playedOn: "2026-06-01",
    sets: [{ teamAPoints: 21, teamBPoints: 0 }],
    isRanked: true,
  };
  vi.mocked(api.assistant).mockResolvedValueOnce({ expiresAt: null, draft: { id: "one", value } });
  const preview = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  window.history.replaceState(null, "", "/matches/new#review=one");
  render(<ExternalDraft id="one" players={players} disabled={false} t={(key) => key} onPreview={preview} />);
  const review = await screen.findByText("assistant.review");
  fireEvent.click(review);
  expect(api.clearExternalDraft).not.toHaveBeenCalled();
  fireEvent.click(review);
  window.history.replaceState(null, "", "/matches/new#review=two");
  await waitFor(() => expect(screen.queryByText("assistant.review")).toBeNull());
  expect(preview).toHaveBeenCalledWith(value);
  expect(api.clearExternalDraft).toHaveBeenCalledWith("one");
  expect(window.location.hash).toBe("#review=two");
});

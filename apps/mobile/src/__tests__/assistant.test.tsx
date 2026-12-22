import { fireEvent, render, screen } from "@testing-library/react-native";
import { Chat } from "../features/assistant/Chat";
jest.mock("@beach-ranker/domain", () => jest.requireActual("../../../../packages/domain/dist/index.js"), {
  virtual: true,
});
const players = ["Liv", "Håkon", "Andreas", "Magnus"].map((name) => ({
  id: name,
  name,
  active: true,
  initialRating: 1500,
  gender: "MEN" as const,
}));
it("answers a question and opens a Norwegian result for manual review", async () => {
  const chat = jest.fn().mockResolvedValue({ reply: "Ciao!" });
  const preview = jest.fn();
  await render(<Chat language="no" players={players} viewerPlayerId="Liv" chat={chat} onPreview={preview} />);
  await fireEvent.press(screen.getByText("Chat"));
  await fireEvent.changeText(screen.getByLabelText("Melding"), "Si hei på italiensk");
  await fireEvent.press(screen.getByText("Send"));
  await screen.findByText("Ciao!");
  await fireEvent.changeText(screen.getByLabelText("Melding"), "Jeg og Håkon vant mot Andreas og Magnus 21-17");
  await fireEvent.press(screen.getByText("Send"));
  expect(preview).toHaveBeenCalledWith(expect.objectContaining({ teamAPlayerIds: ["Liv", "Håkon"] }));
  expect(chat).toHaveBeenCalledTimes(1);
});

import { expect, it } from "vitest";
import { messageOr, NoMessageError } from "./message-or";

it("shows the sentence of the server and never a text of the browser or the program", () => {
  expect(messageOr(new Error("Bu ad kullanılıyor."), "Kaydedilemedi.")).toBe("Bu ad kullanılıyor.");
  for (const error of [
    new TypeError("Failed to fetch"),
    new NoMessageError(502),
    new Error(""),
    "x",
  ])
    expect(messageOr(error, "Kaydedilemedi.")).toBe("Kaydedilemedi.");
});

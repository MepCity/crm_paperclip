import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { LanguageButtons } from "./language-buttons";

afterEach(cleanup);

test("names each language in itself, marks the current one and sends the choice", async () => {
  const action = vi.fn<(data: FormData) => void>();
  render(<LanguageButtons label="Language" selected="en" action={action} />);
  const turkish = screen.getByRole("button", { name: "Türkçe" });
  expect(turkish.getAttribute("lang")).toBe("tr");
  expect(turkish.getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByRole("button", { name: "English" }).getAttribute("aria-pressed")).toBe("true");
  await userEvent.setup().click(turkish);
  await waitFor(() => expect(action.mock.calls[0]?.[0].get("language")).toBe("tr"));
});

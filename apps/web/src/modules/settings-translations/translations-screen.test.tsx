import { ValidationError } from "@crm/core/errors";
import type { TranslationSetup } from "@crm/core/translations/model";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiFetch } from "@/lib/api/client/fetch";
import { uploadFile } from "@/lib/api/client/upload";
import { FormatProvider } from "@/lib/format-context";
import { TranslationsScreen } from "./translations-screen";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/api/client/fetch", async (original) => ({
  ...(await original<object>()),
  apiFetch: vi.fn(),
}));
vi.mock("@/lib/api/client/upload", () => ({ uploadFile: vi.fn() }));

const PATH = "/crm/v2.2/settings/translations";
const setup: TranslationSetup = {
  enabled: true,
  languages: [{ language: "tr", active: true, translated: 3 }],
  imports: [
    {
      id: "one",
      language: "tr",
      fileName: "names.txt",
      importedBy: "ada",
      importedAt: "2026-12-01T09:00:00.000Z",
      added: 3,
      updated: 0,
      removed: 0,
      skipped: 7,
      undoneBy: null,
      undoneAt: null,
    },
  ],
};
const show = (initial = setup) =>
  render(
    <FormatProvider
      format={
        { locale: "en-US", dateFormat: "MM/dd/yyyy", timeFormat: "12h", timeZone: "UTC" } as never
      }
    >
      <TranslationsScreen orgSlug="demo" initial={initial} users={{ ada: "Ada" }} />
    </FormatProvider>,
  );

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiFetch).mockResolvedValue(setup);
});

it("asks before it turns translations off", async () => {
  show();
  await userEvent.click(screen.getByRole("switch", { name: "Show translated names" }));
  expect(apiFetch).not.toHaveBeenCalled();
  vi.mocked(apiFetch).mockResolvedValue({ ...setup, enabled: false });
  await userEvent.click(screen.getByRole("button", { name: "Yes, Turn Off" }));
  await waitFor(() => expect(screen.queryByRole("table")).toBeNull());
  expect(apiFetch).toHaveBeenCalledWith("demo", PATH, { method: "PUT", body: { enabled: false } });
  expect(refresh).toHaveBeenCalled();
});

it("offers only languages that are not added yet", async () => {
  show();
  await userEvent.click(screen.getByRole("button", { name: "Add Language" }));
  expect(screen.getAllByRole("radio")).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "Add" }));
  expect(apiFetch).toHaveBeenCalledWith("demo", `${PATH}/languages`, {
    method: "POST",
    body: { language: "en" },
  });
});

it("names the wrong lines of a file and keeps the dialog open", async () => {
  vi.mocked(uploadFile).mockRejectedValue(
    new ValidationError({ file: ["Line 3: wrong"] }, "Nothing was imported."),
  );
  show();
  await userEvent.click(screen.getByRole("button", { name: "Import" }));
  const dialog = screen.getByRole("dialog");
  await userEvent.upload(within(dialog).getByLabelText("Language file"), new File(["x"], "a.txt"));
  await userEvent.click(within(dialog).getByRole("button", { name: "Import" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Nothing was imported.Line 3: wrong");
});

it("undoes an import from the history after a question", async () => {
  show();
  await userEvent.click(screen.getByRole("tab", { name: "Language Import History" }));
  expect(screen.getByRole("row", { name: /names\.txt Turkish Ada .* 3 0 0 7/ })).toBeDefined();
  await userEvent.click(screen.getByRole("button", { name: "Undo the import of names.txt" }));
  vi.mocked(apiFetch).mockResolvedValueOnce({ restored: 3, kept: 0 });
  await userEvent.click(screen.getByRole("button", { name: "Yes, Proceed" }));
  await waitFor(() =>
    expect(apiFetch).toHaveBeenCalledWith("demo", `${PATH}/imports/one/undo`, { method: "POST" }),
  );
});

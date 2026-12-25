// @vitest-environment jsdom
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resolveModuleScreenByApiName } from "@/modules/registry";
import type { ModuleScreenDefinition } from "@/modules/types";
import { render } from "@/test/render";
import { MailingLabelsScreen } from "./mailing-labels-screen";
import { writeLabelRecords } from "./print-list-handoff";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));
vi.mock("@/lib/api/client/hooks", () => ({ useUserNames: () => ({}) }));
vi.mock("./use-printed-list", () => ({
  usePrintedList: () => ({
    columns: [
      { apiName: "Full_Name", label: "Name", dataType: "text" },
      { apiName: "Email", label: "Email", dataType: "text" },
      { apiName: "Phone", label: "Phone", dataType: "text" },
    ],
    records: [
      { id: "a", fields: { Full_Name: "Synthetic One", Email: "one@example.test", Phone: null } },
      { id: "b", fields: { Full_Name: "Synthetic Two", Email: null, Phone: "100" } },
      { id: "c", fields: { Full_Name: "Synthetic Three" } },
    ],
  }),
}));

const contacts = resolveModuleScreenByApiName("Contacts") as ModuleScreenDefinition;

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

it("prints the ticked records with their filled columns, at the chosen height", async () => {
  writeLabelRecords("org", "Contacts", ["a", "b"]);
  render(<MailingLabelsScreen orgSlug="org" definition={contacts} />);
  const labels = await screen.findAllByTestId("mailing-label");
  expect(labels.map((label) => label.textContent)).toEqual([
    "Synthetic Oneone@example.test",
    "Synthetic Two100",
  ]);
  expect(labels[0]?.style.minHeight).toBe("1.6in");
  await userEvent.click(screen.getByRole("button", { name: "Set Label Height" }));
  const dialog = within(screen.getByRole("dialog", { name: "Set Label Height" }));
  const height = dialog.getByRole("textbox", { name: "Height (Inches)" });
  const done = dialog.getByRole("button", { name: "Done" }) as HTMLButtonElement;
  await userEvent.clear(height);
  await userEvent.type(height, "0");
  expect(done.disabled).toBe(true);
  await userEvent.type(height, ",9");
  await userEvent.click(done);
  expect(screen.getAllByTestId("mailing-label")[0]?.style.minHeight).toBe("0.9in");
});

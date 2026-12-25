// @vitest-environment jsdom
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { resolveModuleScreenByApiName } from "@/modules/registry";
import type { ModuleScreenDefinition } from "@/modules/types";
import { MailingLabelsScreen } from "./mailing-labels-screen";
import { writeLabelRecords, writePrintListQuery } from "./print-list-handoff";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), refresh: vi.fn() }) }));

const contacts = resolveModuleScreenByApiName("Contacts") as ModuleScreenDefinition;

/** Twelve people of whom the list shows ten; the first one made stands on its second page. */
async function open(chosen: readonly number[]) {
  const orgId = crypto.randomUUID();
  const records = createFixtureRecordService({
    orgId,
    orgSlug: "org",
    orgName: "Org",
    userId: "user-1",
    role: "admin",
  });
  const ids: string[] = [];
  for (let index = 0; index < 12; index += 1) {
    const made = await records.create("Contacts", {
      Last_Name: `Synthetic ${index} <b>x</b>`,
      ...(index % 2 ? { Phone: "100" } : { Email: `n${index}@example.test` }),
    });
    ids.push(made.id);
  }
  writePrintListQuery("org", "Contacts", {
    viewId: "all-contacts",
    page: 1,
    perPage: 10,
    fields: ["Full_Name", "Email", "Phone"],
  });
  writeLabelRecords(
    "org",
    "Contacts",
    chosen.map((index) => ids[index] as string),
  );
  render(
    <ApiProvider
      orgSlug="org"
      service={createClientRecordService(records, { listUsers: async () => [] })}
    >
      <MailingLabelsScreen orgSlug="org" viewId="all-contacts" definition={contacts} />
    </ApiProvider>,
  );
}

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

it("prints the ticked records of every page with their filled columns", async () => {
  // A board and a split view tick records that the page of the list does not hold.
  await open([0, 11]);
  const labels = await screen.findAllByTestId("mailing-label");
  expect(labels.map((label) => label.textContent)).toEqual([
    "Synthetic 11 <b>x</b>100",
    "Synthetic 0 <b>x</b>n0@example.test",
  ]);
});

it("gives the labels the chosen height", async () => {
  await open([1]);
  const label = await screen.findByTestId("mailing-label");
  expect(label.style.minHeight).toBe("1.6in");
  await userEvent.click(screen.getByRole("button", { name: "Set Label Height" }));
  const dialog = within(screen.getByRole("dialog", { name: "Set Label Height" }));
  const height = dialog.getByRole("textbox", { name: "Height (Inches)" });
  const done = dialog.getByRole("button", { name: "Done" }) as HTMLButtonElement;
  await userEvent.clear(height);
  await userEvent.type(height, "0");
  expect(done.disabled).toBe(true);
  await userEvent.type(height, ",9");
  await userEvent.click(done);
  expect(screen.getByTestId("mailing-label").style.minHeight).toBe("0.9in");
});

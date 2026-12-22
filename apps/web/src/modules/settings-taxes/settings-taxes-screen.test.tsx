import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { SettingsTaxesScreen } from "./settings-taxes-screen";

afterEach(cleanup);
let counter = 0;

function mount() {
  const fixture = createFixtureRecordService({
    orgId: `taxes-${++counter}`,
    orgSlug: "taxes",
    orgName: "Taxes",
    userId: "u",
    role: "admin",
  });
  render(
    <ApiProvider
      orgSlug="taxes"
      service={createClientRecordService(fixture, { listUsers: async () => [] })}
    >
      <SettingsTaxesScreen />
    </ApiProvider>,
  );
  return fixture;
}

test("changes a rate and adds a tax; saved names are fixed", async () => {
  const user = userEvent.setup();
  const fixture = mount();
  const rate = await screen.findByRole<HTMLInputElement>("textbox", { name: "Rate 2 (%)" });
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Tax name 2" }).readOnly).toBe(true);
  await user.clear(rate);
  await user.type(rate, "18");
  await user.click(screen.getByRole("button", { name: "Add tax" }));
  await user.type(screen.getByRole("textbox", { name: "Tax name 3" }), "Reduced");
  await user.clear(screen.getByRole("textbox", { name: "Rate 3 (%)" }));
  await user.type(screen.getByRole("textbox", { name: "Rate 3 (%)" }), "8");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(async () =>
    expect(await fixture.listTaxes()).toEqual([
      { name: "Sales Tax", percentage: 0 },
      { name: "Vat", percentage: 18 },
      { name: "Reduced", percentage: 8 },
    ]),
  );
});

test("shows a refused rate at its row and keeps the stored list", async () => {
  const user = userEvent.setup();
  const fixture = mount();
  const rate = await screen.findByRole("textbox", { name: "Rate 2 (%)" });
  await user.clear(rate);
  await user.type(rate, "abc");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(/Enter a rate between 0 and 100/)).toBeTruthy();
  expect((await fixture.listTaxes())[1]).toEqual({ name: "Vat", percentage: 20 });
});

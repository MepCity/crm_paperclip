import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { AccountContactsAssignDialog } from "./account-contacts-assign-dialog";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(cleanup);

test("Assign on the Contacts card points the chosen contact at the account", async () => {
  const fixture = createFixtureRecordService({
    orgId: "assign-contacts",
    orgSlug: "example",
    orgName: "Example",
    userId: "member-1",
    role: "admin",
  });
  const account = await fixture.create("Accounts", { Account_Name: "Assign Target" });
  const contact = await fixture.create("Contacts", { Last_Name: "Zz Assignable" });
  const service = createClientRecordService(fixture, { listUsers: async () => [] });
  const onClose = vi.fn();
  render(
    <ApiProvider orgSlug="example" service={service}>
      <AccountContactsAssignDialog
        account={{ id: account.id, name: "Assign Target" }}
        onClose={onClose}
      />
    </ApiProvider>,
  );
  const user = userEvent.setup();
  const dialog = await screen.findByRole("dialog", { name: "Assign Contacts" });
  await user.type(within(dialog).getAllByRole("textbox")[0] as HTMLElement, "Zz Assignable");
  const [row] = await within(dialog).findAllByRole(
    "row",
    { name: /Zz Assignable/ },
    { timeout: 5000 },
  );
  await user.click(within(row as HTMLElement).getAllByRole("cell")[1] as HTMLElement);
  await user.click(within(dialog).getByRole("button", { name: "Assign" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect((await fixture.get("Contacts", contact.id)).fields.Account_Name).toMatchObject({
    id: account.id,
  });
});

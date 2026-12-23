import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { AccountDealsAssignDialog } from "./account-deals-assign-dialog";

const ctx = {
  orgId: "assign-dialog-org",
  orgSlug: "assign-dialog-org",
  orgName: "Test Org",
  userId: "user-1",
  role: "admin" as const,
};
let run = 0;

/** The real picker, hooks and queries over a store of its own. */
function createStore() {
  run += 1;
  const records = createFixtureRecordService({ ...ctx, orgId: `${ctx.orgId}-${run}` });
  const service = createClientRecordService(records, {
    listUsers: async () => [{ userId: ctx.userId, name: "User", email: "user@example.test" }],
  });
  return { records, service };
}

afterEach(() => {
  cleanup();
});

type Props = Parameters<typeof AccountDealsAssignDialog>[0];

async function setup(records: number, props: Partial<Props> = {}) {
  const store = createStore();
  const account = await store.records.create("Accounts", { Account_Name: "Acme" });
  const link = { module: "Accounts" as const, id: account.id };
  const own = await store.records.create("Contacts", { Last_Name: "Own", Account_Name: link });
  const others: string[] = [];
  for (let index = 1; index <= records; index += 1)
    others.push(
      (
        await store.records.create("Contacts", {
          Last_Name: `Zeta${String(index).padStart(3, "0")}`,
        })
      ).id,
    );
  const onClose = vi.fn();
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={store.service}>
      <AccountDealsAssignDialog
        onClose={onClose}
        account={{ id: account.id, name: "Acme" }}
        module="Contacts"
        {...props}
      />
    </ApiProvider>,
  );
  const accountOf = async (id: string) =>
    ((await store.records.get("Contacts", id))?.fields.Account_Name as { id?: string } | null)
      ?.id ?? null;
  return { account, accountOf, onClose, others, own };
}

describe("AccountDealsAssignDialog", () => {
  it("reaches a record beyond the first hundred by search and assigns it", async () => {
    const user = userEvent.setup();
    const { account, accountOf, onClose, others } = await setup(120);
    const dialog = await screen.findByRole("dialog", { name: "Assign Contacts" });
    await within(dialog).findAllByRole("checkbox", { name: /Zeta/ });
    await user.type(within(dialog).getByRole("textbox"), "Zeta001");
    await waitFor(() =>
      expect(within(dialog).getAllByRole("checkbox", { name: /Zeta/ })).toHaveLength(1),
    );
    await user.click(within(dialog).getByRole("checkbox", { name: "Zeta001" }));
    await user.click(within(dialog).getByRole("button", { name: "Assign" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await accountOf(others[0] as string)).toBe(account.id);
    expect(await accountOf(others[1] as string)).toBeNull();
  });

  it("pages through the records and keeps the choice of an earlier page", async () => {
    const user = userEvent.setup();
    const { account, accountOf, onClose, others } = await setup(12);
    const dialog = await screen.findByRole("dialog", { name: "Assign Contacts" });
    const names = async () =>
      (await within(dialog).findAllByRole("checkbox", { name: /Zeta/ })).map(
        (box) => box.getAttribute("aria-label") ?? "",
      );
    const first = (await names()).length;
    await user.click(within(dialog).getAllByRole("checkbox", { name: /Zeta/ })[0] as HTMLElement);
    await user.click(within(dialog).getByRole("button", { name: "Next" }));
    await waitFor(async () => expect((await names()).length).not.toBe(first));
    await user.click(within(dialog).getAllByRole("checkbox", { name: /Zeta/ })[0] as HTMLElement);
    await user.click(within(dialog).getByRole("button", { name: "Assign" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const linked = await Promise.all(others.map(accountOf));
    expect(linked.filter((id) => id === account.id)).toHaveLength(2);
  });

  it("leaves out the account's own records when assigning", async () => {
    await setup(1);
    await screen.findByRole("checkbox", { name: "Zeta001" });
    expect(screen.queryByRole("checkbox", { name: "Own" })).toBeNull();
  });

  it("Edit offers only the account's contacts and removes the chosen ones", async () => {
    const user = userEvent.setup();
    const { accountOf, onClose, own } = await setup(1, { mode: "unlink" });
    const dialog = await screen.findByRole("dialog", { name: "Edit Contacts" });
    await user.click(await within(dialog).findByRole("checkbox", { name: "Own" }));
    expect(within(dialog).queryByRole("checkbox", { name: "Zeta001" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /New Contact/ })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Remove from Account" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await accountOf(own.id)).toBeNull();
  });
});

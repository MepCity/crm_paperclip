import type { RecordData } from "@crm/core/records";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { AccountDealsAssignDialog } from "./account-deals-assign-dialog";

const state = vi.hoisted(() => ({
  records: [] as RecordData[],
  listArgs: [] as unknown[],
  updates: [] as unknown[],
  updateModule: "",
}));

vi.mock("@/lib/api/client/hooks", () => ({
  useViews: () => ({ data: [{ id: "all-contacts", isDefault: true }], isLoading: false }),
  useRecordList: (...args: unknown[]) => {
    state.listArgs.push(args);
    return { data: { records: state.records }, isLoading: false, isError: false };
  },
  useUpdateRecord: (module: string) => {
    state.updateModule = module;
    return {
      isPending: false,
      mutateAsync: async (input: unknown) => {
        state.updates.push(input);
      },
    };
  },
}));

afterEach(() => {
  cleanup();
  state.records = [];
  state.listArgs = [];
  state.updates = [];
});

const account = { id: "acc-1", name: "Acme" };
const ref = { module: "Accounts", id: "acc-1", name: "Acme" };

describe("AccountDealsAssignDialog for contacts", () => {
  it("assigns contacts of other accounts to this account", async () => {
    const user = userEvent.setup();
    state.records = [
      { id: "c-1", fields: { Full_Name: "Ada Own", Account_Name: ref } },
      { id: "c-2", fields: { Full_Name: "Bo Other", Account_Name: null } },
    ];
    const onClose = vi.fn();
    render(
      <AccountDealsAssignDialog isOpen onClose={onClose} account={account} module="Contacts" />,
    );
    expect(screen.getByRole("heading", { name: "Assign Contacts" })).toBeTruthy();
    expect(screen.queryByText("Ada Own")).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Bo Other" }));
    await user.click(screen.getByRole("button", { name: "Assign" }));
    expect(state.updateModule).toBe("Contacts");
    expect(state.updates).toEqual([{ id: "c-2", input: { Account_Name: ref } }]);
    expect(onClose).toHaveBeenCalled();
  });

  it("Edit removes the chosen contacts from the account", async () => {
    const user = userEvent.setup();
    state.records = [{ id: "c-1", fields: { Full_Name: "Ada Own", Account_Name: ref } }];
    render(
      <AccountDealsAssignDialog
        isOpen
        onClose={vi.fn()}
        account={account}
        module="Contacts"
        mode="unlink"
      />,
    );
    expect(screen.getByRole("heading", { name: "Edit Contacts" })).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "Ada Own" }));
    await user.click(screen.getByRole("button", { name: "Remove from Account" }));
    expect(state.updates).toEqual([{ id: "c-1", input: { Account_Name: null } }]);
    expect(JSON.stringify(state.listArgs.at(-1))).toContain('"value":"acc-1"');
  });
});

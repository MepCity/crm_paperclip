import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { type OrganizationAddressActions, OrganizationAddresses } from "./organization-addresses";

afterEach(cleanup);
it("retains failed drafts and retry keys, then shows the saved unverified address after reload", async () => {
  const row = {
    id: "address",
    displayName: "Support",
    address: "support@example.test",
    profileIds: null,
    status: "unverified" as const,
    createdBy: "admin",
    createdAt: "2026-10-27",
  };
  const actions: OrganizationAddressActions = {
    list: vi.fn(async () => ({ ok: true as const, value: [] })),
    add: vi.fn(async () => ({ ok: false as const, error: { code: "unavailable" as const } })),
  };
  const user = userEvent.setup();
  render(<OrganizationAddresses actions={actions} />);
  await user.click(await screen.findByRole("button", { name: "Add Email Address" }));
  await user.type(screen.getByRole("textbox", { name: "Display Name" }), "Support");
  await user.type(screen.getByRole("textbox", { name: "Email Address" }), "support@example.test");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByRole("alert");
  vi.mocked(actions.add).mockResolvedValue({ ok: true as const, value: row });
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(vi.mocked(actions.add).mock.calls[1]).toEqual(vi.mocked(actions.add).mock.calls[0]);
  expect(await screen.findByText("Unverified")).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  cleanup();
  actions.list = vi.fn(async () => ({ ok: true as const, value: [row] }));
  render(<OrganizationAddresses actions={actions} />);
  expect(await screen.findByText("support@example.test")).toBeTruthy();
  expect(
    screen.getByText(/Google must list it as your primary address or an accepted alias/),
  ).toBeTruthy();
});
it("offers an address to chosen profiles and searches the list", async () => {
  const add = vi.fn<OrganizationAddressActions["add"]>(async (input) => ({
    ok: true,
    value: {
      id: input.address,
      ...input,
      profileIds: input.profileIds && [...input.profileIds],
      status: "unverified",
      createdBy: "admin",
      createdAt: "2026-10-27",
    },
  }));
  const user = userEvent.setup();
  render(
    <OrganizationAddresses
      actions={{ list: async () => ({ ok: true, value: [] }), add }}
      profiles={[
        { id: "p1", name: "Sales" },
        { id: "p2", name: "Support team" },
      ]}
    />,
  );
  const fill = async (name: string) => {
    await user.click(await screen.findByRole("button", { name: "Add Email Address" }));
    await user.type(screen.getByRole("textbox", { name: "Display Name" }), name);
    await user.type(screen.getByRole("textbox", { name: "Email Address" }), `${name}@example.test`);
  };
  await fill("all");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByRole("cell", { name: "All Users" })).toBeTruthy();
  await fill("few");
  await user.click(screen.getByRole("radio", { name: "Selected Profiles" }));
  expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
  await user.click(screen.getByRole("button", { name: /Selected Profiles/ }));
  await user.click(screen.getByRole("option", { name: "Sales" }));
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(add.mock.lastCall?.[0].profileIds).toEqual(["p1"]);
  expect(await screen.findByRole("cell", { name: "Sales" })).toBeTruthy();
  await user.type(screen.getByRole("searchbox"), "all@");
  expect(screen.queryByRole("cell", { name: "Sales" })).toBeNull();
});
it("shows forbidden list errors without allowing create", async () => {
  render(
    <OrganizationAddresses
      actions={{
        list: async () => ({ ok: false as const, error: { code: "forbidden" } }),
        add: vi.fn(),
      }}
    />,
  );
  expect((await screen.findByRole("alert")).textContent).toContain("permission");
  expect(screen.getByRole("button", { name: "Add Email Address" })).toHaveProperty(
    "disabled",
    true,
  );
});

it("links to personal email when verification needs a mailbox, then verifies, edits and deletes", async () => {
  let row = {
    id: "address",
    displayName: "Support",
    address: "support@example.test",
    profileIds: null as string[] | null,
    status: "unverified" as "unverified" | "verified",
    createdBy: "admin",
    createdAt: "2026-10-27",
  };
  const change = vi
    .fn<NonNullable<OrganizationAddressActions["change"]>>(async (input) => {
      if (input.action === "verify") {
        row = { ...row, status: "verified" };
        return { result: "verified" };
      }
      if (input.action === "edit") {
        row = { ...row, displayName: input.displayName, profileIds: input.profileIds };
        return { result: "saved" };
      }
      return { result: "deleted" };
    })
    .mockResolvedValueOnce({ result: "noMailbox" });
  const user = userEvent.setup();
  render(
    <OrganizationAddresses
      orgSlug="example"
      actions={{
        add: vi.fn(),
        list: async () => ({ ok: true, value: [row] }),
        change,
      }}
    />,
  );
  await user.click(await screen.findByRole("button", { name: "Verify" }));
  expect((await screen.findByRole("link", { name: "Email" })).getAttribute("href")).toBe(
    "/crm/example/settings/email-configuration/email-settings",
  );
  await user.click(screen.getByRole("button", { name: "Verify" }));
  await screen.findByText("Verified");
  expect(screen.queryByRole("button", { name: "Verify" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Edit" }));
  const email = screen.getByRole("textbox", { name: "Email Address" });
  expect(email).toHaveProperty("readOnly", true);
  const name = screen.getByRole("textbox", { name: "Display Name" });
  await user.clear(name);
  await user.type(name, "Help");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByRole("cell", { name: "Help" });
  expect(change).toHaveBeenLastCalledWith({
    action: "edit",
    id: row.id,
    displayName: "Help",
    profileIds: null,
  });
  await user.click(screen.getByRole("button", { name: "Delete" }));
  expect(change).toHaveBeenCalledTimes(3);
  const dialog = await screen.findByRole("alertdialog");
  await user.click(within(dialog).getByRole("button", { name: "Delete" }));
  expect(change).toHaveBeenLastCalledWith({ action: "delete", id: row.id });
  expect(screen.queryByRole("cell", { name: "Help" })).toBeNull();
});

it("shows an unavailable default, blocks its deletion and saves both sender controls", async () => {
  const address = {
    id: "support",
    displayName: "Support",
    address: "support@example.test",
    status: "unverified" as const,
    profileIds: null,
    createdBy: "owner",
    createdAt: "2026-10-27",
  };
  const change = vi.fn<NonNullable<OrganizationAddressActions["change"]>>(async () => ({
    result: "sender_policy_saved",
  }));
  const user = userEvent.setup();
  render(
    <OrganizationAddresses
      actions={{
        add: vi.fn(),
        change,
        list: async () => ({
          ok: true,
          value: [address],
          senderSettings: { defaultAddressId: address.id, canChoose: false },
        }),
      }}
    />,
  );
  expect(await screen.findByText("The selected default sender is unavailable.")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Delete" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Choose a different default sender",
  );
  expect(change).not.toHaveBeenCalled();
  const choice = screen.getByRole("switch", { name: "Users can choose the sender address" });
  expect(choice).toHaveProperty("checked", false);
  await user.click(choice);
  expect(change).toHaveBeenLastCalledWith({
    action: "sender_policy",
    defaultAddressId: address.id,
    canChoose: true,
  });
  await user.click(screen.getByRole("button", { name: /Default sender/ }));
  await user.click(await screen.findByRole("option", { name: "The user's own address" }));
  expect(change).toHaveBeenLastCalledWith({
    action: "sender_policy",
    defaultAddressId: null,
    canChoose: true,
  });
});

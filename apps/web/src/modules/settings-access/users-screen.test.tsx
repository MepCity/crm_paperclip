import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { render } from "@/test/render";
import { type UserAccessInfo, type UserDetails, type UserRow, UsersScreen } from "./users-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/crm/acme/settings/users",
}));

const ada: UserRow = {
  userId: "ada",
  name: "Ada Admin",
  firstName: "Ada",
  lastName: "Admin",
  email: "ada@example.test",
  role: "admin",
  joinedAt: "Oct 4, 2026",
};
const bea: UserRow = {
  userId: "bea",
  name: "Bea Member",
  firstName: "Bea",
  lastName: "Member",
  email: "bea@example.test",
  role: "member",
  joinedAt: "Oct 5, 2026",
};

const access: UserAccessInfo = {
  orgSlug: "acme",
  profiles: [
    { id: "p-admin", name: "Administrator" },
    { id: "p-std", name: "Standard" },
  ],
  roles: [
    { id: "r-ceo", name: "CEO" },
    { id: "r-mgr", name: "Manager" },
  ],
  byUser: {
    ada: { profileId: "p-admin", roleId: "r-ceo", isOwner: true },
    bea: { profileId: "p-std", roleId: "r-mgr", isOwner: false },
  },
};

const details: UserDetails = {
  settings: {
    language: "tr",
    profile: Object.fromEntries(
      ["firstName", "lastName", "alias", "phone", "mobile", "website", "fax", "birthDate"]
        .concat(["street", "city", "state", "zipCode", "country"])
        .map((field) => [field, ""]),
    ) as UserDetails["settings"]["profile"],
    format: {
      ...{ countryLocale: "TR", timeZone: null, dateFormat: "dd.MM.yyyy", timeFormat: 24 },
      ...{ numberFormat: "dot-comma", distanceUnit: "km" },
    },
    names: { nameOrder: "last-salutation-first", nameSort: null },
    audit: { invitedBy: null, addedAt: null, joinedAt: null, updatedAt: "2026-12-01T09:00:00Z" },
    groups: [],
  },
  teamspaces: [{ id: "t1", name: "Export" }],
  language: "tr",
  nameOrder: "last-salutation-first",
  format: {
    ...{ locale: "en-US", timeZone: "Europe/Istanbul", datePattern: "dd.MM.yyyy", clock: 24 },
    ...{ groupSeparator: ".", decimalSeparator: "," },
  },
};
const loadDetails = async () => details;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderScreen(props: Partial<Parameters<typeof UsersScreen>[0]> = {}) {
  return render(
    <UsersScreen
      orgSlug="acme"
      users={[ada, bea]}
      currentUserId="ada"
      canManage
      access={access}
      groupsByUser={{ bea: ["Sales Team"] }}
      loadDetails={loadDetails}
      inviteAction={vi.fn()}
      onChangeRole={vi.fn()}
      onRemove={vi.fn()}
      {...props}
    />,
  );
}

test("the two names stay apart for a viewer who reads the last name first", async () => {
  // Without the right to manage users nothing more than the list is loaded.
  const [first, last] = ["Ayşe Nur", "Yılmaz"];
  renderScreen({
    users: [{ ...bea, name: `${last} ${first}`, firstName: first, lastName: last }],
    canManage: false,
    access: undefined,
    loadDetails: async () => null,
  });
  const detail = within(await screen.findByRole("article", { name: /Yılmaz Ayşe Nur/ }));
  const value = (label: string) => detail.getByText(label).nextElementSibling?.textContent;
  expect(value("First Name")).toBe(first);
  expect(value("Last Name")).toBe(last);
});

test("the list shows tabs, status count, role and profile lines and the super admin pill", () => {
  renderScreen();
  const tabs = screen.getByRole("navigation", { name: "Users and groups" });
  expect(within(tabs).getByRole("link", { name: "Users" }).getAttribute("aria-current")).toBe(
    "page",
  );
  expect(within(tabs).getByRole("link", { name: "Groups" })).toBeTruthy();
  expect(within(tabs).getByRole("link", { name: "Activate Users" })).toBeTruthy();
  expect(screen.getByRole("button", { name: /User status/ }).textContent).toContain(
    "Active Users (2)",
  );
  const list = screen.getByRole("list", { name: "Users" });
  const items = within(list).getAllByRole("listitem");
  expect(items[0]?.textContent).toContain("CEO,");
  expect(items[0]?.textContent).toContain("Super Admin");
  expect(items[1]?.textContent).toContain("Manager, Standard");
  // The owner row has no selection checkbox.
  expect(screen.queryByRole("checkbox", { name: "Select Ada Admin" })).toBeNull();
  expect(screen.getByRole("checkbox", { name: "Select Bea Member" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "New User" })).toBeTruthy();
});

test("selecting a user shows the detail sections; search filters the list", async () => {
  const user = userEvent.setup();
  renderScreen();
  expect(screen.getByRole("article", { name: "User details: Ada Admin" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /Bea Member/ }));
  const detail = screen.getByRole("article", { name: "User details: Bea Member" });
  for (const title of [
    "User Information",
    "Address Information",
    "Audit Information",
    "Locale Information",
    "Groups",
  ]) {
    expect(within(detail).getByRole("heading", { name: title })).toBeTruthy();
  }
  expect(detail.textContent).toContain("Sales Team");
  await user.click(within(detail).getByRole("button", { name: /Hide details/ }));
  expect(within(detail).queryByRole("heading", { name: "Address Information" })).toBeNull();

  await user.type(screen.getByRole("searchbox", { name: "Search users" }), "bea");
  expect(within(screen.getByRole("list", { name: "Users" })).getAllByRole("listitem")).toHaveLength(
    1,
  );
});

test("a member sees no edit, invite or selection controls", () => {
  renderScreen({ canManage: false, access: undefined, currentUserId: "bea" });
  expect(screen.queryByRole("button", { name: "New User" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Edit user" })).toBeNull();
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByRole("link", { name: "Groups" })).toBeNull();
  expect(screen.getByText("You")).toBeTruthy();
});

test("edit mode changes the membership role once and removes through the confirm dialog", async () => {
  const user = userEvent.setup();
  const onChangeRole = vi.fn(
    async (_userId: string, _previous: ActionState, _formData: FormData) => ({
      status: "success" as const,
    }),
  );
  const onRemove = vi.fn(async () => ({ status: "success" as const }));
  renderScreen({ onChangeRole, onRemove });
  await user.click(screen.getByRole("button", { name: /Bea Member/ }));
  await user.click(screen.getByRole("button", { name: "Edit user" }));
  expect(screen.getByRole("button", { name: /Profile of Bea Member/ }).textContent).toContain(
    "Standard",
  );
  expect(screen.getByRole("button", { name: /Access role of Bea Member/ }).textContent).toContain(
    "Manager",
  );
  await user.click(screen.getByRole("button", { name: /Role for Bea Member/ }));
  await user.click(screen.getByRole("option", { name: "Admin" }));
  await waitFor(() => expect(onChangeRole).toHaveBeenCalledTimes(1));
  expect(onChangeRole.mock.calls[0]?.[2].get("role")).toBe("admin");

  await user.click(screen.getByRole("button", { name: "Remove Bea Member" }));
  await user.click(screen.getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(onRemove).toHaveBeenCalledTimes(1));
  expect(onRemove).toHaveBeenCalledWith("bea", { status: "idle" }, expect.any(FormData));
});

test("a failed role change shows one warning above the split view", async () => {
  const user = userEvent.setup();
  const onChangeRole = vi.fn(async () => ({
    status: "error" as const,
    message: "An organization must have an admin.",
  }));
  renderScreen({ onChangeRole });
  await user.click(screen.getByRole("button", { name: "Edit user" }));
  await user.click(screen.getByRole("button", { name: /Role for Ada Admin/ }));
  await user.click(screen.getByRole("option", { name: "Member" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("An organization must have an admin.");
});

test("renders the users page in Turkish", async () => {
  render(
    <LanguageProvider language="tr">
      <UsersScreen
        orgSlug="acme"
        users={[ada, bea]}
        currentUserId="ada"
        canManage
        access={access}
        groupsByUser={{}}
        loadDetails={loadDetails}
        inviteAction={vi.fn()}
        onChangeRole={vi.fn()}
        onRemove={vi.fn()}
      />
    </LanguageProvider>,
  );
  const tabs = screen.getByRole("navigation", { name: "Kullanıcılar ve gruplar" });
  expect(within(tabs).getByRole("link", { name: "Kullanıcıları Etkinleştir" })).toBeTruthy();
  expect(screen.getByText("Yeni Kullanıcı")).toBeTruthy();
  expect(screen.getByText("Kullanıcı Bilgisi")).toBeTruthy();
  expect(await screen.findByText("Türkçe")).toBeTruthy();
  for (const text of ["Türkiye", "DD.MM.YYYY", "123.456,789", "Export", "Soyadı, Hitap, Adı"])
    expect(screen.getByText(text)).toBeTruthy();
});

test("a password reset is offered for others, never for oneself, the owner or by a plain member", async () => {
  const user = userEvent.setup();
  const carl: UserRow = { ...bea, userId: "carl", name: "Carl Admin", email: "carl@example.test" };
  const onResetPassword = vi.fn();
  const reset = () => screen.queryByRole("button", { name: /^Reset password of/ });
  renderScreen({ users: [ada, bea, carl], currentUserId: "carl", onResetPassword });
  expect(reset()).toBeNull();
  await user.click(screen.getByRole("button", { name: /Ada Admin/ }));
  expect(reset()).toBeNull();
  await user.click(screen.getByRole("button", { name: /Bea Member/ }));
  expect(reset()).toBeTruthy();
  cleanup();

  renderScreen({ currentUserId: "ada", canManage: false, onResetPassword });
  await user.click(screen.getByRole("button", { name: /Bea Member/ }));
  expect(reset()).toBeNull();
});

test("a user manager is offered only what they may give, to whom they may give it", async () => {
  const user = userEvent.setup();
  const cem: UserRow = { ...bea, userId: "cem", name: "Cem Member" };
  renderScreen({
    users: [ada, bea, cem],
    currentUserId: "bea",
    access: {
      ...access,
      byUser: {
        ...access.byUser,
        cem: { profileId: "p-std", roleId: "r-mgr", isOwner: false },
      },
      grantable: { profileIds: ["p-std"], roleIds: ["r-mgr"], userIds: ["cem"] },
    },
    onResetPassword: vi.fn(),
  });
  // Neither one's own rights nor those of a person with more rights are changed from here.
  for (const name of [/Ada Admin/, /Bea Member/]) {
    await user.click(screen.getByRole("button", { name }));
    expect(screen.queryByRole("button", { name: "Edit user" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Reset password/ })).toBeNull();
  }
  await user.click(screen.getByRole("button", { name: /Cem Member/ }));
  expect(screen.getByRole("button", { name: /Reset password/ })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Edit user" }));
  for (const [picker, offered] of [
    [/Role for Cem Member/, ["Member"]],
    [/Profile of Cem Member/, ["Standard"]],
    [/Access role of Cem Member/, ["Manager"]],
  ] as const) {
    await user.click(screen.getByRole("button", { name: picker }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(
      offered,
    );
    await user.keyboard("{Escape}");
  }
});

test("offers the manager of today for the reports of a removed user", async () => {
  const user = userEvent.setup();
  const cem: UserRow = { ...bea, userId: "cem", name: "Cem Member" };
  const managed = (reportsTo: string | null): UserAccessInfo => ({
    ...access,
    reporting: true,
    byUser: {
      ...access.byUser,
      bea: { profileId: "p-std", roleId: "r-mgr", isOwner: false, reportsTo },
      cem: { profileId: "p-std", roleId: "r-mgr", isOwner: false, reportsTo: "bea" },
    },
  });
  const props = {
    ...{ orgSlug: "acme", users: [ada, bea, cem], currentUserId: "ada", canManage: true },
    ...{ groupsByUser: {}, loadDetails, inviteAction: vi.fn(), onChangeRole: vi.fn() },
    onRemove: vi.fn(),
  };
  const view = render(<UsersScreen {...props} access={managed(null)} />);
  await user.click(screen.getByRole("button", { name: /Bea Member/ }));
  await user.click(screen.getByRole("button", { name: "Edit user" }));
  // The page is read again after another manager was chosen.
  view.rerender(<UsersScreen {...props} access={managed("ada")} />);
  await user.click(screen.getByRole("button", { name: "Remove Bea Member" }));
  expect(screen.getByRole("combobox", { name: /1 person reports to this user/ })).toHaveProperty(
    "value",
    "ada",
  );
});

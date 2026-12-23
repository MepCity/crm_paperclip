import type { SecurityPolicy } from "@crm/core/security/model";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { SecurityPoliciesScreen } from "./security-policies-screen";

const actions = vi.hoisted(() => ({
  savePolicyAction: vi.fn(),
  saveDefaultPolicyAction: vi.fn(),
  deletePolicyAction: vi.fn(),
  orderPoliciesAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/",
}));
vi.mock("./actions", () => actions);
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const policy = (id: string, position: number | null, rest: Partial<SecurityPolicy> = {}) =>
  ({
    ...{ id, name: `Policy ${id}`, description: "", position, assignees: [], rules: {} },
    ...{ updatedAt: "2026-12-01T10:00:00.000Z", updatedByName: "Ada" },
    ...rest,
  }) satisfies SecurityPolicy;
const choices = {
  user: [{ id: "u1", name: "Bea" }],
  role: [{ id: "r1", name: "Sales" }],
  role_and_subordinates: [{ id: "r1", name: "Sales" }],
  group: [],
};
const show = (policies: SecurityPolicy[] = [], address: string | null = "192.0.2.7") =>
  render(<SecurityPoliciesScreen {...{ orgSlug: "acme", policies, address, choices }} />);
const part = (name: string) => screen.getByRole("switch", { name: `${name}: Set in this policy` });

test("lists the policies in their order with the default one last, and moves them", async () => {
  actions.orderPoliciesAction.mockResolvedValue({ status: "success" });
  show([
    policy("a", 1, { assignees: [{ kind: "role", id: "r1" }] }),
    policy("b", 2, { assignees: [{ kind: "user", id: "gone" }] }),
    policy("d", null, { rules: { addresses: ["192.0.2.7"], session: { idleMinutes: 30 } } }),
  ]);
  const rows = screen.getAllByRole("row").slice(1);
  expect(rows.map((row) => row.textContent)).toEqual([
    expect.stringContaining("Role: Sales"),
    expect.stringContaining("No longer exists"),
    expect.stringContaining("Default policy"),
  ]);
  expect(rows[2]?.textContent).toContain("30 minutes");
  await userEvent.click(screen.getByRole("button", { name: "Move Policy b up" }));
  expect(actions.orderPoliciesAction).toHaveBeenCalledWith("acme", ["b", "a"]);
});

test("sends only the parts that are set", async () => {
  actions.savePolicyAction.mockResolvedValue({ status: "success" });
  show();
  await userEvent.click(screen.getByRole("button", { name: "New Policy" }));
  await userEvent.type(screen.getByLabelText("Policy name *"), "Sales");
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Kind" }), "role");
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Add" }), "r1");
  await userEvent.click(part("Password"));
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Strength" }), "strict");
  await userEvent.click(part("Sessions"));
  const idle = screen.getByLabelText(/Signed out after/);
  await userEvent.type(idle, "2");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  // Both the field and the list under the form name the limit.
  const alerts = screen.getAllByRole("alert").map((alert) => alert.textContent);
  expect(alerts).toHaveLength(2);
  for (const alert of alerts) expect(alert).toContain("5");
  expect(actions.savePolicyAction).not.toHaveBeenCalled();
  await userEvent.type(idle, "0");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(actions.savePolicyAction).toHaveBeenCalledWith("acme", null, {
    name: "Sales",
    description: "",
    assignees: [{ kind: "role", id: "r1" }],
    rules: {
      password: {
        minLength: 14,
        mixedCase: true,
        digits: 1,
        specials: 1,
        maxAgeDays: 0,
        history: 0,
      },
      session: { idleMinutes: 20 },
    },
  });
});

test("names a wrong address, offers the own one, and keeps the page after a refusal", async () => {
  actions.saveDefaultPolicyAction.mockResolvedValue({
    status: "error",
    message: "This would lock you out.",
  });
  show();
  await userEvent.click(screen.getByRole("button", { name: "Edit Default policy" }));
  await userEvent.click(part("Allowed addresses"));
  await userEvent.type(screen.getByLabelText("One entry per line"), "office");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByText(/office/, { selector: "li" })).toBeTruthy();
  await userEvent.clear(screen.getByLabelText("One entry per line"));
  await userEvent.click(screen.getByRole("button", { name: "Add my address" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(actions.saveDefaultPolicyAction).toHaveBeenCalledWith("acme", {
    addresses: ["192.0.2.7"],
  });
  expect(await screen.findByText("This would lock you out.")).toBeTruthy();
});

test("says so when the server does not know the address, and deletes only after asking", async () => {
  actions.deletePolicyAction.mockResolvedValue({ status: "success" });
  render(
    <LanguageProvider language="tr">
      <SecurityPoliciesScreen
        {...{ orgSlug: "acme", policies: [policy("a", 1)], address: null, choices }}
      />
    </LanguageProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Policy a ilkesini sil" }));
  const dialog = screen.getByRole("alertdialog");
  expect(actions.deletePolicyAction).not.toHaveBeenCalled();
  await userEvent.click(within(dialog).getByRole("button", { name: "Sil" }));
  expect(actions.deletePolicyAction).toHaveBeenCalledWith("acme", "a");
  await userEvent.click(screen.getByRole("button", { name: "Policy a ilkesini düzenle" }));
  await userEvent.click(
    screen.getByRole("switch", { name: "İzin verilen adresler: Bu ilkede belirle" }),
  );
  expect(screen.getByText(/TRUST_PROXY/)).toBeTruthy();
});

import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { AppMenu } from "./app-menu";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const actions = vi.hoisted(() => ({
  listInstalledApps: vi.fn(),
  installAppAction: vi.fn(),
  removeAppAction: vi.fn(),
}));
vi.mock("./app-actions", () => actions);

const prm = { id: "prm" as const, href: "/crm/acme/tab/PartnerCompanies/list" };
const mount = (props: Partial<Parameters<typeof AppMenu>[0]> = {}) =>
  render(
    <AppMenu orgSlug="acme" current="crm" apps={[]} installed={[]} isAdministrator {...props} />,
  );
const open = async (name = "App menu: Arslanlı CRM") => {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name }));
  return user;
};

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

test("offers an administrator the apps that are not installed, in the order of the reference", async () => {
  mount();
  await open();
  expect(screen.getByRole("menuitemradio", { name: "CRM" }).ariaChecked).toBe("true");
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "ABM",
    "VoC",
    "Incentives",
    "PRM",
    "Manage Apps",
  ]);
  expect(screen.getByText("Ready to install")).toBeTruthy();
});

test("shows the voice of the customer as not available", async () => {
  mount();
  const user = await open();
  await user.click(screen.getByRole("menuitem", { name: "VoC" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(actions.installAppAction).not.toHaveBeenCalled();
});

test("installs an app only after the question, and keeps the window open on an error", async () => {
  actions.installAppAction.mockResolvedValueOnce({ status: "error", message: "Not now." });
  actions.installAppAction.mockResolvedValueOnce({ status: "success" });
  mount();
  const user = await open();
  await user.click(screen.getByRole("menuitem", { name: "PRM" }));
  const dialog = await screen.findByRole("alertdialog", { name: "Install PRM" });
  expect(actions.installAppAction).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole("button", { name: "Install" }));
  expect((await within(dialog).findByRole("alert")).textContent).toBe("Not now.");
  await user.click(within(dialog).getByRole("button", { name: "Install" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(actions.installAppAction).toHaveBeenLastCalledWith("acme", "prm");
  expect(router.refresh).toHaveBeenCalledOnce();
});

test("changes between the CRM and an installed app; others are offered nothing to install", async () => {
  mount({ apps: [prm], installed: ["prm"], current: "prm", isAdministrator: false });
  const user = await open("App menu: PRM");
  expect(screen.getByRole("menuitemradio", { name: "PRM" }).ariaChecked).toBe("true");
  expect(screen.queryAllByRole("menuitem")).toEqual([]);
  await user.click(screen.getByRole("menuitemradio", { name: "CRM" }));
  expect(router.push).toHaveBeenLastCalledWith("/crm/acme");
  await open("App menu: PRM");
  await user.click(screen.getByRole("menuitemradio", { name: "PRM" }));
  expect(router.push).toHaveBeenLastCalledWith(prm.href);
});

test("loads the page anew when it is the one that was not found before the app was there", async () => {
  const reload = vi.fn();
  vi.stubGlobal("location", { pathname: prm.href, reload });
  mount({ apps: [prm], installed: ["prm"], current: "crm", isAdministrator: true });
  router.push.mockClear();
  const user = await open("App menu: Arslanlı CRM");
  await user.click(screen.getByRole("menuitemradio", { name: "PRM" }));
  vi.unstubAllGlobals();
  expect(reload).toHaveBeenCalledOnce();
  expect(router.push).not.toHaveBeenCalled();
});

test("lists who added each app and removes one after the question", async () => {
  actions.listInstalledApps.mockResolvedValueOnce([{ id: "prm", by: "Ada" }]);
  actions.listInstalledApps.mockResolvedValueOnce([]);
  actions.removeAppAction.mockResolvedValueOnce({ status: "success" });
  mount({ apps: [prm], installed: ["prm"] });
  const user = await open();
  await user.click(screen.getByRole("menuitem", { name: "Manage Apps" }));
  const row = await screen.findByRole("row", { name: /^PRM Ada/ });
  await user.click(within(row).getByRole("button", { name: "Remove PRM" }));
  const question = await screen.findByRole("alertdialog", { name: "Remove PRM" });
  expect(question.textContent).toContain("not deleted");
  await user.click(within(question).getByRole("button", { name: "Remove" }));
  expect(await screen.findByText("No App Available")).toBeTruthy();
  expect(actions.removeAppAction).toHaveBeenCalledWith("acme", "prm");
});

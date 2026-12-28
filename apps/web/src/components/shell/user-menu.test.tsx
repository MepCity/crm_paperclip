import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DisplayProvider } from "@/components/display/display-provider";
import { STANDARD } from "@/lib/display/model";
import { render } from "@/test/render";
import { type ShellUser, UserMenu } from "./user-menu";

const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/crm/acme",
  useRouter: () => router,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

beforeEach(() => {
  router.push.mockReset();
  router.replace.mockReset();
  router.refresh.mockReset();
});

const defaultUser: ShellUser = {
  id: "user-1",
  name: "Ada Lovelace",
  email: "ada@example.test",
};

test("button User menu shows uppercase initials for two words, and ? for blank names", () => {
  const { rerender } = render(<UserMenu user={defaultUser} />);
  expect(screen.getByRole("button", { name: "User menu" }).textContent).toBe("AL");

  rerender(<UserMenu user={{ id: "user-2", name: "grace hopper", email: "grace@example.test" }} />);
  expect(screen.getByRole("button", { name: "User menu" }).textContent).toBe("GH");

  rerender(<UserMenu user={{ id: "user-3", name: "", email: "blank@example.test" }} />);
  expect(screen.getByRole("button", { name: "User menu" }).textContent).toBe("?");

  rerender(<UserMenu user={{ id: "user-4", name: "   ", email: "spaces@example.test" }} />);
  expect(screen.getByRole("button", { name: "User menu" }).textContent).toBe("?");
});

test("opening the menu shows the user name, email, and a Sign out item", async () => {
  const user = userEvent.setup();
  render(<UserMenu user={defaultUser} />);

  await user.click(screen.getByRole("button", { name: "User menu" }));

  expect(screen.getByText("Ada Lovelace")).toBeTruthy();
  expect(screen.getByText("ada@example.test")).toBeTruthy();
  expect(screen.getByRole("menuitem", { name: "Sign out" })).toBeTruthy();
});

test("the menu changes the look, stays open meanwhile and leads to the person's own pages", async () => {
  vi.stubGlobal("fetch", async () => Response.json(STANDARD));
  const user = userEvent.setup();
  render(
    <DisplayProvider
      userId="user-1"
      initial={STANDARD}
      words={{ on: "On", off: "Off", required: "Required" }}
    >
      <UserMenu user={defaultUser} orgSlug="acme" />
    </DisplayProvider>,
  );
  await user.click(screen.getByRole("button", { name: "User menu" }));
  expect(screen.getByRole("menuitemradio", { name: "Day" }).ariaChecked).toBe("true");
  await user.click(screen.getByRole("menuitemradio", { name: "Night" }));
  await user.click(screen.getByRole("menuitemradio", { name: "Teal" }));
  await user.click(screen.getByRole("menuitemradio", { name: "Lite" }));
  expect(document.documentElement.dataset).toMatchObject({
    mode: "night",
    themeColor: "teal",
    menu: "lite",
  });
  expect(screen.getByRole("menuitem", { name: "Accessibility" }).getAttribute("href")).toBe(
    "/crm/acme/settings/accessibility",
  );
  vi.unstubAllGlobals();
});

test("signing out with ok: true redirects to /sign-in and refreshes", async () => {
  const user = userEvent.setup();
  const onSignOut = vi.fn(async () => ({ ok: true as const }));

  render(<UserMenu user={defaultUser} onSignOut={onSignOut} />);

  await user.click(screen.getByRole("button", { name: "User menu" }));
  await user.click(screen.getByRole("menuitem", { name: "Sign out" }));

  await waitFor(() => expect(onSignOut).toHaveBeenCalledTimes(1));
  expect(router.replace).toHaveBeenCalledWith("/sign-in");
  expect(router.refresh).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("alert")).toBeNull();
});

test("signing out with ok: false displays the returned error message and does not redirect", async () => {
  const user = userEvent.setup();
  const onSignOut = vi.fn(async () => ({
    ok: false as const,
    message: "Invalid session token.",
  }));

  render(<UserMenu user={defaultUser} onSignOut={onSignOut} />);

  await user.click(screen.getByRole("button", { name: "User menu" }));
  await user.click(screen.getByRole("menuitem", { name: "Sign out" }));

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Invalid session token.");
  expect(router.replace).not.toHaveBeenCalled();
  expect(router.refresh).not.toHaveBeenCalled();
});

test("signing out when onSignOut throws displays a generic error message and does not redirect", async () => {
  const user = userEvent.setup();
  const onSignOut = vi.fn(async () => {
    throw new Error("Network crash");
  });

  render(<UserMenu user={defaultUser} onSignOut={onSignOut} />);

  await user.click(screen.getByRole("button", { name: "User menu" }));
  await user.click(screen.getByRole("menuitem", { name: "Sign out" }));

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Sign out failed. Please try again.");
  expect(router.replace).not.toHaveBeenCalled();
  expect(router.refresh).not.toHaveBeenCalled();
});

test("changes to another organization and opens the settings of this one", async () => {
  const user = userEvent.setup();
  const organizations = [
    { name: "Acme Corp", slug: "acme" },
    { name: "Create team", slug: "create" },
  ];
  render(<UserMenu user={defaultUser} orgSlug="acme" organizations={organizations} />);
  const open = async () => {
    await user.click(screen.getByRole("button", { name: "User menu" }));
    await user.click(screen.getByRole("menuitem", { name: "Organization: Acme Corp" }));
  };
  await open();
  const row = (name: string) => screen.getByRole("menuitemradio", { name: new RegExp(`^${name}`) });
  expect(row("Acme Corp").getAttribute("aria-checked")).toBe("true");
  expect(row("Create team").getAttribute("aria-checked")).toBe("false");
  await user.click(row("Create team"));
  expect(router.push).toHaveBeenLastCalledWith("/crm/create");
  await open();
  await user.click(screen.getByRole("menuitem", { name: "Manage Organization" }));
  expect(router.push).toHaveBeenLastCalledWith("/crm/acme/settings/company-details");
});

test("the profile panel closes from its close button and returns focus", async () => {
  const user = userEvent.setup();
  render(<UserMenu user={defaultUser} />);
  const trigger = screen.getByRole("button", { name: "User menu" });
  await user.click(trigger);
  const close = screen.getByRole("button", { name: "Close" });
  await user.click(close);
  expect(screen.queryByRole("dialog", { name: "User menu" })).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

test("Escape returns focus to the user menu trigger during the profile panel's exit", async () => {
  const user = userEvent.setup();
  render(
    <UserMenu user={defaultUser} orgSlug="acme" organizations={[{ name: "Acme", slug: "acme" }]} />,
  );
  const trigger = screen.getByRole("button", { name: "User menu" });
  await user.tab();
  expect(document.activeElement).toBe(trigger);
  await user.keyboard("{Enter}");
  const dialog = await screen.findByRole("dialog", { name: "User menu" });
  expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Organization: Acme" }));
  let finish = () => {};
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  Object.defineProperty(dialog.parentElement, "getAnimations", {
    value: () => [{ finished }],
  });

  await user.keyboard("{Escape}");
  expect(dialog.isConnected).toBe(true);
  expect(screen.queryByRole("dialog", { name: "User menu" })).toBeNull();
  expect(document.activeElement).toBe(trigger);
  await act(async () => finish());
});

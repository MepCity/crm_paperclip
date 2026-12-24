import { NotFoundError, RecordDeletedError } from "@crm/core/errors";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type ClientPermissions, PermissionsProvider } from "@/lib/access";
import { render } from "@/test/render";
import { NotFoundMessage, RecordNotFoundMessage } from "./not-found-message";

const navigation = vi.hoisted(() => ({ pathname: null as string | null }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  usePathname: () => navigation.pathname,
}));

beforeEach(() => {
  navigation.pathname = null;
});
afterEach(cleanup);

test("NotFoundMessage is the single not-found body sentence", () => {
  render(<NotFoundMessage />);
  expect(screen.getByText("The requested page could not be found.").className).toBe("text-md");
  expect(screen.queryByRole("link")).toBeNull();
});

test.each([
  ["/crm/demo/tab/Accounts/999", "Go to Accounts", "/crm/demo/tab/Accounts/list"],
  ["/crm/demo/tab/Meetings/999/edit", "Go to Meetings", "/crm/demo/tab/Meetings/list"],
  ["/crm/demo/tab/Deals/custom-view/nope/list", "Go to Deals", "/crm/demo/tab/Deals/list"],
])("%s offers the list of its module", (pathname, name, href) => {
  navigation.pathname = pathname;
  render(<NotFoundMessage />);
  expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(href);
});

test.each(["/crm/demo/tab/Unknown/1", "/crm/demo/nowhere", "/crm/demo/tab/Accounts/list"])(
  "%s has no list to go back to",
  (pathname) => {
    navigation.pathname = pathname;
    render(<NotFoundMessage />);
    expect(screen.queryByRole("link")).toBeNull();
  },
);

test("a module of an app that is not installed has no list to go back to", () => {
  navigation.pathname = "/crm/demo/tab/Projects/999";
  const open = (closedApps: string[]) =>
    render(
      <PermissionsProvider
        permissions={{ modules: {}, closedApps } as unknown as ClientPermissions}
      >
        <NotFoundMessage />
      </PermissionsProvider>,
    );
  open([]);
  expect(screen.getByRole("link", { name: "Go to Projects" })).toBeTruthy();
  cleanup();
  open(["projects"]);
  expect(screen.queryByRole("link")).toBeNull();
});

test("a deleted record leads to the Recycle Bin", () => {
  navigation.pathname = "/crm/demo/tab/Accounts/999";
  render(<RecordNotFoundMessage error={new RecordDeletedError(true)} />);
  expect(screen.getByText("This action cannot be performed.")).toBeTruthy();
  expect(screen.getByText(/has been deleted.*restore it from the Recycle Bin/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Go to the Recycle Bin" }).getAttribute("href")).toBe(
    "/crm/demo/settings/recycle-bin",
  );
});

test("someone who cannot restore it is sent to an administrator, without the link", () => {
  navigation.pathname = "/crm/demo/tab/Accounts/999";
  render(<RecordNotFoundMessage error={new RecordDeletedError(false)} />);
  expect(screen.getByText(/An administrator can restore it/)).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Go to the Recycle Bin" })).toBeNull();
});

test("any other missing record stays a plain not-found", () => {
  render(<RecordNotFoundMessage error={new NotFoundError()} />);
  expect(screen.getByText("The requested page could not be found.")).toBeTruthy();
  expect(screen.queryByText(/deleted/)).toBeNull();
});

import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { NotFoundMessage } from "./not-found-message";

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

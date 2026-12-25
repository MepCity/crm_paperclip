import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, Suspense } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { ScreensOf } from "./module-pages";
import { orTryAgain, usePageDefinition } from "./page-definition";
import { RecordPage } from "./record-pages";
import { getModuleScreens, resolveModuleScreenByApiName } from "./registry";
import type { ModuleScreenDefinition } from "./types";

vi.mock("@/components/records/detail/record-detail-screen", () => ({
  RecordDetailScreen: ({ definition }: { definition: ModuleScreenDefinition }) => (
    <p>shared page of {definition.apiName}</p>
  ),
}));
for (const [path, name] of [
  ["./leads/lead-record-screen", "LeadRecordScreen"],
  ["./contacts/contact-record-screen", "ContactRecordScreen"],
  ["./accounts/account-record-screen", "AccountRecordScreen"],
  ["./deals/deal-record-screen", "DealRecordScreen"],
  ["./campaigns/campaign-record-screen", "CampaignRecordScreen"],
] as const)
  vi.doMock(path, () => ({
    [name]: ({ definition }: { definition: ModuleScreenDefinition }) => (
      <p>own page of {definition.apiName}</p>
    ),
  }));

afterEach(cleanup);

/** The definition the page of a module gets, as one text: functions are compared by their code. */
const asText = (definition?: ModuleScreenDefinition) =>
  JSON.stringify(definition, (_key, value) =>
    typeof value === "function" ? String(value) : value,
  );
const modules = [...getModuleScreens().map(({ apiName }) => apiName), "CustomModule1"];

test("the page of every registered module gets the definition of that module", async () => {
  for (const module of modules) {
    let given: ModuleScreenDefinition | undefined;
    const Page = () => {
      given = usePageDefinition();
      return null;
    };
    render(
      <ScreensOf module={module}>
        <Page />
      </ScreensOf>,
    );
    await waitFor(() => expect(given?.apiName).toBe(module));
    expect(asText(given)).toBe(asText(resolveModuleScreenByApiName(module)));
    cleanup();
  }
});

test("ahead of its time a page is only fetched, not drawn", async () => {
  const drawn = vi.fn(() => null);
  const load = vi.fn(async () => drawn);
  const Page = await orTryAgain<{ children?: ReactNode }>(load);
  const { container, rerender } = render(<Page ahead />);
  expect(load).toHaveBeenCalledOnce();
  expect(drawn).not.toHaveBeenCalled();
  rerender(<Page />);
  expect(drawn).toHaveBeenCalled();
  expect(container.innerHTML).toBe("");
});

test("a page whose code did not come ahead of its time says so only when it opens", async () => {
  const Page = await orTryAgain(async () => {
    throw new Error("offline");
  });
  const { rerender } = render(<Page ahead />);
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  rerender(<Page />);
  expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
});

test("a module without screens is refused", () => {
  expect(() => ScreensOf({ module: "Unknown", children: null })).toThrow("Unknown");
});

test("five modules have a record page of their own, the others the shared one", async () => {
  const own = ["Leads", "Contacts", "Accounts", "Deals", "Campaigns"];
  for (const module of modules) {
    render(<RecordPage module={module} orgSlug="org" recordId="1" />);
    const page = `${own.includes(module) ? "own" : "shared"} page of ${module}`;
    expect(await screen.findByText(page)).toBeTruthy();
    cleanup();
  }
});

test("page code that did not come is asked for again, and once more when the person says so", async () => {
  let down = true;
  const load = vi.fn(async () => {
    if (down) throw new Error("offline");
    return () => <p>the page</p>;
  });
  const Page = await orTryAgain(load);
  render(
    <Suspense>
      <Page />
    </Suspense>,
  );
  const retry = await screen.findByRole("button", { name: "Try again" });
  expect(load).toHaveBeenCalledTimes(2);
  down = false;
  await act(async () => fireEvent.click(retry));
  expect(await screen.findByText("the page")).toBeTruthy();
});

test("closing the message about missing page code goes back", async () => {
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  const Page = await orTryAgain(async () => {
    throw new Error("offline");
  });
  render(<Page />);
  fireEvent.click(await screen.findByRole("button", { name: "Close" }));
  expect(back).toHaveBeenCalledOnce();
});

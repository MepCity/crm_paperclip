import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { apiKeys } from "@/lib/api/client/query-keys";

vi.mock("next/navigation", () => ({ useParams: () => ({ moduleTab: "Contacts" }) }));
vi.mock("@/lib/api/client/provider", async (original) => ({
  ...(await original<object>()),
  useOptionalOrgSlug: () => "org",
}));

const asked: string[] = [];
const files = {
  "./contacts/record-page": "record page of contacts",
  "./contacts/definition": "screens of contacts",
  "./accounts/record-page": "record page of accounts",
  "./accounts/definition": "screens of accounts",
  "./quotes/definition": "screens of quotes",
  "./module-record-detail": "shared record page",
  "./pages/form": "form",
  "./pages/list": "list",
};

const next = ["form", "list", "record page of contacts", "screens of contacts"];
let client: QueryClient;
let codeOf: typeof import("./late-pages").codeOf;
let PagesAhead: typeof import("./late-pages").PagesAhead;
const show = (children?: ReactNode) =>
  render(
    <QueryClientProvider client={client}>
      <PagesAhead />
      {children}
    </QueryClientProvider>,
  );
/** What was fetched, in the order of the alphabet, once nothing more comes. */
const all = async () => {
  vi.useRealTimers();
  let count = -1;
  while (count !== asked.length) {
    count = asked.length;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return [...asked].sort();
};

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  asked.length = 0;
  // Mocked again for each test: a file that came once would not be asked for a second time.
  for (const [path, name] of Object.entries(files))
    vi.doMock(path, () => {
      asked.push(name);
      return {};
    });
  client = new QueryClient();
  // Anew each time: code that came once is not asked for again.
  ({ codeOf, PagesAhead } = await import("./late-pages"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("the pages people open next are fetched once the page has its data", async () => {
  let answer = (_: string) => {};
  client
    .prefetchQuery({
      queryKey: ["records"],
      queryFn: () => new Promise<string>((resolve) => (answer = resolve)),
    })
    .catch(() => {});
  show();
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(asked).toEqual([]);
  await act(async () => {
    answer("rows");
    await vi.advanceTimersByTimeAsync(400);
  });
  expect(await all()).toEqual(next);
});

test("a page that never stops asking does not hold them back for ever", async () => {
  client.prefetchQuery({ queryKey: ["records"], queryFn: () => new Promise(() => {}) });
  show();
  await act(() => vi.advanceTimersByTimeAsync(1400));
  expect(asked).toEqual([]);
  await act(() => vi.advanceTimersByTimeAsync(200));
  vi.useRealTimers();
  await vi.waitFor(() => expect(asked).toContain("record page of contacts"));
});

test("the quiet before the first request is not taken for a page that is ready", async () => {
  show();
  await act(() => vi.advanceTimersByTimeAsync(1400));
  expect(asked).toEqual([]);
  await act(() => vi.advanceTimersByTimeAsync(200));
  vi.useRealTimers();
  await vi.waitFor(() => expect(asked).toContain("record page of contacts"));
});

test("a hydrated list starts warming its module without waiting for a browser read", async () => {
  const queryKey = apiKeys.list("org", "Contacts", {
    viewId: "all-contacts",
    page: 1,
    perPage: 30,
  });
  client.setQueryData(queryKey, { records: [] });
  const browserRead = vi.fn(async () => ({ records: [] }));
  function List() {
    useQuery({ queryKey, queryFn: browserRead, staleTime: Number.POSITIVE_INFINITY });
    return null;
  }
  show(<List />);
  await act(() => vi.advanceTimersByTimeAsync(400));
  expect(await all()).toEqual(next);
  expect(browserRead).not.toHaveBeenCalled();
});

test.each([
  ["saves data", { saveData: true }],
  ["has a very slow connection", { effectiveType: "slow-2g" }],
])("nothing is fetched ahead for who %s", async (_, connection) => {
  vi.stubGlobal("navigator", { connection });
  show(<a href="/crm/org/tab/Accounts/7">Acme</a>);
  fireEvent.pointerOver(screen.getByText("Acme"));
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(await all()).toEqual([]);
});

test("nothing is fetched ahead once the page is left", async () => {
  show().unmount();
  await vi.advanceTimersByTimeAsync(5000);
  expect(await all()).toEqual([]);
});

test.each(["pointerOver", "focusIn"] as const)(
  "%s on a link fetches the page of its module at once",
  async (sign) => {
    show(
      <a href="/crm/org/tab/Accounts/7">
        <b>Acme</b>
      </a>,
    );
    fireEvent[sign](screen.getByText("Acme"));
    fireEvent[sign](screen.getByText("Acme"));
    expect(await all()).toEqual(["record page of accounts", "screens of accounts"]);
  },
);

test.each([
  ["/crm/org/tab/Accounts/7", ["screens Accounts", "record Accounts"]],
  ["/crm/org/tab/Meetings/7", ["screens Events", "record Events"]],
  ["/crm/org/tab/CustomModule1/7", ["screens CustomModule1", "record CustomModule1"]],
  ["/crm/org/tab/Accounts/7/edit", ["screens Accounts", "form"]],
  ["/crm/org/tab/Accounts/7/clone?a=1", ["screens Accounts", "form"]],
  ["/crm/org/tab/Accounts/create?a=1", ["screens Accounts", "form"]],
  ["/crm/org/tab/Accounts", ["screens Accounts", "list"]],
  ["/crm/org/tab/Accounts/list?page=2", ["screens Accounts", "list"]],
  ["/crm/org/tab/Accounts/custom-view/all/list", ["screens Accounts", "list"]],
  ["/crm/org/tab/Accounts/7/print", []],
  ["/crm/org/tab/Accounts/import", []],
  ["/crm/org/tab/Reports", []],
  ["/crm/org/settings", []],
  ["https://example.test/crm/org/tab/Accounts/7", []],
])("a link to %s needs %j", (href, wanted) => {
  expect(codeOf(href)).toEqual(wanted);
});

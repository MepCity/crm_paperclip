import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PortalModuleListPage from "@/app/portal/[slug]/[module]/page";
import { LanguageProvider } from "@/i18n/client-provider";
import { PortalContext } from "./portal-context";
import type { PortalSessionInfo } from "./types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({ slug: "customer-portal", module: "Cases" }),
  usePathname: () => "/portal/customer-portal/Cases",
}));
const fetchPortalRecords = vi.fn();
vi.mock("./portal-client", async (original) => ({
  ...(await original<typeof import("./portal-client")>()),
  fetchPortalRecords: (...args: unknown[]) => fetchPortalRecords(...args),
}));

const session: PortalSessionInfo = {
  user: { email: "a@example.com", name: "Alex", userTypeId: "ut", recordId: "c1" },
  portal: { id: "p", name: "Acme Portal", slug: "customer-portal" },
  userType: {
    id: "ut",
    name: "Client",
    modules: {
      Cases: {
        enabled: true,
        scope: "contact",
        actions: { view: true, edit: false, create: false },
        fields: [{ apiName: "Subject" }],
      },
    } as never,
  },
};

type Query = { search?: string; sort_by?: string; sort_order?: "asc" | "desc" };

function answer(subject: string, query: Query) {
  return {
    data: [{ id: subject, fields: { Subject: subject } }],
    info: {
      page: 1,
      per_page: 20,
      more_records: false,
      sort_by: query.sort_by ?? "id",
      sort_order: query.sort_order ?? "desc",
    },
  };
}

function renderList() {
  return render(
    <LanguageProvider language="en">
      <PortalContext.Provider
        value={{
          slug: "customer-portal",
          session,
          loading: false,
          refresh: vi.fn(),
          logout: vi.fn(),
        }}
      >
        <PortalModuleListPage />
      </PortalContext.Provider>
    </LanguageProvider>,
  );
}

afterEach(() => {
  cleanup();
  fetchPortalRecords.mockReset();
});

describe("portal record list requests", () => {
  it("sends one request per search and per sort", async () => {
    fetchPortalRecords.mockImplementation(async (_s, _m, query: Query) =>
      answer(`row-${query.search ?? ""}-${query.sort_order ?? ""}`, query),
    );
    renderList();
    await waitFor(() => expect(fetchPortalRecords).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByTestId("portal-search-input"), { target: { value: "printer" } });
    fireEvent.submit(screen.getByTestId("portal-search-input").closest("form") as HTMLFormElement);
    await screen.findByText("row-printer-desc");
    fireEvent.click(screen.getByTestId("portal-col-header-Subject"));
    await screen.findByText("row-printer-asc");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(fetchPortalRecords).toHaveBeenCalledTimes(3);
    expect(fetchPortalRecords.mock.calls[2]?.[2]).toMatchObject({
      search: "printer",
      sort_by: "Subject",
      sort_order: "asc",
    });
  });

  it("keeps the newest answer when an older one arrives later", async () => {
    const pending: Array<{ query: Query; resolve: (value: unknown) => void }> = [];
    fetchPortalRecords.mockImplementation(
      (_s, _m, query: Query) =>
        new Promise((resolve) => {
          pending.push({ query, resolve });
        }),
    );
    renderList();
    await waitFor(() => expect(pending).toHaveLength(1));
    await act(async () => pending[0]?.resolve(answer("first", pending[0].query)));
    await screen.findByText("first");
    const box = screen.getByTestId("portal-search-input");
    fireEvent.change(box, { target: { value: "old" } });
    fireEvent.submit(box.closest("form") as HTMLFormElement);
    fireEvent.change(box, { target: { value: "new" } });
    fireEvent.submit(box.closest("form") as HTMLFormElement);
    await waitFor(() => expect(pending.length).toBeGreaterThanOrEqual(3));
    const newest = pending.at(-1);
    const older = pending.find((entry) => entry.query.search === "old");
    await act(async () => newest?.resolve(answer("new-answer", newest.query)));
    await act(async () => older?.resolve(answer("old-answer", older.query)));
    expect(await screen.findByText("new-answer")).toBeTruthy();
    expect(screen.queryByText("old-answer")).toBeNull();
    expect(screen.queryByText(/loading/i)).toBeNull();
  });
});

import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { RecordPageFrame } from "./record-page-frame";
import {
  RelatedCountsProvider,
  RelatedListIdProvider,
  useReportListedCount,
  useReportRelatedCount,
} from "./related-counts";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

function Body({ count }: { count?: number }) {
  useReportRelatedCount(count);
  return null;
}
function PagedBody({ page, rows, more = false }: { page: number; rows: number; more?: boolean }) {
  useReportListedCount(page, { data: { records: Array(rows).fill({}), moreRecords: more } });
  return null;
}

function page(cards: Record<string, React.ReactNode>) {
  return (
    <RelatedCountsProvider>
      <RecordPageFrame
        header={<h1>Sample record</h1>}
        relatedListLabel="Related lists"
        relatedEntries={Object.keys(cards).map((id) => ({
          id,
          label: `List ${id}`,
          targetId: `target-${id}`,
          railAction: { id: "add", label: "Add", onAction: vi.fn() },
        }))}
        tabsLabel="Tabs"
        tabs={[
          {
            id: "overview",
            label: "Overview",
            content: Object.entries(cards).map(([id, card]) => (
              <RelatedListIdProvider key={id} value={id}>
                {card}
              </RelatedListIdProvider>
            )),
          },
        ]}
        selectedTabId="overview"
        onTabChange={() => {}}
        scrollTopLabel="Back to top"
      />
    </RelatedCountsProvider>
  );
}
const countOf = (id: string) =>
  screen
    .getByRole("link", { name: `List ${id}` })
    .closest("[data-record-rail-entry]")
    ?.querySelector("[data-rail-count]")?.textContent;

test("the rail draws the number that each card knows; none for an empty or unread list", () => {
  render(
    page({
      one: <Body count={1} />,
      ten: <Body count={10} />,
      many: <Body count={11} />,
      empty: <Body count={0} />,
      unread: <Body />,
    }),
  );
  expect(countOf("one")).toBe("1");
  expect(countOf("ten")).toBe("10");
  expect(countOf("many")).toBe("10+");
  expect(countOf("empty")).toBeUndefined();
  expect(countOf("unread")).toBeUndefined();
});

test("pages count the records before them and a further page", () => {
  render(
    page({
      full: <PagedBody page={1} rows={10} />,
      more: <PagedBody page={1} rows={10} more />,
      last: <PagedBody page={2} rows={3} />,
    }),
  );
  expect(countOf("full")).toBe("10");
  expect(countOf("more")).toBe("10+");
  expect(countOf("last")).toBe("10+");
});

test("a new number and an emptied list reach the rail, and the link stays the same element", () => {
  const { rerender } = render(page({ a: <Body /> }));
  const link = screen.getByRole("link", { name: "List a" });
  rerender(page({ a: <Body count={2} /> }));
  expect(countOf("a")).toBe("2");
  expect(screen.getByRole("link", { name: "List a" })).toBe(link);
  // The add button of the row does not take the count away.
  const row = link.closest<HTMLElement>("[data-record-rail-entry]") as HTMLElement;
  expect(within(row).getByRole("button")).toBeTruthy();
  rerender(page({ a: <Body count={0} /> }));
  expect(countOf("a")).toBeUndefined();
});

import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { RecordPageFrame, type RecordPageFrameProps } from "./record-page-frame";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.motion;
});

const entries = [
  { id: "summary", label: "Summary", targetId: "summary-section" },
  { id: "history", label: "History", targetId: "history-section", tabId: "history", countBadge: 2 },
];

function setup(extra: Partial<RecordPageFrameProps> = {}, language?: "tr") {
  const onTabChange = vi.fn();
  const onRelatedSelectionChange = vi.fn();
  function Harness() {
    const [tab, setTab] = useState("overview");
    return (
      <RecordPageFrame
        header={<h1>Sample record</h1>}
        relatedListLabel="Related lists"
        relatedEntries={entries}
        tabsLabel="Record sections"
        tabs={[
          {
            id: "overview",
            label: "Overview",
            content: (
              <div data-related-cards-container>
                <section id="summary-section">
                  <h3>Summary content</h3>
                  <p data-part="empty">Nothing here</p>
                  <p data-part="empty">No more items</p>
                </section>
              </div>
            ),
          },
          {
            id: "history",
            label: "History",
            content: <section id="history-section">History content</section>,
          },
        ]}
        selectedTabId={tab}
        onTabChange={(id) => {
          onTabChange(id);
          setTab(id);
        }}
        onRelatedSelectionChange={onRelatedSelectionChange}
        scrollTopLabel="Back to top"
        {...extra}
      />
    );
  }
  const result = render(
    language ? (
      <LanguageProvider language={language}>
        <Harness />
      </LanguageProvider>
    ) : (
      <Harness />
    ),
  );
  const scroller = result.container.querySelector<HTMLElement>("[data-record-scroller]");
  if (!scroller) throw new Error("Record scroller missing");
  return { ...result, scroller, user: userEvent.setup(), onTabChange, onRelatedSelectionChange };
}

test("composes the header, named rail, selected panel and optional slots", () => {
  setup({
    railControl: <button type="button">Toggle rail</button>,
    tabRowEnd: <span>Tab actions</span>,
    relatedRailHeaderAction: <button type="button">Manage lists</button>,
    relatedRailFooter: <span>Rail footer</span>,
    sidePanel: <aside aria-label="Record context">Context content</aside>,
  });
  expect(screen.getByRole("heading", { level: 1, name: "Sample record" })).toBeTruthy();
  const rail = screen.getByRole("navigation", { name: "Related lists" });
  expect(within(rail).getByRole("button", { name: "Manage lists" })).toBeTruthy();
  expect(within(rail).getByText("Rail footer")).toBeTruthy();
  expect(within(rail).getByText("2")).toBeTruthy();
  expect(screen.getByRole("tablist", { name: "Record sections" })).toBeTruthy();
  expect(
    within(screen.getByRole("tabpanel", { name: "Overview" })).getByText("Summary content"),
  ).toBeTruthy();
  expect(screen.queryByText("History content")).toBeNull();
  expect(screen.getByRole("button", { name: "Toggle rail" })).toBeTruthy();
  expect(screen.getByText("Tab actions")).toBeTruthy();
  expect(screen.getByRole("complementary", { name: "Record context" })).toBeTruthy();
});

test("hiding the related rail preserves the header and content", () => {
  setup({ relatedRailVisible: false });
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();
  expect(screen.getByRole("tabpanel", { name: "Overview" })).toBeTruthy();
});

test("rail selection switches tabs before selecting the newly mounted target", async () => {
  const { user, onTabChange, onRelatedSelectionChange } = setup();
  await user.click(screen.getByRole("link", { name: "History" }));
  expect(onTabChange).toHaveBeenCalledExactlyOnceWith("history");
  expect(onRelatedSelectionChange).toHaveBeenCalledExactlyOnceWith("history");
  expect(screen.getByRole("tab", { name: "History" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("link", { name: "History" }).getAttribute("aria-current")).toBe("page");
  expect(
    within(screen.getByRole("tabpanel", { name: "History" })).getByText("History content"),
  ).toBeTruthy();
  expect(screen.queryByText("Summary content")).toBeNull();
});

test("keyboard users can enter the rail and activate a link with Enter", async () => {
  const { user, onRelatedSelectionChange } = setup();
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("link", { name: "Summary" }));
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("link", { name: "History" }));
  await user.keyboard("{Enter}");
  expect(onRelatedSelectionChange).toHaveBeenCalledWith("history");
  expect(screen.getByRole("tabpanel", { name: "History" })).toBeTruthy();
});

test("arrow keys switch the controlled tabs, focus and visible panel", async () => {
  const { user, onTabChange } = setup({ relatedRailVisible: false });
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Overview" }));
  await user.keyboard("{ArrowRight}");
  expect(document.activeElement).toBe(screen.getByRole("tab", { name: "History" }));
  expect(screen.getByRole("tabpanel", { name: "History" })).toBeTruthy();
  expect(onTabChange).toHaveBeenLastCalledWith("history");
  await user.keyboard("{ArrowLeft}");
  expect(screen.getByRole("tabpanel", { name: "Overview" })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Overview" }));
});

test("the phone rail closes on Escape or selection without saving the desktop preference", async () => {
  const saveDesktopPreference = vi.fn();
  const { container, user, onRelatedSelectionChange } = setup({
    relatedRailVisible: false,
    onRailVisibleChange: saveDesktopPreference,
  });
  const controls = container.querySelector<HTMLElement>("[data-record-mobile-rail-control]");
  if (!controls) throw new Error("Phone rail control missing");
  const toggle = within(controls).getByRole("button", { name: "Show Related List" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("navigation", { name: "Related lists" })).toBeNull();

  await user.click(toggle);
  const rail = screen.getByRole("navigation", { name: "Related lists" });
  expect(rail.hasAttribute("data-mobile-open")).toBe(true);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(rail);
  await user.keyboard("{Escape}");
  expect(rail.isConnected).toBe(false);
  expect(document.activeElement).toBe(toggle);

  await user.click(toggle);
  await user.tab();
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("link", { name: "History" }));
  await user.keyboard("{Enter}");
  expect(screen.getByRole("tabpanel", { name: "History" })).toBeTruthy();
  expect(onRelatedSelectionChange).toHaveBeenCalledExactlyOnceWith("history");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(toggle);
  expect(saveDesktopPreference).not.toHaveBeenCalled();
});

test("same-tab rail selection scrolls to its target without changing tabs", async () => {
  const { user, scroller, onTabChange, onRelatedSelectionChange } = setup();
  Object.defineProperty(screen.getByText("Summary content").parentElement, "offsetTop", {
    value: 180,
  });
  await user.click(screen.getByRole("link", { name: "Summary" }));
  expect(scroller.scrollTop).toBe(180);
  expect(onTabChange).not.toHaveBeenCalled();
  expect(onRelatedSelectionChange).toHaveBeenCalledExactlyOnceWith("summary");
});

test("missing targets and unknown tab ids do not select a rail item", async () => {
  const { user, onTabChange, onRelatedSelectionChange } = setup({
    relatedEntries: [
      ...entries,
      { id: "missing", label: "Missing target", targetId: "absent" },
      { id: "unknown", label: "Unknown tab", targetId: "absent", tabId: "unknown" },
    ],
  });
  await user.click(screen.getByRole("link", { name: "Missing target" }));
  await user.click(screen.getByRole("link", { name: "Unknown tab" }));
  expect(onTabChange).not.toHaveBeenCalled();
  expect(onRelatedSelectionChange).not.toHaveBeenCalled();
  expect(screen.getByRole("link", { name: "Summary" }).getAttribute("aria-current")).toBeNull();
});

test("controlled selection remains with the parent while rail clicks report changes", async () => {
  const { user, onRelatedSelectionChange } = setup({ selectedRelatedId: "summary" });
  await user.click(screen.getByRole("link", { name: "History" }));
  expect(onRelatedSelectionChange).toHaveBeenCalledWith("history");
  expect(screen.getByRole("link", { name: "Summary" }).getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("link", { name: "History" }).hasAttribute("aria-current")).toBe(false);
});

test("rail actions keep their targets and show without hover for the selected entry", async () => {
  const onAction = vi.fn();
  const { user } = setup({
    relatedEntries: entries.map((entry) => ({
      ...entry,
      railAction: { id: "add", label: "Add", onAction },
    })),
  });
  const history = screen.getByRole("button", { name: "Add History" });
  const summary = screen.getByRole("button", { name: "Add Summary" });
  expect(history.classList.contains("opacity-0")).toBe(true);
  expect(summary.classList.contains("opacity-0")).toBe(true);
  await user.click(screen.getByRole("link", { name: "Summary" }));
  await user.click(screen.getByRole("button", { name: "Add Summary" }));
  expect(onAction).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("link", { name: "History" }));
  expect(summary.classList.contains("opacity-0")).toBe(true);
  expect(history.classList.contains("opacity-0")).toBe(false);
});

test("names generic rail actions with the displayed related list in Turkish", async () => {
  const { findByRole } = setup(
    {
      relatedEntries: [
        {
          id: "deals",
          label: "Satış Fırsatları",
          targetId: "deals",
          railAction: { id: "add", label: "Ekle" },
        },
      ],
    },
    "tr",
  );
  expect(await findByRole("button", { name: "Satış Fırsatları Ekle" })).toBeTruthy();
});

test("scroll-to-top resets the scroller and related selection", async () => {
  const { user, scroller, onRelatedSelectionChange } = setup();
  document.documentElement.dataset.motion = "minimum";
  Object.defineProperty(scroller, "clientHeight", { value: 200 });
  expect(screen.queryByRole("button", { name: "Back to top" })).toBeNull();
  scroller.scrollTop = 199;
  fireEvent.scroll(scroller);
  expect(screen.queryByRole("button", { name: "Back to top" })).toBeNull();
  scroller.scrollTop = 200;
  fireEvent.scroll(scroller);
  await user.click(screen.getByRole("button", { name: "Back to top" }));
  expect(scroller.scrollTop).toBe(0);
  fireEvent.scroll(scroller);
  expect(onRelatedSelectionChange).toHaveBeenLastCalledWith("summary");
  expect(screen.queryByRole("button", { name: "Back to top" })).toBeNull();
});

test("a rail click selects immediately and highlights the heading after the scroll", async () => {
  vi.useFakeTimers({ toFake: ["performance", "requestAnimationFrame", "cancelAnimationFrame"] });
  const { user, scroller } = setup();
  scroller.style.setProperty("--duration-record-scroll", "700ms");
  Object.defineProperties(scroller, {
    clientHeight: { value: 300 },
    scrollHeight: { value: 1200 },
  });
  const heading = screen.getByRole("heading", { name: "Summary content" });
  Object.defineProperty(heading.parentElement, "offsetTop", { value: 600 });
  heading.style.setProperty("--duration-record-related-highlight", "1500ms");
  const link = screen.getByRole("link", { name: "Summary" });
  expect(link.hasAttribute("aria-current")).toBe(false);
  expect(heading.hasAttribute("data-record-related-highlight")).toBe(false);

  await user.click(link);
  expect(link.getAttribute("aria-current")).toBe("page");
  expect(document.activeElement).toBe(link);
  act(() => vi.advanceTimersByTime(350));
  expect(scroller.scrollTop).toBeGreaterThan(0);
  expect(scroller.scrollTop).toBeLessThan(600);
  expect(heading.hasAttribute("data-record-related-highlight")).toBe(false);
  act(() => vi.advanceTimersByTime(400));
  expect(scroller.scrollTop).toBe(600);
  expect(heading.hasAttribute("data-record-related-highlight")).toBe(true);
});

test("a card reached from the rail stays in place while the cards above it still grow", async () => {
  let grow = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        grow = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {
        grow = () => {};
      }
    },
  );
  const { user, scroller } = setup();
  Object.defineProperties(scroller, {
    clientHeight: { value: 300 },
    scrollHeight: { value: 2000 },
  });
  const card = screen.getByRole("heading", { name: "Summary content" }).parentElement;
  let top = 600;
  Object.defineProperty(card, "offsetTop", { get: () => top });

  await user.click(screen.getByRole("link", { name: "Summary" }));
  expect(scroller.scrollTop).toBe(600);
  top = 900;
  act(() => grow());
  expect(scroller.scrollTop).toBe(900);

  // A person who scrolls on is left alone.
  fireEvent.wheel(scroller);
  scroller.scrollTop = 200;
  top = 1100;
  act(() => grow());
  expect(scroller.scrollTop).toBe(200);
});

test("visible-card tracking resumes after a rail scroll without another input event", async () => {
  vi.useFakeTimers({ toFake: ["performance", "requestAnimationFrame", "cancelAnimationFrame"] });
  const { user, scroller, onRelatedSelectionChange } = setup({
    relatedEntries: entries.map((entry) => ({ ...entry, tabId: "overview" })),
    tabs: [
      {
        id: "overview",
        label: "Overview",
        content: (
          <>
            <section id="summary-section">Summary content</section>
            <section id="history-section">History content</section>
          </>
        ),
      },
    ],
  });
  scroller.style.setProperty("--duration-record-scroll", "700ms");
  Object.defineProperties(scroller, {
    clientHeight: { value: 300 },
    scrollHeight: { value: 1400 },
  });
  Object.defineProperty(screen.getByText("Summary content"), "offsetHeight", { value: 600 });
  Object.defineProperty(screen.getByText("History content"), "offsetTop", { value: 600 });

  await user.click(screen.getByRole("link", { name: "History" }));
  act(() => vi.advanceTimersByTime(350));
  fireEvent.scroll(scroller);
  act(() => vi.advanceTimersByTime(400));
  fireEvent.scroll(scroller);
  expect(onRelatedSelectionChange).toHaveBeenCalledExactlyOnceWith("history");

  scroller.scrollTop = 200;
  fireEvent.scroll(scroller);
  expect(onRelatedSelectionChange).toHaveBeenLastCalledWith("summary");
  expect(screen.getByRole("link", { name: "Summary" }).getAttribute("aria-current")).toBe("page");
});

test.each(["app", "system"])("rail navigation obeys %s reduced motion", async (preference) => {
  if (preference === "app") document.documentElement.dataset.motion = "minimum";
  else vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const { user, scroller } = setup();
  scroller.style.setProperty("--duration-record-scroll", "700ms");
  const heading = screen.getByRole("heading", { name: "Summary content" });
  Object.defineProperty(heading.parentElement, "offsetTop", { value: 400 });
  await user.click(screen.getByRole("link", { name: "Summary" }));
  expect(scroller.scrollTop).toBe(400);
});

test("related empty states animate only on their first entry after scrolling", () => {
  let intersect: IntersectionObserverCallback | undefined;
  const observe = vi.fn();
  const unobserve = vi.fn();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: IntersectionObserverCallback) {
        intersect = callback;
      }
      observe = observe;
      unobserve = unobserve;
      disconnect = vi.fn();
    },
  );
  const { scroller } = setup();
  const first = screen.getByText("Nothing here");
  const later = screen.getByText("No more items");
  expect(observe).toHaveBeenCalledWith(first);
  expect(observe).toHaveBeenCalledWith(later);
  const enter = (target: HTMLElement) => {
    const bounds = target.getBoundingClientRect();
    intersect?.(
      [
        {
          target,
          isIntersecting: true,
          intersectionRatio: 1,
          boundingClientRect: bounds,
          intersectionRect: bounds,
          rootBounds: scroller.getBoundingClientRect(),
          time: performance.now(),
        },
      ],
      {} as IntersectionObserver,
    );
  };
  enter(first);
  expect(first.hasAttribute("data-record-empty-entered")).toBe(false);
  scroller.scrollTop = 200;
  enter(later);
  expect(later.hasAttribute("data-record-empty-entered")).toBe(true);
  expect(unobserve).toHaveBeenCalledWith(later);
  delete later.dataset.recordEmptyEntered;
  enter(later);
  expect(later.hasAttribute("data-record-empty-entered")).toBe(false);
});

import { cleanup } from "@testing-library/react";
import { useEffect, useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_NAME } from "@/app-info";
import { shellPageTitle } from "@/lib/shell-page-title";
import { render } from "@/test/render";
import { PageTitle, PageTitleContext } from "./page-title";

describe("PageTitle", () => {
  const originalTitle = document.title;

  beforeEach(() => {
    document.title = originalTitle;
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    document.title = originalTitle;
  });

  it("passes page title value through PageTitleContext and updates document title", () => {
    const setTitle = vi.fn();

    const { container } = render(
      <PageTitleContext.Provider value={setTitle}>
        <PageTitle title="Deals" />
      </PageTitleContext.Provider>,
    );

    expect(setTitle).toHaveBeenCalledWith("Deals");
    expect(document.title).toBe(`Deals | ${APP_NAME}`);
    expect(container.firstChild).toBeNull();
  });

  it("updates PageTitleContext and document title when title prop changes", () => {
    const setTitle = vi.fn();

    const view = render(
      <PageTitleContext.Provider value={setTitle}>
        <PageTitle title="Contacts" />
      </PageTitleContext.Provider>,
    );

    expect(setTitle).toHaveBeenCalledWith("Contacts");
    expect(document.title).toBe(`Contacts | ${APP_NAME}`);

    view.rerender(
      <PageTitleContext.Provider value={setTitle}>
        <PageTitle title="Accounts" />
      </PageTitleContext.Provider>,
    );

    expect(setTitle).toHaveBeenCalledWith("Accounts");
    expect(document.title).toBe(`Accounts | ${APP_NAME}`);
  });

  it("keeps the resolved title when the loading fallback commits after it", () => {
    const setTitle = vi.fn();
    const order: string[] = [];
    const loading = shellPageTitle.loading;
    const report = "Saved report";
    function Marker({ title }: { title: string }) {
      useLayoutEffect(() => {
        order.push(`layout ${title}`);
      }, [title]);
      useEffect(() => {
        order.push(`passive ${title}`);
      }, [title]);
      return <PageTitle title={title} />;
    }
    const route = (ready: boolean, fallback: string | null) => (
      <PageTitleContext.Provider value={setTitle}>
        {ready && <Marker key="report" title={report} />}
        {fallback && <Marker key={fallback} title={loading} />}
      </PageTitleContext.Provider>
    );
    const view = render(route(false, "initial"));
    expect(setTitle).toHaveBeenLastCalledWith(loading);
    expect(document.title).toBe(`${loading} | ${APP_NAME}`);

    order.length = 0;
    view.rerender(route(true, "late"));
    expect(order).toEqual([
      `layout ${report}`,
      `layout ${loading}`,
      `passive ${report}`,
      `passive ${loading}`,
    ]);
    expect(setTitle).toHaveBeenLastCalledWith(report);
    expect(document.title).toBe(`${report} | ${APP_NAME}`);

    view.rerender(route(false, "late"));
    expect(setTitle).toHaveBeenLastCalledWith(loading);
    expect(document.title).toBe(`${loading} | ${APP_NAME}`);
  });

  it("throws an error when rendered outside PageTitleContext", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => render(<PageTitle title="Orphan Title" />)).toThrow(
      "PageTitle must be rendered inside AppShell.",
    );

    consoleError.mockRestore();
  });
});

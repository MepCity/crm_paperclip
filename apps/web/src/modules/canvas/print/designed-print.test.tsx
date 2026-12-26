import { build, field } from "@crm/core/canvas/build";
import { emptyDefinition } from "@crm/core/canvas/model";
import { DEFAULT_PRINT } from "@crm/core/canvas/print";
import type { RecordData } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { RelatedCasesCardBody } from "@/components/records/detail/related-cases-card-body";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { PrintContent, PrintTableTitle } from "@/lib/records/print-content";
import { render } from "@/test/render";
import { PrintSheets } from "./designed-print";

test("prints one sheet item per record and separates full label sheets", () => {
  const blank = emptyDefinition({ kind: "print", listStyle: null });
  const definition = build(
    {
      ...blank.page,
      print: { ...DEFAULT_PRINT, paper: "a4-10", mode: "grid", cuttingLines: true, center: true },
    },
    [field("Company")],
  );
  const records: RecordData[] = Array.from({ length: 11 }, (_, index) => ({
    id: String(index),
    fields: { Company: `Company ${index + 1}` },
  }));
  const { container } = render(
    <PrintSheets
      definition={definition}
      records={records}
      render={(record) => <span>{String(record.fields.Company)}</span>}
    />,
  );
  const groups = container.querySelectorAll(".canvas-print-group");
  expect(groups).toHaveLength(2);
  expect(groups[0]?.children).toHaveLength(10);
  expect(groups[1]?.children).toHaveLength(1);
  expect(screen.getAllByRole("article")).toHaveLength(11);
  expect(
    within(screen.getAllByRole("article")[10] as HTMLElement).getByText("Company 11"),
  ).toBeDefined();
  expect(container.querySelector("style[media=print]")?.textContent).toContain("size: A4 portrait");
  expect(container.querySelector(".canvas-print")?.getAttribute("data-cut")).toBe("true");
});

test("prints all pages of a related table with a repeatable heading", async () => {
  const ctx = {
    orgId: "print-pages",
    orgSlug: "print-test",
    orgName: "Print Test",
    userId: "member",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx);
  const service = createClientRecordService(fixture, { listUsers: async () => [] });
  const list = vi.spyOn(service, "list").mockImplementation(async (_module, query) => ({
    records: [{ id: `case-${query.page}`, fields: { Subject: `Request ${query.page}` } }],
    page: query.page,
    perPage: query.perPage,
    moreRecords: query.page === 1,
    sort: { field: "Subject", order: "asc" },
  }));
  const { container } = render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <PrintContent.Provider value>
        <PrintTableTitle.Provider value="Cases for this account">
          <RelatedCasesCardBody
            managerRecord={{ id: "account", fields: {} }}
            filterField="Related_To"
            caseRecordPath={(id) => id}
          />
        </PrintTableTitle.Provider>
      </PrintContent.Provider>
    </ApiProvider>,
  );
  expect(await screen.findByText("Request 2")).toBeDefined();
  expect(screen.getByText("Request 1")).toBeDefined();
  expect(container.querySelector("thead")?.textContent).toContain("Cases for this account");
  expect(list.mock.calls.map(([, query]) => query.page)).toEqual([1, 2]);
  expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
});

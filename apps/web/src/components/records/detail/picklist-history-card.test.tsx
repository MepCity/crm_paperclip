import { randomUUID } from "node:crypto";
import { CustomizationService } from "@crm/core/customization";
import { DOTTED_DAY_FIRST_FORMAT } from "@crm/core/format";
import type { RecordData } from "@crm/core/records";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { ApiProvider } from "@/lib/api/client/provider";
import { FormatProvider } from "@/lib/format-context";
import { render } from "@/test/render";
import { createFixtureRecordService } from "../../../../../../packages/core/src/records/fixture";
import { PicklistHistoryCardBody } from "./deal-stage-history-card-body";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

it("renders the actual history rows in reverse order and filters them to the parent", async () => {
  const ctx = {
    orgId: randomUUID(),
    orgSlug: "history",
    orgName: "History",
    userId: "owner",
    role: "admin" as const,
  };
  let time = new Date("2026-01-01T00:00:00Z");
  const records = createFixtureRecordService(ctx, { now: () => time });
  const settings = new CustomizationService(ctx, fixtureCustomizationPort(), true);
  const { revision, fields } = await records.getModuleProjection("Leads");
  const company = fields.find((field) => field.apiName === "Company")?.id ?? "";
  await settings.execute(
    "Leads",
    {
      expectedRevision: revision,
      command: {
        type: "field.create",
        field: {
          apiName: "Resolution",
          label: "Sonuç",
          dataType: "picklist",
          required: false,
          readOnly: false,
          unique: false,
          massUpdate: true,
          views: { view: true, create: true, edit: true, quickCreate: false },
          picklist: [{ storedValue: "open", displayValue: "Açık" }],
          historyTracking: { enabled: true, label: "Sonuç Geçmişi", fields: [company] },
        },
      },
    },
    ["field.create"],
  );
  const first = await records.create("Leads", {
    Last_Name: "Example",
    Company: "İlk",
    Resolution: "open",
  });
  await records.create("Leads", {
    Last_Name: "Other",
    Company: "Başka şirket",
    Resolution: "open",
  });
  time = new Date("2026-01-01T00:06:23.735Z");
  await records.update("Leads", first.id, { Resolution: null, Company: "Son" });
  const { picklistHistoryLists } = await records.getModule("Leads");
  const [history] = picklistHistoryLists ?? [];
  expect(history?.label).toBe("Sonuç Geçmişi");

  const service = { ...records, listViewSummaries: records.listViews, listUsers: async () => [] };
  const card = (parent: RecordData) => (
    <LanguageProvider language="tr">
      <FormatProvider format={DOTTED_DAY_FIRST_FORMAT}>
        <ApiProvider orgSlug={ctx.orgSlug} service={service}>
          <PicklistHistoryCardBody
            module={history?.module ?? ""}
            parentModule="Leads"
            parentId={parent.id}
            parentField={history?.parentField ?? ""}
          />
        </ApiProvider>
      </FormatProvider>
    </LanguageProvider>
  );
  render(card(first));
  const table = await screen.findByRole("table");
  expect(within(table).getByRole("columnheader", { name: "Süre (Gün)" })).toBeDefined();
  expect(within(table).getByRole("columnheader", { name: "Şuraya Taşındı" })).toBeDefined();
  const rows = within(table).getAllByRole("row").slice(1);
  expect(rows.map((row) => row.textContent)).toEqual([
    expect.stringContaining("Son"),
    expect.stringContaining("İlk"),
  ]);
  expect(within(rows[0] as HTMLElement).getByText("-Yok-")).toBeDefined();
  expect(within(table).queryByText("Başka şirket")).toBeNull();
  expect(within(table).getByText("0,11")).toBeDefined();
  // The heading of the list's own order is marked; there is nothing chosen to take away.
  await waitFor(() =>
    expect(
      within(table)
        .getAllByRole("columnheader")
        .filter((header) => header.textContent?.endsWith("*"))
        .map((header) => header.getAttribute("aria-sort")),
    ).toEqual(["descending"]),
  );
});

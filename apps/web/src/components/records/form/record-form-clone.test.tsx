import type { RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { callsFormRules } from "@/modules/calls/calls-form-rules";
import { invoicesFormRules } from "@/modules/invoices/invoices-form-rules";
import { quotesFormRules } from "@/modules/quotes/quotes-form-rules";
import { render } from "@/test/render";
import { RecordFormScreen } from "./record-form-screen";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test.each([
  { module: "Quotes", items: "Quoted_Items", rules: quotesFormRules },
  { module: "Invoices", items: "Invoiced_Items", rules: invoicesFormRules },
])(
  "$module clone saves the same lines, taxes, discount mode, adjustment and total",
  async ({ module, items, rules }) => {
    const ctx = {
      orgId: `form-clone-${module}`,
      orgSlug: "form-clone",
      orgName: "Form Clone",
      userId: "form-author",
      role: "admin" as const,
    };
    const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
    const view = (await fixture.listViews("Accounts"))[0]?.id ?? "";
    const account = (await fixture.list("Accounts", { viewId: view, page: 1, perPage: 10 }))
      .records[0];
    const productView = (await fixture.listViews("Products"))[0]?.id ?? "";
    const product = (
      await fixture.list("Products", { viewId: productView, page: 1, perPage: 10 })
    ).records.find((record) => (record.fields.Tax as string[]).includes("Vat"));
    const source = await fixture.create(module, {
      Owner: ctx.userId,
      Subject: "Clone source",
      Account_Name: { module: "Accounts", id: account?.id ?? "" },
      [items]: [
        {
          Product_Name: { module: "Products", id: product?.id ?? "" },
          Quantity: 3,
          List_Price: 33.33,
          Discount_Percentage: 7.5,
          Line_Tax: [{ name: "Vat" }],
        },
      ],
      Discount_Percentage: 12.5,
      Header_Tax: ["Vat"],
      Adjustment: -0.37,
    } as unknown as RecordInput);
    const service = createClientRecordService(fixture, {
      listUsers: async () => [{ userId: ctx.userId, name: "Form Author", email: "a@example.test" }],
    });
    const create = vi.spyOn(service, "create");
    const navigate = vi.fn();
    render(
      <ApiProvider orgSlug={ctx.orgSlug} service={service}>
        <RecordFormScreen
          config={{
            module,
            rules,
            paths: { detail: (id) => `detail:${id}`, create: "create", cancel: "origin" },
            navigate,
          }}
          currentUserId={ctx.userId}
          cloneSourceId={source.id}
        />
      </ApiProvider>,
    );
    await screen.findByRole("button", { name: "Copy Address" });
    expect(screen.getAllByRole("button", { name: "Clear All" })).toHaveLength(2);
    expect(screen.getByRole("group", { name: "Billing Address" })).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(navigate).toHaveBeenCalled(), { timeout: 10_000 });
    const saved = await create.mock.results[0]?.value;
    for (const name of [
      "Sub_Total",
      "Discount",
      "Discount_Percentage",
      "Header_Tax",
      "Tax",
      "Adjustment",
      "Grand_Total",
    ]) {
      expect(saved.fields[name], name).toEqual(source.fields[name]);
    }
    const lines = (value: unknown) =>
      (value as Record<string, unknown>[]).map(({ id: _id, ...row }) => row);
    expect(lines(saved.fields[items])).toEqual(lines(source.fields[items]));
    expect((saved.fields[items] as { id: string }[])[0]?.id).not.toBe(
      (source.fields[items] as { id: string }[])[0]?.id,
    );
  },
  30_000,
);

test("cloning a call keeps an owner and tells the server which record is cloned", async () => {
  const ctx = {
    orgId: "form-clone-call",
    orgSlug: "form-clone",
    orgName: "Form Clone",
    userId: "form-author",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  const source = await fixture.create("Calls", {
    Owner: ctx.userId,
    Subject: "Clone source",
    Call_Type: "Outbound",
    Outgoing_Call_Status: "Scheduled",
    Call_Start_Time: "2027-01-05T10:00:00Z",
    Who_Id: { module: "Leads", id: await firstLead(fixture) },
  });
  const service = createClientRecordService(fixture, {
    listUsers: async () => [{ userId: ctx.userId, name: "Form Author", email: "a@example.test" }],
  });
  // What a reader who cannot see the lead receives.
  vi.spyOn(service, "get").mockResolvedValue({
    ...source,
    fields: {
      ...source.fields,
      Who_Id: { module: "Leads", id: "restricted:hidden", name: "No access" },
    },
  });
  const create = vi.spyOn(service, "create");
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <RecordFormScreen
        config={{
          module: "Calls",
          rules: callsFormRules,
          variant: "activity",
          paths: { detail: (id) => `detail:${id}`, create: "create", cancel: "origin" },
          navigate: vi.fn(),
        }}
        currentUserId={ctx.userId}
        cloneSourceId={source.id}
      />
    </ApiProvider>,
  );
  await screen.findByRole("heading", { name: "Clone Call" });
  await userEvent.setup().click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  expect(create.mock.calls[0]?.[1]).toMatchObject({ Owner: ctx.userId });
  expect(create.mock.calls[0]?.[2]).toEqual({ cloneFrom: source.id });
});

async function firstLead(fixture: ReturnType<typeof createFixtureRecordService>) {
  const view = (await fixture.listViews("Leads"))[0]?.id ?? "";
  return (await fixture.list("Leads", { viewId: view, page: 1, perPage: 10 })).records[0]?.id ?? "";
}

import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { RelatedCasesCardBody } from "./related-cases-card-body";

afterEach(cleanup);

test("a product's solutions card shows the solutions that name it", async () => {
  const ctx = {
    orgId: "product-solutions",
    orgSlug: "product",
    orgName: "Product",
    userId: "author",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  const view = (await fixture.listViews("Products"))[0]?.id ?? "";
  const product = (await fixture.list("Products", { viewId: view, page: 1, perPage: 10 }))
    .records[0];
  await fixture.create("Solutions", {
    Solution_Title: "Reset the widget",
    Question: "How?",
    Answer: "Like this.",
    Product_Name: { module: "Products", id: product?.id ?? "" },
  });
  const service = createClientRecordService(fixture, { listUsers: async () => [] });
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <RelatedCasesCardBody
        module="Solutions"
        columns={["Solution_Title", "Status"]}
        titleField="Solution_Title"
        filterField="Product_Name"
        managerRecord={{ id: product?.id ?? "", fields: {} }}
        caseRecordPath={(id) => `/solutions/${id}`}
      />
    </ApiProvider>,
  );
  expect(await screen.findByRole("link", { name: "Reset the widget" })).toBeDefined();
});

import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { productsFormRules } from "@/modules/products/products-form-rules";
import { render } from "@/test/render";
import { RecordFormScreen } from "./record-form-screen";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("a second product with the same name warns once and saves on the next Save", async () => {
  const ctx = {
    orgId: "form-duplicate-name",
    orgSlug: "form-duplicate",
    orgName: "Form Duplicate",
    userId: "form-author",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  await fixture.create("Products", { Owner: ctx.userId, Product_Name: "Widget" });
  const service = createClientRecordService(fixture, {
    listUsers: async () => [{ userId: ctx.userId, name: "Form Author", email: "a@example.test" }],
  });
  const create = vi.spyOn(service, "create");
  const navigate = vi.fn();
  const user = userEvent.setup();
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <RecordFormScreen
        config={{
          module: "Products",
          rules: productsFormRules,
          paths: { detail: (id) => `detail:${id}`, create: "create", cancel: "origin" },
          navigate,
        }}
        currentUserId={ctx.userId}
      />
    </ApiProvider>,
  );
  const name = await screen.findByRole("textbox", { name: /Product Name/ });
  await user.type(name, "widget");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(
    await screen.findByText(
      "A Product with this Product Name already exists. Save again to create it anyway.",
    ),
  ).toBeTruthy();
  expect(create).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigate).toHaveBeenCalled(), { timeout: 10_000 });
  expect(create).toHaveBeenCalledOnce();
}, 30_000);

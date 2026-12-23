// @vitest-environment jsdom
import { CustomizationService } from "@crm/core/customization";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider, useClientRecordService } from "@/lib/api/client/provider";
import { leadsScreenDefinition } from "@/modules/leads/definition";
import { render } from "@/test/render";
import { MandatoryFieldsGate } from "./mandatory-fields-gate";
import { RecordFormScreen } from "./record-form-screen";

afterEach(() => cleanup());

let organization = 0;
async function setup() {
  const ctx = {
    orgId: `layout-rules-form-${++organization}`,
    orgSlug: "layout-rules",
    orgName: "Layout Rules",
    userId: "rule-user",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  const port = fixtureCustomizationPort();
  const address = (await port.readEffective(ctx.orgId, "Leads")).layouts[0]?.sections.find(
    (section) => section.fields.includes("field:City"),
  );
  await new CustomizationService(ctx, port, true).execute(
    "Leads",
    {
      expectedRevision: port.revision(ctx.orgId, "Leads"),
      command: {
        type: "layoutRule.save",
        rule: {
          name: "Titles",
          description: "",
          primaryField: "field:Designation",
          active: true,
          conditions: [
            {
              criteria: { field: "field:Designation", comparator: "equal", value: "Buyer" },
              showFields: ["field:Fax"],
              showSections: [address?.id ?? ""],
              requireFields: ["field:Fax"],
            },
          ],
        },
      },
    },
    ["layoutRule.save"],
  );
  const service = createClientRecordService(fixture, {
    listUsers: async () => [{ userId: ctx.userId, name: "Rule User", email: "r@example.test" }],
  });
  return { ctx, fixture, service };
}
const row = (name: string) => document.querySelector(`[data-form-field="${name}"]`);
const input = (name: string) => row(name)?.querySelector("input") as HTMLInputElement;

test("the form shows, hides and requires fields while the deciding value is typed", async () => {
  const { ctx, fixture, service } = await setup();
  const visited: string[] = [];
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <RecordFormScreen
        currentUserId={ctx.userId}
        config={{
          module: "Leads",
          rules: leadsScreenDefinition.form.rules,
          sectionColumnOverrides: leadsScreenDefinition.form.fallbackColumns,
          paths: { detail: (id) => `detail:${id}`, create: "create", cancel: "list" },
          navigate: (path) => visited.push(path),
        }}
      />
    </ApiProvider>,
  );
  await screen.findByRole("heading", { name: "Create Lead" });
  expect(row("Fax")).toBeNull();
  expect(screen.queryByRole("heading", { name: "Address Information" })).toBeNull();
  fireEvent.change(input("Company"), { target: { value: "Example" } });
  fireEvent.change(input("Last_Name"), { target: { value: "Synthetic" } });
  fireEvent.change(input("Designation"), { target: { value: "Buyer" } });
  expect(row("Fax")).not.toBeNull();
  expect(screen.getByRole("heading", { name: "Address Information" })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Fax cannot be empty.")).toBeDefined();
  expect(visited).toEqual([]);
  fireEvent.change(input("Fax"), { target: { value: "0212" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(visited).toHaveLength(1));
  const saved = await fixture.get("Leads", visited[0]?.replace("detail:", "") ?? "");
  expect(saved.fields).toMatchObject({ Designation: "Buyer", Fax: "0212" });
});

test("a change made outside the form asks for the required fields, then saves both", async () => {
  const { ctx, fixture, service } = await setup();
  const { id } = await fixture.create("Leads", { Last_Name: "Synthetic", Company: "Example" });
  const user = userEvent.setup();
  let update: (() => Promise<unknown>) | undefined;
  function Changer() {
    const client = useClientRecordService();
    update = () => client.update("Leads", id, { Designation: "Buyer" });
    return null;
  }
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <MandatoryFieldsGate>
        <Changer />
      </MandatoryFieldsGate>
    </ApiProvider>,
  );
  const start = () => {
    let outcome: Promise<unknown> | undefined;
    act(() => {
      outcome = update?.().then(
        () => "saved",
        () => "refused",
      );
    });
    return outcome;
  };

  const cancelled = start();
  let dialog = await screen.findByRole("dialog", { name: "Mandatory fields form" });
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(await cancelled).toBe("refused");
  expect((await fixture.get("Leads", id)).fields.Designation).toBeNull();

  const answered = start();
  dialog = await screen.findByRole("dialog", { name: "Mandatory fields form" });
  await user.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(within(dialog).getByText("Fax cannot be empty.")).toBeDefined();
  await user.type(within(dialog).getByRole("textbox"), "0212");
  await user.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(await answered).toBe("saved");
  expect((await fixture.get("Leads", id)).fields).toMatchObject({
    Designation: "Buyer",
    Fax: "0212",
  });
  expect(screen.queryByRole("dialog")).toBeNull();
});

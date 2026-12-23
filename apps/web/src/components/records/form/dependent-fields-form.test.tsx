// @vitest-environment jsdom
import { CustomizationService } from "@crm/core/customization";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { leadsScreenDefinition } from "@/modules/leads/definition";
import { render } from "@/test/render";
import { RecordFormScreen } from "./record-form-screen";

afterEach(() => cleanup());

test("a child offers the mapped values and is emptied, with a note, when its parent moves on", async () => {
  const ctx = {
    orgId: "dependent-fields-form",
    orgSlug: "mappings",
    orgName: "Mappings",
    userId: "mapping-user",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  const port = fixtureCustomizationPort();
  await new CustomizationService(ctx, port, true).execute(
    "Leads",
    {
      expectedRevision: port.revision(ctx.orgId, "Leads"),
      command: {
        type: "fieldDependency.save",
        rule: {
          parent: "field:Lead_Source",
          child: "field:Lead_Status",
          values: { "Cold Call": ["Contacted"], "Trade Show": ["Pre-Qualified"] },
        },
      },
    },
    ["fieldDependency.save"],
  );
  const record = await fixture.create("Leads", {
    Last_Name: "Synthetic",
    Company: "Example",
    Lead_Source: "Cold Call",
    Lead_Status: "Contacted",
  });
  const service = createClientRecordService(fixture, {
    listUsers: async () => [{ userId: ctx.userId, name: "Example User", email: "r@example.test" }],
  });
  const visited: string[] = [];
  const user = userEvent.setup();
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <RecordFormScreen
        recordId={record.id}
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
  await screen.findByRole("heading", { name: "Edit Lead" });
  const row = (name: string) =>
    document.querySelector<HTMLElement>(`[data-form-field="${name}"]`) as HTMLElement;
  const open = (name: string) => user.click(within(row(name)).getByRole("button"));
  const offered = () => screen.getAllByRole("option").map((option) => option.textContent);

  await open("Lead_Status");
  expect(offered()).toEqual(["-None-", "Contacted"]);
  await user.keyboard("{Escape}");
  await open("Lead_Source");
  await user.click(screen.getByRole("option", { name: "Trade Show" }));
  expect(within(row("Lead_Status")).getByText(/Cleared: the value does not fit/)).toBeDefined();
  await open("Lead_Status");
  expect(offered()).toEqual(["-None-", "Pre-Qualified"]);
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(visited).toHaveLength(1));
  expect((await fixture.get("Leads", record.id)).fields).toMatchObject({
    Lead_Source: "Trade Show",
    Lead_Status: null,
  });
});

import { randomUUID } from "node:crypto";
import { type SQL, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { addTestFields, fieldBase } from "../../customization/test-fields";
import { withOrg } from "../../tenancy";
import type { OrgContext } from "../../tenancy/types";
import { createTestOrganization } from "../../testing";
import type { ScoringRule } from "../scoring";
import type { AssignmentThreshold } from "../thresholds";
import { fieldUses } from "./field-uses";
import { fixtureCustomizationPort } from "./metadata-projection";
import { forgetRecordStoresForTests, loadedStore } from "./open-store";

beforeEach(() => forgetRecordStoresForTests());

const zone = { ...fieldBase, apiName: "Zone", label: "Zone", dataType: "text" as const };
const is = (field: string) => ({ field, operator: "is", value: "north" });
const json = (value: unknown) => sql`${JSON.stringify(value)}::jsonb`;

async function organization(module = "Leads") {
  const { ctx } = await createTestOrganization();
  await addTestFields(ctx, module, [zone]);
  const { fields } = await fixtureCustomizationPort().readEffective(ctx.orgId, module);
  const id = fields.find(({ apiName }) => apiName === "Zone")?.id ?? "";
  const valueUses = (...values: string[]) => fieldUses(ctx, module, id, { values });
  return { ctx, uses: () => fieldUses(ctx, module, id), valueUses };
}

/** Rows of one definition that names `field`, straight into its tables. */
const DEFINITIONS: Record<string, (ctx: OrgContext, field: string) => SQL[]> = {
  splitView: ({ orgId, userId }, field) => [
    sql`INSERT INTO split_views (organization_id, module, created_by, name, basis, per_part, parts, access)
      VALUES (${orgId}, 'Leads', ${userId}, 'It', 'criteria', 10,
        ${json([{ name: "A", criteria: is(field) }])}, 'only_me')`,
  ],
  workQueue: ({ orgId, userId }, field) => [
    sql`INSERT INTO work_queue_views (organization_id, created_by, name, access, queues)
      VALUES (${orgId}, ${userId}, 'It', 'only_me', ${json([{ module: "Leads", criteria: is(field) }])})`,
  ],
  report: ({ orgId, userId }, field) => [
    sql`INSERT INTO report_definitions
        (organization_id, name, description, module, columns, idempotency_key, created_by, updated_by)
      VALUES (${orgId}, 'It', '', 'Leads', ${json([field])}, 'k', ${userId}, ${userId})`,
  ],
  dashboard: ({ orgId, userId }, field) => [
    sql`INSERT INTO dashboards
        (organization_id, name, description, access, components, idempotency_key, created_by, updated_by)
      VALUES (${orgId}, 'It', '', 'everyone',
        ${json([{ type: "kpi", module: "Leads", criteria: { all: [is(field)] } }])}, 'k', ${userId}, ${userId})`,
  ],
  workflow: ({ orgId, userId }, field) => [
    sql`INSERT INTO workflow_rules
        (organization_id, module, name, position, trigger, branches, created_by, updated_by)
      VALUES (${orgId}, 'Leads', 'It', 0, ${json({ type: "create" })},
        ${json([{ criteria: is(field), instant: [] }])}, ${userId}, ${userId})`,
  ],
  assignmentRule: ({ orgId, userId }, field) => [
    sql`INSERT INTO assignment_rules (organization_id, module, name, entries, created_by, updated_by)
      VALUES (${orgId}, 'Leads', 'It', ${json([{ criteria: is(field) }])}, ${userId}, ${userId})`,
  ],
  approval: ({ orgId, userId }, field) => [
    sql`INSERT INTO approval_processes (organization_id, kind, name, module, trigger, steps, on_reject, created_by)
      VALUES (${orgId}, 'approval', 'It', 'Leads', 'create', ${json([{}])},
        ${json([{ type: "field_update", field, value: "x" }])}, ${userId})`,
  ],
  review: ({ orgId, userId }, field) => [
    sql`INSERT INTO approval_processes
        (organization_id, kind, name, module, trigger, steps, review_fields, created_by)
      VALUES (${orgId}, 'review', 'It', 'Leads', 'create', ${json([{}])}, ${json([field])}, ${userId})`,
  ],
  cadence: ({ orgId, userId }, field) => {
    const id = randomUUID();
    return [
      sql`INSERT INTO cadences (id, organization_id, name, module, created_by, updated_by)
        VALUES (${id}, ${orgId}, 'It', 'Leads', ${userId}, ${userId})`,
      sql`INSERT INTO cadence_versions (organization_id, cadence_id, number, exit_rules)
        VALUES (${orgId}, ${id}, 1, ${json([{ criteria: is(field) }])})`,
    ];
  },
  journey: ({ orgId, userId }, field) => {
    const id = randomUUID();
    return [
      sql`INSERT INTO journeys (id, organization_id, name, module, created_by, updated_by)
        VALUES (${id}, ${orgId}, 'It', 'Leads', ${userId}, ${userId})`,
      sql`INSERT INTO journey_versions (organization_id, journey_id, number, transitions)
        VALUES (${orgId}, ${id}, 1, ${json([{ criteria: is(field) }])})`,
    ];
  },
  webform: ({ orgId, userId }, field) => {
    const id = randomUUID();
    return [
      sql`INSERT INTO webforms (id, organization_id, name, module, created_by, updated_by)
        VALUES (${id}, ${orgId}, 'It', 'Leads', ${userId}, ${userId})`,
      sql`INSERT INTO webform_versions (organization_id, form_id, number, fields)
        VALUES (${orgId}, ${id}, 1, ${json([{ fieldApiName: field, label: "Bölge" }])})`,
    ];
  },
  autoResponse: ({ orgId, userId }, field) => [
    sql`INSERT INTO webform_auto_response_rules
        (organization_id, module, name, criteria, created_by, updated_by)
      VALUES (${orgId}, 'Leads', 'It', ${json(is(field))}, ${userId}, ${userId})`,
  ],
  portal: ({ orgId, userId }, field) => {
    const id = randomUUID();
    return [
      sql`INSERT INTO portals (id, organization_id, name, slug, created_by, updated_by)
        VALUES (${id}, ${orgId}, 'P', ${`p-${id.slice(0, 8)}`}, ${userId}, ${userId})`,
      sql`INSERT INTO portal_user_types (organization_id, portal_id, name, modules, created_by, updated_by)
        VALUES (${orgId}, ${id}, 'It', ${json({ Leads: { enabled: true, fields: [{ apiName: field, mode: "view" }] } })},
          ${userId}, ${userId})`,
    ];
  },
  wizard: ({ orgId, userId }, field) => [
    sql`INSERT INTO wizards (organization_id, name, module, layout_id, definition, created_by, updated_by)
      VALUES (${orgId}, 'It', 'Leads', 'l', ${json({ screens: [{ fields: [{ field }] }] })}, ${userId}, ${userId})`,
  ],
  canvas: ({ orgId }, field) => [
    sql`INSERT INTO canvas_designs (organization_id, kind, module, layout_id, name, definition)
      VALUES (${orgId}, 'detail', 'Leads', 'l', 'It', ${json({ sections: [{ items: [{ field }] }] })})`,
  ],
  component: ({ orgId, userId }, field) => [
    sql`WITH made AS (
        INSERT INTO ui_components
          (organization_id, name, name_key, api_name, draft, created_by, updated_by)
        VALUES (${orgId}, 'It', 'it', 'It', '{}', ${userId}, ${userId}) RETURNING id)
      INSERT INTO ui_component_places
        (organization_id, component_id, kind, target, title, arguments, created_by)
      SELECT ${orgId}, id, 'record', 'Leads', 'It', ${json({ value: { kind: "field", field } })}, ${userId}
        FROM made`,
  ],
  emailTemplate: ({ orgId, userId }, field) => [
    sql`INSERT INTO email_templates
        (organization_id, module, name, status, visibility, body_html, created_by, modified_by)
      VALUES (${orgId}, 'Leads', 'It', 'active', 'public', ${`<p>\${Leads.${field}}</p>`}, ${userId}, ${userId})`,
  ],
  inventoryTemplate: ({ orgId, userId }, field) => [
    sql`INSERT INTO inventory_templates
        (organization_id, module, name, definition, visibility, created_by)
      VALUES (${orgId}, 'Leads', 'It', ${json({ body: [{ type: "field", field: `Leads.${field}` }] })},
        'public', ${userId})`,
  ],
  kiosk: ({ orgId, userId }, field) => [
    sql`INSERT INTO kiosks (organization_id, name, name_key, api_name, module, draft, created_by, updated_by)
      VALUES (${orgId}, 'It', 'it', 'It', 'Leads', ${json({
        elements: [
          {
            kind: "screen",
            id: "s",
            items: [{ kind: "text", id: "t", text: `\${current.${field}}` }],
          },
        ],
      })}, ${userId}, ${userId})`,
  ],
};

describe("uses of a field", () => {
  it.each(Object.entries(DEFINITIONS))("finds it in a %s", async (kind, rows) => {
    const { ctx, uses } = await organization();
    const insert = (field: string) =>
      withOrg(ctx, async (tx) => {
        for (const row of rows(ctx, field)) await tx.execute(row);
      });
    await insert("Zone");
    expect(await uses()).toEqual([{ kind, name: "It" }]);
  });

  it("does not take the same field name of other modules, or of nothing at all, for a use", async () => {
    const { ctx, uses } = await organization();
    await withOrg(ctx, async (tx) => {
      for (const [kind, rows] of Object.entries(DEFINITIONS))
        for (const row of rows(ctx, kind === "portal" ? "Email" : "Company")) await tx.execute(row);
    });
    expect(await uses()).toEqual([]);
  });

  it("finds it in a letter about a record that is linked to one with the field", async () => {
    const { ctx, uses } = await organization("Accounts");
    const letter = (name: string, html: string) =>
      withOrg(ctx, (tx) =>
        tx.execute(sql`INSERT INTO inventory_templates
            (organization_id, use, module, name, definition, visibility, created_by)
          VALUES (${ctx.orgId}, 'merge', 'Contacts', ${name}, ${json({ kind: "html", html })},
            'public', ${ctx.userId})`),
      );
    await letter("Own", `\${Contacts.Zone}`);
    expect(await uses()).toEqual([]);
    await letter("It", `\${Contacts__Account_Name.Zone}`);
    expect(await uses()).toEqual([{ kind: "inventoryTemplate", name: "It" }]);
    const lookup = fixtureCustomizationPort()
      .readEffectiveSync(ctx.orgId, "Contacts")
      .fields.find(({ apiName }) => apiName === "Account_Name");
    expect(await fieldUses(ctx, "Contacts", lookup?.id ?? "")).toContainEqual({
      kind: "inventoryTemplate",
      name: "It",
    });
  });

  it("finds it in a forecast that is still open", async () => {
    const { ctx, uses } = await organization("Deals");
    await withOrg(ctx, (tx) =>
      tx.execute(sql`INSERT INTO forecasts (organization_id, name, model, measure, revenue_field, unit,
          fiscal_year, number, from_day, to_day, criteria, created_by)
        VALUES (${ctx.orgId}, 'It', 'top_down', 'revenue', 'Amount', 'quarter', 2026, 1,
          '2026-01-01', '2026-03-31', ${json(is("Zone"))}, ${ctx.userId})`),
    );
    expect(await uses()).toEqual([{ kind: "forecast", name: "It" }]);
  });

  it("finds it in the chart of a report that does not list it", async () => {
    const { ctx, uses } = await organization();
    await withOrg(ctx, async (tx) => {
      for (const row of DEFINITIONS.report?.(ctx, "Company") ?? []) await tx.execute(row);
      await tx.execute(sql`INSERT INTO report_charts (organization_id, report_id, chart, updated_by)
        SELECT organization_id, id::text, ${json({ type: "column", field: "Zone" })}, created_by
        FROM report_definitions WHERE organization_id = ${ctx.orgId}`);
    });
    expect(await uses()).toEqual([{ kind: "report", name: "It" }]);
  });

  it("finds it in scoring rules and assignment thresholds, which live with the records", async () => {
    const { ctx, uses } = await organization();
    const store = loadedStore(ctx.orgId);
    if (!store) throw new Error("The record state is not open.");
    const rule = {
      ...{ id: "r", name: "Region", module: "Leads", active: true, signalRules: [] },
      fieldRules: [{ criteria: is("Zone"), points: 5 }],
    } as unknown as ScoringRule;
    store.scoringRules = new Map([["r", rule]]);
    store.thresholds = new Map([
      ["t", { id: "t", module: "Leads", criteria: is("Zone") } as unknown as AssignmentThreshold],
    ]);
    expect(await uses()).toEqual([
      { kind: "threshold", name: "", module: "Leads" },
      { kind: "scoringRule", name: "Region" },
    ]);
  });

  it("finds it in the formula of another field", async () => {
    const { ctx, uses } = await organization();
    await addTestFields(ctx, "Leads", [
      {
        ...{ ...fieldBase, readOnly: true, massUpdate: false },
        ...{ apiName: "Zone_Text", label: "Zone Text", dataType: "text" },
        formula: { expression: `Upper(\${Zone})`, blank: "empty" },
      },
    ]);
    expect(await uses()).toEqual([{ kind: "formula", name: "Zone Text" }]);
  });
});

describe("uses of a value", () => {
  it.each([
    ...["splitView", "workQueue", "dashboard", "workflow", "assignmentRule"],
    ...["cadence", "journey", "autoResponse"],
  ])("finds it in a %s, and no other value of the field", async (kind) => {
    const { ctx, valueUses } = await organization();
    await withOrg(ctx, async (tx) => {
      for (const row of DEFINITIONS[kind]?.(ctx, "Zone") ?? []) await tx.execute(row);
    });
    expect(await valueUses("south")).toEqual([]);
    expect(await valueUses("south", "north")).toEqual([{ kind, name: "It" }]);
  });

  it("finds it where a process has a state for it or a condition of a report asks for it", async () => {
    const { ctx, valueUses } = await organization();
    await withOrg(ctx, (tx) =>
      tx.execute(sql`INSERT INTO report_definitions (organization_id, name, description, module,
          columns, criteria, idempotency_key, created_by, updated_by)
        VALUES (${ctx.orgId}, 'It', '', 'Leads', ${json(["Company"])}, ${json(is("Zone"))}, 'k',
          ${ctx.userId}, ${ctx.userId})`),
    );
    const store = loadedStore(ctx.orgId);
    if (!store) throw new Error("The record state is not open.");
    const states = [{ value: "north", x: 0, y: 0 }];
    store.blueprints = new Map([
      [
        "b",
        {
          ...{ id: "b", name: "Path", module: "Leads", field: "Zone" },
          ...{ draft: { states, transitions: [] }, published: null },
        } as never,
      ],
    ]);
    expect(await valueUses("south")).toEqual([]);
    expect(await valueUses("north")).toEqual([
      { kind: "report", name: "It" },
      { kind: "blueprint", name: "Path" },
    ]);
  });

  it("does not take the same word for another field for a use", async () => {
    const { ctx, valueUses } = await organization();
    await withOrg(ctx, async (tx) => {
      for (const row of DEFINITIONS.workflow?.(ctx, "Company") ?? []) await tx.execute(row);
    });
    expect(await valueUses("north")).toEqual([]);
  });

  it("finds it in what a whole dashboard can be narrowed by", async () => {
    const { ctx, uses } = await organization();
    await withOrg(ctx, async (tx) => {
      for (const row of DEFINITIONS.dashboard?.(ctx, "Company") ?? []) await tx.execute(row);
      await tx.execute(sql`UPDATE dashboards SET filter = ${json({ module: "Leads", fields: ["Zone"] })}
        WHERE organization_id = ${ctx.orgId}`);
    });
    expect(await uses()).toEqual([{ kind: "dashboard", name: "It" }]);
  });

  it("finds it in quotes in a formula of the field", async () => {
    const { ctx, valueUses } = await organization();
    await addTestFields(ctx, "Leads", [
      {
        ...{ ...fieldBase, readOnly: true, massUpdate: false },
        ...{ apiName: "Zone_Text", label: "Zone Text", dataType: "text" },
        formula: { expression: `If(\${Zone} == 'north', 'Up', 'Down')`, blank: "empty" },
      },
    ]);
    expect(await valueUses("north")).toEqual([{ kind: "formula", name: "Zone Text" }]);
    expect(await valueUses("east")).toEqual([]);
  });
});

it("names a form template with a destination mapping and a home that uses a Canvas list", async () => {
  const { ctx, uses } = await organization();
  const [template, listing] = [randomUUID(), randomUUID()];
  await withOrg(ctx, async (tx) => {
    await tx.execute(sql`INSERT INTO canvas_designs (organization_id, id, kind, module, layout_id, list_style, name, definition)
      VALUES (${ctx.orgId}, ${template}, 'templates', 'Contacts', 'layout', NULL, 'Mapped form', '{}'),
        (${ctx.orgId}, ${listing}, 'list', 'Leads', NULL, 'tile', 'List', ${json({ nodes: { p1: { field: "Zone" } } })})`);
    await tx.execute(sql`INSERT INTO canvas_template_views (organization_id, template_id, module, layout_id, draft)
      VALUES (${ctx.orgId}, ${template}, 'Leads', 'layout', ${json({ fields: { p1: { source: "Region", target: "Zone" } } })})`);
    await tx.execute(sql`INSERT INTO canvas_designs (organization_id, kind, module, name, definition)
      VALUES (${ctx.orgId}, 'home', 'Home', 'Home with list',
        ${json({ nodes: { p1: { type: "homeComponent", component: { canvasId: listing } } } })})`);
  });
  const canvasUses = (await uses()).filter(({ kind }) => kind === "canvas").map(({ name }) => name);
  expect(canvasUses).toEqual(expect.arrayContaining(["Mapped form", "List", "Home with list"]));
});

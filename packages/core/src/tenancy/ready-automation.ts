import { schema } from "@crm/db";
import { sql } from "drizzle-orm";
import type { WorkflowRuleInput } from "../automation/model";
import type { JourneyAction, JourneyState } from "../journeys/types";
import { insertReadyPathFinder } from "../path-finder";
import type { Transaction } from "./types";

const bigDealRule = (templateId: string | undefined): WorkflowRuleInput => ({
  module: "Deals",
  name: "Big Deal Rule",
  description: "",
  active: true,
  trigger: { kind: "record", on: "create_or_edit", repeat: false },
  branches: [
    {
      criteria: {
        rows: [
          { field: "Amount", comparator: "greater_equal", value: 1000 },
          { field: "Probability", comparator: "equal", value: 100 },
        ],
        pattern: "1 and 2",
      },
      actions: [
        {
          kind: "email",
          recipients: [{ kind: "record_owner" }],
          subject: "Big Deal Alert",
          // Used only while the organization has no template of this name.
          body: "A deal with a large amount was won.",
          ...(templateId ? { templateId } : {}),
        },
      ],
      scheduled: [],
    },
  ],
});

const JOURNEYS: readonly { name: string; action: JourneyAction }[] = [
  {
    name: "Qualify Leads through Call",
    action: {
      id: "action_call",
      kind: "call",
      timing: "immediate",
      subject: "Qualification call",
      callType: "Outbound",
    },
  },
  {
    name: "Qualify Leads through Email",
    action: { id: "action_email", kind: "email", timing: "immediate", templateId: null },
  },
];

/** The automation every new organization starts with: one active rule, the rest as drafts. */
export async function insertReadyAutomation(
  tx: Transaction,
  organizationId: string,
  userId: string,
): Promise<void> {
  const template = await tx.execute(sql`SELECT id FROM email_templates
    WHERE organization_id = ${organizationId} AND module = 'Deals' AND name = 'Big Deal Alert' LIMIT 1`);
  const rule = bigDealRule((template.rows[0] as { id: string } | undefined)?.id);
  await tx.execute(sql`INSERT INTO workflow_rules (organization_id, module, name, description, active,
      trigger, branches, position, created_by, updated_by)
    VALUES (${organizationId}, ${rule.module}, ${rule.name}, ${rule.description}, ${rule.active},
      ${JSON.stringify(rule.trigger)}::jsonb, ${JSON.stringify(rule.branches)}::jsonb, 1,
      ${userId}, ${userId})`);
  for (const { name, action } of JOURNEYS) {
    const [journey] = await tx
      .insert(schema.journeys)
      .values({ organizationId, name, module: "Leads", createdBy: userId, updatedBy: userId })
      .returning({ id: schema.journeys.id });
    if (!journey) throw new Error("Journey insert returned no row");
    const start: JourneyState = {
      id: "state_start",
      name: "Start",
      isStart: true,
      actions: [action],
      deadline: null,
    };
    const [version] = await tx
      .insert(schema.journeyVersions)
      .values({ organizationId, journeyId: journey.id, number: 1, states: [start] })
      .returning({ id: schema.journeyVersions.id });
    await tx
      .update(schema.journeys)
      .set({ draftVersionId: version?.id })
      .where(sql`organization_id = ${organizationId} AND id = ${journey.id}`);
  }
  await insertReadyPathFinder(tx, organizationId);
}

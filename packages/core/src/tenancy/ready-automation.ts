import { schema } from "@crm/db";
import { sql } from "drizzle-orm";
import type { WorkflowRuleInput } from "../automation/model";
import type { JourneyState } from "../journeys/types";
import { insertReadyPathFinder } from "../path-finder/ready";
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

/**
 * States only: the steps between them wait for calls and opened e-mails, which journeys do not hear
 * of here. The drafts are to be completed before they can start.
 */
const JOURNEYS: readonly { name: string; states: readonly string[] }[] = [
  {
    name: "Qualify Leads through Call",
    states: [
      "Lead Created",
      "Call Scheduled",
      "Attempted to Contact",
      "Scheduled Call missed",
      "Attempted to call second",
      "Lead contacted us",
      "Lead was Contacted",
      "Contact Created",
    ],
  },
  {
    name: "Qualify Leads through Email",
    states: [
      "Lead Created",
      "Attempted to Contact Lead",
      "Email Followup 1",
      "Email Followup 2",
      "Lead opened Email",
      "Lead Clicked on Email",
      "Junk Lead",
    ],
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
  for (const { name, states } of JOURNEYS) {
    const [journey] = await tx
      .insert(schema.journeys)
      .values({ organizationId, name, module: "Leads", createdBy: userId, updatedBy: userId })
      .returning({ id: schema.journeys.id });
    if (!journey) throw new Error("Journey insert returned no row");
    const stored = states.map(
      (state, index): JourneyState => ({
        id: index === 0 ? "state_start" : `state_${index + 1}`,
        name: state,
        isStart: index === 0,
        actions: [],
        deadline: null,
      }),
    );
    const [version] = await tx
      .insert(schema.journeyVersions)
      .values({ organizationId, journeyId: journey.id, number: 1, states: stored })
      .returning({ id: schema.journeyVersions.id });
    await tx
      .update(schema.journeys)
      .set({ draftVersionId: version?.id })
      .where(sql`organization_id = ${organizationId} AND id = ${journey.id}`);
  }
  await insertReadyPathFinder(tx, organizationId);
}

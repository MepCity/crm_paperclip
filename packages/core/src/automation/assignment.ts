import { sql } from "drizzle-orm";
import { isUuid, rowsOf } from "../approvals/shared";
import type { FieldDefinition, FieldValue } from "../records/contract";
import { matches } from "../records/fixture/query";
import type { ChosenOwner } from "../records/thresholds";
import { automationTx, calendarOf } from "./database";
import { criteriaTree } from "./model";
import { expandPeople } from "./people";
import { assignmentRow } from "./rows";

export interface AssignmentPick {
  userId: string;
  /** For the write, so that the assignment thresholds of the module hold for it. */
  chosen: ChosenOwner;
  /** Gives the turn back when the record could not be saved. */
  release(): Promise<void>;
}

/**
 * The owner an assignment rule gives a record: the first matching entry decides, and its people
 * take turns. The turn is stored under a row lock in a transaction of its own, so parallel
 * requests and restarts keep the order. Null when the rule is off, belongs to another module or
 * nobody fits; the caller then keeps its own default.
 */
export async function pickOwner(
  orgId: string,
  input: {
    module: string;
    ruleId: string;
    fields: Readonly<Record<string, FieldValue>>;
    definitions: readonly FieldDefinition[];
    userId: string;
    now: Date;
  },
): Promise<AssignmentPick | null> {
  if (!isUuid(input.ruleId)) return null;
  return automationTx(orgId, async (tx) => {
    const row = rowsOf(
      await tx.execute(sql`SELECT * FROM assignment_rules
        WHERE organization_id = ${orgId} AND id = ${input.ruleId} AND active
          AND module = ${input.module}`),
    )[0];
    if (!row) return null;
    const rule = assignmentRow(row);
    const byName = new Map(input.definitions.map((field) => [field.apiName, field]));
    const record = { id: "", fields: { ...input.fields } };
    const [organization] = rowsOf(
      await tx.execute(
        sql`SELECT time_zone, business_hours, fiscal_year FROM organizations WHERE id = ${orgId}`,
      ),
    );
    const calendar = calendarOf(organization);
    const chosen = { ruleId: rule.id, calendar };
    const runtime = {
      userId: input.userId,
      now: input.now,
      timeZone: calendar.timeZone,
      fiscalYear: calendar.fiscalYear,
    };
    const entry = rule.entries.find(({ criteria }) => {
      const tree = criteriaTree(criteria);
      return !tree || matches(record, tree, runtime, byName);
    });
    const people = entry ? await expandPeople(tx, orgId, entry.recipients) : [];
    if (!entry || people.length === 0) {
      const [fallback] = rule.defaultOwnerId
        ? await expandPeople(tx, orgId, [{ kind: "user", id: rule.defaultOwnerId }])
        : [];
      return fallback ? { userId: fallback, chosen, release: async () => {} } : null;
    }
    const turn = sql`organization_id = ${orgId} AND rule_id = ${rule.id} AND entry_id = ${entry.id}`;
    await tx.execute(sql`INSERT INTO assignment_turns (organization_id, rule_id, entry_id)
      VALUES (${orgId}, ${rule.id}, ${entry.id}) ON CONFLICT DO NOTHING`);
    const last = rowsOf(
      await tx.execute(sql`SELECT last_user_id FROM assignment_turns WHERE ${turn} FOR UPDATE`),
    )[0]?.last_user_id as string | null;
    const userId = people[(people.indexOf(last ?? "") + 1) % people.length] as string;
    await tx.execute(sql`UPDATE assignment_turns SET last_user_id = ${userId} WHERE ${turn}`);
    return {
      userId,
      chosen,
      release: () =>
        automationTx(orgId, async (inner) => {
          await inner.execute(sql`UPDATE assignment_turns SET last_user_id = ${last}
            WHERE ${turn} AND last_user_id = ${userId}`);
        }),
    };
  });
}

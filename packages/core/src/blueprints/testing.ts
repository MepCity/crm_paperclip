import { randomUUID } from "node:crypto";
import { createFixtureRecordService, type FixtureRecordServiceOptions } from "../records/fixture";
import type { OrgContext } from "../tenancy/types";
import type { BlueprintDefinition, BlueprintTransition } from "./model";
import { BlueprintSetup } from "./setup";

/** A fresh organization in memory. */
export const testOrg = (userId: string = randomUUID()): OrgContext => ({
  orgId: randomUUID(),
  orgSlug: "test",
  orgName: "Test",
  userId,
  role: "admin",
  timeZone: "UTC",
});

export const testRecords = (ctx: OrgContext, options: FixtureRecordServiceOptions = {}) =>
  createFixtureRecordService(ctx, { system: true, ...options });

export const testSetup = (now?: () => Date) =>
  new BlueprintSetup({
    assertManager: async () => {},
    records: (ctx) => testRecords(ctx, now ? { now } : {}),
    assignmentRules: async () => [],
    ...(now ? { now } : {}),
  });

export const testTransition = (
  id: string,
  from: string[],
  to: string,
  rest: Partial<BlueprintTransition> = {},
): BlueprintTransition => ({
  id,
  name: id,
  color: "blue",
  description: "",
  common: from.length > 1,
  fromAll: false,
  from,
  to,
  x: 0,
  y: 0,
  before: { owners: [{ kind: "record_owner" }], criteria: null },
  during: [],
  after: [],
  ...rest,
});

/** Leads: none -> Contacted -> Pre-Qualified, and Contacted -> Junk Lead. */
export const testDefinition = (
  transitions: BlueprintTransition[] = [
    testTransition("call", [""], "Contacted"),
    testTransition("qualify", ["Contacted"], "Pre-Qualified"),
    testTransition("junk", ["Contacted"], "Junk Lead"),
  ],
  rest: Partial<BlueprintDefinition> = {},
): BlueprintDefinition => ({
  criteria: null,
  continuous: false,
  states: [...new Set(transitions.flatMap(({ from, to }) => [...from, to]))].map((value) => ({
    value,
    x: 0,
    y: 0,
  })),
  transitions,
  ...rest,
});

/** A published, switched-on blueprint for leads. */
export async function publishTestBlueprint(
  setup: BlueprintSetup,
  ctx: OrgContext,
  definition = testDefinition(),
  name = "Leads process",
) {
  const { id, revision } = await setup.create(ctx, {
    name,
    description: "",
    module: "Leads",
    field: "Lead_Status",
    criteria: definition.criteria,
    continuous: definition.continuous,
  });
  const { blueprint } = await setup.publish(ctx, id, revision, {
    head: { name, description: "" },
    definition,
  });
  return blueprint;
}

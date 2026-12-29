import type { AppError } from "../errors";
import { createFixtureRecordService } from "../records/fixture";
import { LastRead } from "../records/last-read";
import type { OrgContext } from "../tenancy/types";
import { type FunctionRecords, recordGate } from "./records";

/** How code reaches records, for tests of what it reads and writes. */
export type Row = Record<string, unknown> & { id?: string };
export type Answer = {
  value?: Record<string, unknown> & { id: string; records: Record<string, unknown>[] };
  error?: { code: string; message: string };
};
export type Ask = (...request: unknown[]) => Promise<Answer>;
export type Records = ReturnType<typeof createFixtureRecordService>;

export const context = (orgId: string, userId: string): OrgContext => ({
  ...{ orgId, orgSlug: "read", orgName: "Read", userId, role: "admin" },
});
const gateOf = (ctx: OrgContext, records: () => FunctionRecords, own = false) =>
  recordGate({
    person: async () => ctx,
    records,
    ...(own ? { functions: { resolve: async () => null, remember: () => {} } } : {}),
    describeError: async (_ctx, error: AppError) => ({ message: error.message }),
  });
/** The two ways code reaches records: a widget asks with one gate a call, a function runs in one. */
export const ways: Record<string, (ctx: OrgContext, records?: () => FunctionRecords) => Ask> = {
  widget: (ctx, records = () => createFixtureRecordService(ctx)) => {
    const memory = new LastRead();
    return (...request) =>
      memory.ask(JSON.parse(JSON.stringify(request)), async (asked) =>
        JSON.parse(await gateOf(ctx, records).call(JSON.stringify(asked))),
      );
  },
  function: (ctx, records = () => createFixtureRecordService(ctx)) => {
    const gate = gateOf(ctx, records, true);
    return async (...request) => JSON.parse(await gate.call(JSON.stringify(request)));
  },
};

export const option = (name: string) => ({ displayValue: name, storedValue: name });
/** What code has that made its rows anew: no marks. */
export const bare = ({ $read: _, ...row }: Row): Row => row;

/** Numbers that are the same in every run. */
export function dice(seed: number) {
  let state = seed;
  const next = () => {
    state = (state * 1_664_525 + 1_013_904_223) % 2 ** 32;
    return state / 2 ** 32;
  };
  return {
    below: (count: number) => Math.floor(next() * count),
    chance: (share: number) => next() < share,
  };
}

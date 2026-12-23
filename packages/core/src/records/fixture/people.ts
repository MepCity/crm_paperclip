import type { OrgContext } from "../../tenancy/types";
import type { FieldDefinition, RecordData } from "../contract";
import { emailField } from "../person";
import type { FixtureModuleStore } from "./hooks";
import { openRecordStore, readyStore } from "./open-store";
import type { FixtureStore } from "./store";

/** The loaded records of an organization, without any access check: the caller decides that. */
export async function recordStoreOf(ctx: OrgContext): Promise<FixtureStore> {
  await openRecordStore(ctx);
  const store = readyStore(ctx, () => new Date());
  if (!store) throw new Error("Record state is unavailable");
  return store;
}

export interface Person {
  module: string;
  id: string;
  name: string;
  /** Lower case; empty when the record has no address. */
  email: string;
  /** In the recycle bin. */
  deleted: boolean;
}

export interface PeopleModule {
  module: string;
  nameField: string;
  fields: readonly Pick<FieldDefinition, "apiName" | "dataType">[];
}

export const addressOf = (value: unknown): string =>
  typeof value === "string" ? value.trim().toLowerCase() : "";

const rowsOf = (store: FixtureModuleStore | undefined): [RecordData, boolean][] => [
  ...[...(store?.records.values() ?? [])].map((row): [RecordData, boolean] => [row, false]),
  ...[...(store?.deletedRecords?.values() ?? [])].map((row): [RecordData, boolean] => [row, true]),
];

/** Records of people that `wanted` accepts, those in the recycle bin included. */
export function peopleIn(
  store: Pick<FixtureStore, "modules">,
  modules: readonly PeopleModule[],
  wanted: (person: { module: string; id: string; email: string }) => boolean,
): Person[] {
  const found: Person[] = [];
  for (const { module, nameField, fields } of modules) {
    const address = emailField(fields);
    for (const [row, deleted] of rowsOf(store.modules.get(module))) {
      const email = address ? addressOf(row.fields[address]) : "";
      if (wanted({ module, id: row.id, email }))
        found.push({
          module,
          id: row.id,
          name: String(row.fields[nameField] ?? ""),
          email,
          deleted,
        });
    }
  }
  return found;
}

/** One record, live or in the recycle bin. */
export function personIn(
  store: Pick<FixtureStore, "modules">,
  { module, nameField, fields }: PeopleModule,
  id: string,
): Person | null {
  const rows = store.modules.get(module);
  const live = rows?.records.get(id);
  const row = live ?? rows?.deletedRecords?.get(id);
  if (!row) return null;
  const address = emailField(fields);
  return {
    module,
    id,
    name: String(row.fields[nameField] ?? ""),
    email: address ? addressOf(row.fields[address]) : "",
    deleted: !live,
  };
}

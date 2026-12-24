import { memberIdsOf } from "../booking";
import type { FieldValue, RecordData } from "../contract";
import type { Territory } from "../territories";
import type { FixtureModuleStore } from "./hooks";

/** Somebody who leaves the organization runs no territory and belongs to none any more. */
export function withoutMember(
  territories: ReadonlyMap<string, Territory>,
  user: string,
  stamp: Pick<Territory, "updatedBy" | "updatedAt">,
): ReadonlyMap<string, Territory> {
  const inside = ({ managerId, memberIds }: Territory) =>
    managerId === user || memberIds.includes(user);
  if (![...territories.values()].some(inside)) return territories;
  return new Map(
    [...territories].map(([id, item]) => [
      id,
      inside(item)
        ? {
            ...item,
            managerId: item.managerId === user ? null : item.managerId,
            memberIds: item.memberIds.filter((member) => member !== user),
            // The rules stay as they are, so no record gets other territories (`changedAt`).
            revision: item.revision + 1,
            ...stamp,
          }
        : item,
    ]),
  );
}

const isIn = (record: RecordData, user: string) =>
  memberIdsOf(record.fields.Members).includes(user);
const without = (record: RecordData, user: string): RecordData => ({
  ...record,
  fields: {
    ...record.fields,
    Members: memberIdsOf(record.fields.Members).filter((id) => id !== user) as FieldValue,
  },
});

/** Whether a project names the person as a member, in the recycle bin too: it can come back. */
export const isProjectMember = (
  store: Pick<FixtureModuleStore, "records" | "deletedRecords"> | undefined,
  user: string,
): boolean =>
  [...(store?.records.values() ?? []), ...(store?.deletedRecords?.values() ?? [])].some((record) =>
    isIn(record, user),
  );

export function leaveProjects(store: FixtureModuleStore, user: string): void {
  for (const record of [...store.records.values()])
    if (isIn(record, user)) store.records.set(record.id, without(record, user));
  if (store.deletedRecords)
    store.deletedRecords = new Map(
      [...store.deletedRecords].map(([id, record]) => [
        id,
        isIn(record, user) ? without(record, user) : record,
      ]),
    );
}

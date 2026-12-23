import { getAccessSnapshot } from "@crm/core/access";
import type { OrgContext } from "@crm/core/records";
import type { CpqKind } from "@crm/core/records/cpq";
import { type CpqAction, CpqService, cpqPermitted } from "@crm/core/records/cpq/service";

/** The rules of one kind, with the rights of whoever asks. */
export const cpqRules = <Kind extends CpqKind>(ctx: OrgContext, kind: Kind): CpqService<Kind> =>
  new CpqService(ctx, kind, { access: getAccessSnapshot });

export type CpqRights = Record<Exclude<CpqAction, "view">, boolean>;
/** What the pages offer; the service checks each change again. */
export async function cpqRights(ctx: OrgContext, kind: CpqKind): Promise<CpqRights> {
  const may = (action: CpqAction) => cpqPermitted(ctx, kind, action, getAccessSnapshot);
  const [create, edit, remove] = await Promise.all([may("create"), may("edit"), may("delete")]);
  return { create, edit, delete: remove };
}

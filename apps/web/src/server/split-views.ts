import { listMembers, type OrgContext } from "@crm/core";
import { getAccessSnapshot, listRoleNames } from "@crm/core/access";
import { errorText, ForbiddenError, ValidationError } from "@crm/core/errors";
import type { ModuleMetadata } from "@crm/core/records";
import { criteriaFit } from "@crm/core/records/criteria-fit";
import {
  canSplitBy,
  createSplitViews,
  type SplitPart,
  type SplitView,
} from "@crm/core/split-views";
import { getRecordService } from "@/lib/records";
import { queueModuleGate } from "./work-queues";

async function openModule(ctx: OrgContext, module: string): Promise<ModuleMetadata> {
  if (!(await queueModuleGate(ctx))(module))
    throw new ForbiddenError(undefined, "permission_denied");
  return getRecordService(ctx).getModule(module);
}

/** What the reader's own field rights leave of a view. */
function readable({ fields }: ModuleMetadata, view: SplitView): SplitView {
  const visible = new Set(fields.map((field) => field.apiName));
  const field = fields.find((candidate) => candidate.apiName === view.field);
  const dividable = view.basis === "criteria" || (field !== undefined && canSplitBy(field));
  const parts = view.parts.map((part): SplitPart => {
    const columns = part.columns.filter((column) => visible.has(column));
    const known = part.criteria ? criteriaFit(part.criteria, fields) : dividable;
    return known ? { ...part, columns } : { columns: [], concealed: true };
  });
  const whole = !parts.some((part) => part.concealed);
  return {
    ...view,
    field: dividable ? view.field : null,
    parts,
    // Somebody who does not see the division would save it without knowing what it says.
    editable: view.editable && whole,
  };
}

const store = createSplitViews({
  async actor(ctx) {
    const snapshot = await getAccessSnapshot(ctx);
    const administrator = snapshot.profileKind === "administrator";
    return {
      roleId: snapshot.roleId,
      administrator,
      managesViews: administrator || snapshot.permissions.tools.manageViews,
    };
  },
  async checkSubjects(ctx, { userIds, roleIds }) {
    const [members, roles] = await Promise.all([listMembers(ctx), listRoleNames(ctx)]);
    if (
      userIds.some((id) => !members.some((member) => member.userId === id)) ||
      roleIds.some((id) => !roles.some((role) => role.id === id))
    )
      throw new ValidationError({
        sharing: [
          errorText(
            "splitSharingUnknown",
            "Share the split view only with users and roles of this organization.",
          ),
        ],
      });
  },
  async checkView(ctx, view, stored) {
    const { fields } = await openModule(ctx, view.module);
    const refused = () =>
      new ValidationError({
        parts: [
          errorText("splitFieldUnknown", "Choose fields and values that the module offers you."),
        ],
      });
    const known = new Set(fields.map((field) => field.apiName));
    // A column hidden from the editor stays: they never saw it and could not take it out.
    const kept = new Set(stored?.parts.flatMap((part) => part.columns));
    if (view.parts.some((part) => part.columns.some((name) => !known.has(name) && !kept.has(name))))
      throw refused();
    if (view.basis === "criteria") {
      if (view.parts.some(({ criteria }) => !criteria || !criteriaFit(criteria, fields)))
        throw refused();
      return;
    }
    const field = fields.find((candidate) => candidate.apiName === view.field);
    if (!field || !canSplitBy(field)) throw refused();
    const values = new Set<string | null | undefined>(
      field.dataType === "ownerlookup"
        ? (await listMembers(ctx)).map((member) => member.userId)
        : [null, ...(field.picklist ?? []).map((option) => option.storedValue)],
    );
    // An option or user that is gone may stay until it is taken out.
    if (stored?.field === view.field) for (const part of stored.parts) values.add(part.value);
    if (view.parts.some((part) => !values.has(part.value))) throw refused();
  },
  async reader(ctx, module) {
    const metadata = await openModule(ctx, module);
    return (view) => readable(metadata, view);
  },
});

export const listSplitViews = store.list;
export const removeSplitView = store.remove;
export const setDefaultSplitView = store.setDefault;
export async function createSplitView(ctx: OrgContext, body: unknown): Promise<SplitView> {
  return store.create(ctx, body);
}
export async function updateSplitView(
  ctx: OrgContext,
  viewId: string,
  body: unknown,
): Promise<SplitView> {
  const { revision, ...input } = (body ?? {}) as Record<string, unknown>;
  return store.update(ctx, viewId, input, revision);
}

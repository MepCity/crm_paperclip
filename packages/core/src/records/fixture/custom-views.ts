import { randomUUID } from "node:crypto";
import {
  type FieldErrors,
  ForbiddenError,
  NotFoundError,
  type Refusal,
  type RefusalCode,
  ValidationError,
} from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import { foldCase } from "../../text";
import { projectViewForViewer } from "../access-projection";
import type { Criteria, FieldDefinition, ListView, SortSpec } from "../contract";
import { criteriaRows } from "../criteria-pattern";
import {
  type CustomViewInput,
  MAX_VIEW_CRITERIA,
  VIEW_ACCESS,
  type ViewCategory,
  type ViewDetails,
  type ViewSharing,
} from "../custom-views";
import { validateCriteria, withLineItemFilterFields } from "./query";
import type { FixtureStore } from "./store";

/** A saved view of the organization; fields are API names, which never change. */
export interface CustomView extends ViewDetails {
  id: string;
  module: string;
  name: string;
  columns: readonly string[];
  criteria: Criteria | null;
  sort: SortSpec | null;
}

export interface ViewViewer {
  userId: string;
  /** Undefined for callers without a role, such as the system actor. */
  roleId?: string;
  administrator: boolean;
  /** `tools.manageViews` of the profile. */
  manages: boolean;
  hidden: ReadonlySet<string>;
}

const copy = <T>(value: T): T => structuredClone(value);
const MAX_NAME = 100;

export const viewUsesField = (view: Pick<CustomView, "criteria">, apiName: string) =>
  criteriaRows(view.criteria).some((row) => row.field === apiName);

function categoryOf(view: CustomView, viewer: ViewViewer): ViewCategory | undefined {
  const { sharing } = view;
  if (view.createdBy === viewer.userId) return "created_by_me";
  if (sharing.access === "everyone") return "public_views";
  if (
    sharing.access === "selected" &&
    (sharing.userIds.includes(viewer.userId) ||
      (viewer.roleId !== undefined && sharing.roleIds.includes(viewer.roleId)))
  )
    return "shared_with_me";
  return viewer.administrator ? "other_users_views" : undefined;
}

type Refuse = (
  field: string,
  message: string,
  code: RefusalCode,
  values?: Record<string, string>,
) => void;

function sharingOf(input: ViewSharing | undefined, refuse: Refuse): ViewSharing {
  const access = input?.access ?? "only_me";
  if (!(VIEW_ACCESS as readonly string[]).includes(access)) {
    refuse("sharing", "Choose who can see this view.", "view_sharing_missing");
    return { access: "only_me", userIds: [], roleIds: [] };
  }
  if (access !== "selected") return { access, userIds: [], roleIds: [] };
  const userIds = [...new Set(input?.userIds ?? [])];
  const roleIds = [...new Set(input?.roleIds ?? [])];
  if (!userIds.length && !roleIds.length)
    refuse("sharing", "Choose at least one user or role.", "view_sharing_missing");
  return { access, userIds, roleIds };
}

/**
 * Ready-made views filter by a few values that are not fields. A copy of such a view keeps those
 * conditions exactly as they are; nobody can write one of their own.
 */
function withoutReadyMade(
  criteria: Criteria,
  fields: ReadonlyMap<string, FieldDefinition>,
  ready: readonly Extract<Criteria, { field: string }>[],
): Criteria {
  if ("group" in criteria) {
    const group = criteria.group.map((child) => withoutReadyMade(child, fields, ready));
    return { ...criteria, group };
  }
  const kept =
    !fields.has(criteria.field) &&
    ready.some(
      (row) =>
        row.field === criteria.field &&
        row.comparator === criteria.comparator &&
        JSON.stringify(row.value) === JSON.stringify(criteria.value),
    );
  return kept ? { groupOperator: "and", group: [] } : criteria;
}

export function createFixtureCustomViews(
  ctx: OrgContext,
  now: () => Date,
  moduleOf: (module: string) => {
    fields: readonly FieldDefinition[];
    systemViews: readonly ListView[];
  },
  store: Pick<FixtureStore, "views" | "transact">,
) {
  const inModule = (module: string) =>
    [...store.views.values()].filter((view) => view.module === module);

  const present = (view: CustomView, category: ViewCategory, viewer: ViewViewer): ListView => {
    const known = new Set(moduleOf(view.module).fields.map((field) => field.apiName));
    const shown = {
      id: view.id,
      name: view.name,
      systemDefined: false,
      isDefault: false,
      // Columns of a deleted field disappear and come back when the field is restored.
      columns: view.columns.filter((name) => known.has(name)),
      criteria: view.criteria,
      sort: view.sort && known.has(view.sort.field) ? view.sort : null,
    } satisfies ListView;
    const masked = [...viewer.hidden].some((name) => viewUsesField(view, name));
    return {
      ...projectViewForViewer(shown, viewer.hidden),
      // The view keeps filtering, but its criteria would name the field and its value.
      ...(masked ? { criteria: null, criteriaHidden: true as const } : {}),
      category,
      editable: viewer.manages && (viewer.administrator || view.createdBy === viewer.userId),
      details: {
        sharing: view.sharing,
        createdBy: view.createdBy,
        createdTime: view.createdTime,
        modifiedBy: view.modifiedBy,
        modifiedTime: view.modifiedTime,
      },
    };
  };

  const find = (module: string, id: string, viewer: ViewViewer) => {
    const view = store.views.get(id);
    const category = view?.module === module ? categoryOf(view, viewer) : undefined;
    if (!view || !category) throw new NotFoundError("View not found.");
    return { view, category };
  };
  const editable = (module: string, id: string, viewer: ViewViewer) => {
    const { view } = find(module, id, viewer);
    if (!viewer.manages || (!viewer.administrator && view.createdBy !== viewer.userId))
      throw new ForbiddenError(undefined, "permission_denied");
    return view;
  };

  const checked = (
    module: string,
    input: CustomViewInput,
    viewer: ViewViewer,
    owner: string,
    current?: CustomView,
  ) => {
    const errors: FieldErrors = {};
    const refusals: Refusal[] = [];
    const refuse: Refuse = (field, message, code, values) => {
      errors[field] = [message];
      refusals.push(values ? { code, values } : { code });
    };
    const { fields, systemViews } = moduleOf(module);
    const byName = new Map(fields.map((field) => [field.apiName, field]));
    const usable = (name: string) => byName.has(name) && !viewer.hidden.has(name);
    const name = typeof input.name === "string" ? input.name.trim() : "";
    const taken = [
      ...systemViews,
      ...inModule(module).filter((view) => view.id !== current?.id && view.createdBy === owner),
    ].some((view) => foldCase(view.name) === foldCase(name));
    if (!name) refuse("name", "Enter a name.", "view_name_missing");
    else if (name.length > MAX_NAME) refuse("name", "Value is too long.", "view_name_too_long");
    else if (taken) refuse("name", "A view with this name already exists.", "view_name_taken");

    const columns = [...input.columns];
    if (!columns.length) refuse("columns", "Choose at least one column.", "view_columns_missing");
    else if (columns.some((column) => !usable(column)))
      refuse("columns", "Choose known field API names.", "view_columns_unknown");
    else if (new Set(columns).size !== columns.length)
      refuse("columns", "Choose each column once.", "view_columns_repeated");
    // Columns the editor cannot see stay in the view for everybody else.
    const unseen = (current?.columns ?? []).filter((column) => viewer.hidden.has(column));

    let criteria = current?.criteria ?? null;
    if (input.criteria !== undefined) {
      if ([...viewer.hidden].some((field) => current && viewUsesField(current, field)))
        throw new ForbiddenError(undefined, "field_forbidden");
      criteria = input.criteria;
      const rows = criteriaRows(criteria);
      if (rows.length > MAX_VIEW_CRITERIA)
        refuse("criteria", `Send at most ${MAX_VIEW_CRITERIA} criteria.`, "view_criteria_limit", {
          max: String(MAX_VIEW_CRITERIA),
        });
      if (rows.some((row) => viewer.hidden.has(row.field)))
        throw new ForbiddenError(undefined, "field_forbidden");
      if (criteria && rows.length)
        validateCriteria(
          withoutReadyMade(criteria, byName, [
            ...systemViews.flatMap((view) => criteriaRows(view.criteria)),
            ...criteriaRows(current?.criteria ?? null),
          ]),
          withLineItemFilterFields(byName),
        );
      else criteria = null;
    }
    const keepsSort = input.sort === null && current?.sort && viewer.hidden.has(current.sort.field);
    const sort = keepsSort ? (current?.sort ?? null) : input.sort;
    if (input.sort) {
      const field = usable(input.sort.field) ? byName.get(input.sort.field) : undefined;
      if (
        input.sort.field !== "id" &&
        (!field || field.acceptsJsonArray || ["ALARM", "RRULE", "subform"].includes(field.dataType))
      )
        refuse("sort", "Unknown sort field or order.", "view_sort_unknown");
    }
    const sharing = sharingOf(input.sharing, refuse);
    if (Object.keys(errors).length)
      throw new ValidationError(errors, undefined, "invalid", refusals);
    return copy({ name, columns: [...columns, ...unseen], criteria, sort, sharing });
  };

  return {
    list(module: string, viewer: ViewViewer): ListView[] {
      return inModule(module).flatMap((view) => {
        const category = categoryOf(view, viewer);
        return category ? [copy(present(view, category, viewer))] : [];
      });
    },
    /** Undefined when the view does not exist or the viewer may not know that it does. */
    get(module: string, id: string, viewer: ViewViewer): ListView | undefined {
      const view = store.views.get(id);
      const category = view?.module === module ? categoryOf(view, viewer) : undefined;
      return view && category ? copy(present(view, category, viewer)) : undefined;
    },
    /** What the view filters by, including criteria its viewer may not read. */
    criteria: (module: string, id: string, viewer: ViewViewer) =>
      find(module, id, viewer).view.criteria,
    create(module: string, input: CustomViewInput, viewer: ViewViewer) {
      if (!viewer.manages) throw new ForbiddenError(undefined, "permission_denied");
      return store.transact(() => {
        const at = now().toISOString();
        const view: CustomView = {
          id: randomUUID(),
          module,
          ...checked(module, input, viewer, ctx.userId),
          createdBy: ctx.userId,
          createdTime: at,
          modifiedBy: ctx.userId,
          modifiedTime: at,
        };
        store.views = new Map(store.views).set(view.id, view);
        return copy(present(view, "created_by_me", viewer));
      });
    },
    update(module: string, id: string, input: CustomViewInput, viewer: ViewViewer) {
      return store.transact(() => {
        const current = editable(module, id, viewer);
        const view: CustomView = {
          ...current,
          ...checked(module, input, viewer, current.createdBy, current),
          modifiedBy: ctx.userId,
          modifiedTime: now().toISOString(),
        };
        store.views = new Map(store.views).set(id, view);
        return copy(present(view, find(module, id, viewer).category, viewer));
      });
    },
    remove(module: string, id: string, viewer: ViewViewer) {
      return store.transact(() => {
        editable(module, id, viewer);
        const views = new Map(store.views);
        views.delete(id);
        store.views = views;
      });
    },
  };
}

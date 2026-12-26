import { randomUUID } from "node:crypto";
import { type RefusalKey, refusalText } from "../../customization/refusals";
import { type FieldErrorInput, ForbiddenError, NotFoundError, ValidationError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import { foldCase } from "../../text";
import { projectViewForViewer } from "../access-projection";
import type {
  Criteria,
  FieldDefinition,
  ListView,
  RelatedModuleFilter,
  SortSpec,
} from "../contract";
import { criteriaRows } from "../criteria-pattern";
import {
  type CustomViewInput,
  MAX_VIEW_CRITERIA,
  VIEW_ACCESS,
  type ViewCategory,
  type ViewDetails,
  type ViewSharing,
} from "../custom-views";
import { emailFilterFields } from "../outside-filters";
import {
  relatedFilterRelations,
  relatedFilterRowsOf,
  validateRelatedModules,
} from "../related-module-filters";
import { validateCriteria, withLineItemFilterFields } from "./query";
import type { FixtureStore } from "./store";

/** A saved view of the organization, with columns and criteria keyed by API name. */
export interface CustomView extends Omit<ViewDetails, "locked"> {
  id: string;
  module: string;
  name: string;
  columns: readonly string[];
  criteria: Criteria | null;
  /** Absent in views without any, and in those saved before there were such conditions. */
  relatedModules?: readonly RelatedModuleFilter[];
  sort: SortSpec | null;
  /** Absent in views saved before views could be locked. */
  locked?: boolean;
}

export interface ViewViewer {
  userId: string;
  /** Undefined for callers without a role, such as the system actor. */
  roleId?: string;
  administrator: boolean;
  /** `tools.manageViews` of the profile. */
  manages: boolean;
  /** Fields the viewer may not read, and among them those that no column can show either. */
  hidden: ReadonlySet<string>;
  absent: ReadonlySet<string>;
  /** The same for the fields of a related module. */
  hiddenOf(module: string): ReadonlySet<string>;
  /** Whether the profile shows the viewer a related module at all. */
  opens(module: string): boolean;
}

const copy = <T>(value: T): T => structuredClone(value);
const MAX_NAME = 100;

type ViewConditions = Pick<CustomView, "module" | "criteria" | "relatedModules">;
/** The fields a view filters by: those of its module and those of related records. */
const usedFields = (view: ViewConditions): [module: string, field: string][] => [
  ...criteriaRows(view.criteria).map(({ field }): [string, string] => [view.module, field]),
  ...(view.relatedModules ?? []).flatMap(({ module, criteria }) =>
    criteria.map(({ field }): [string, string] => [relatedFilterRelations[module].module, field]),
  ),
];
export const viewUsesField = (view: ViewConditions, module: string, apiName: string) =>
  usedFields(view).some(([owner, field]) => owner === module && field === apiName);
const isShut = (name: RelatedModuleFilter["module"], viewer: ViewViewer) => {
  const { module, outside } = relatedFilterRelations[name];
  return !outside && !viewer.opens(module);
};
/** Whether the view would tell its viewer about a field or a module that is hidden from them. */
const usesHidden = (view: ViewConditions, viewer: ViewViewer) =>
  view.relatedModules?.some(({ module }) => isShut(module, viewer)) ||
  usedFields(view).some(([module, field]) =>
    (module === view.module ? viewer.hidden : viewer.hiddenOf(module)).has(field),
  );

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

type Refuse = (field: string, key: RefusalKey, values?: Record<string, string>) => void;

function sharingOf(input: ViewSharing | undefined, refuse: Refuse): ViewSharing {
  const access = input?.access ?? "only_me";
  if (!(VIEW_ACCESS as readonly string[]).includes(access)) {
    refuse("sharing", "viewSharingMissing");
    return { access: "only_me", userIds: [], roleIds: [] };
  }
  if (access !== "selected") return { access, userIds: [], roleIds: [] };
  const userIds = [...new Set(input?.userIds ?? [])];
  const roleIds = [...new Set(input?.roleIds ?? [])];
  if (!userIds.length && !roleIds.length) refuse("sharing", "viewSharingMissing");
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
    const masked = usesHidden(view, viewer);
    return {
      ...projectViewForViewer(shown, viewer.hidden, viewer.absent),
      // The view keeps filtering, but its criteria would name the field and its value.
      ...(masked
        ? { criteria: null, criteriaHidden: true as const }
        : view.relatedModules
          ? { relatedModules: view.relatedModules }
          : {}),
      category,
      editable: viewer.manages && (viewer.administrator || view.createdBy === viewer.userId),
      details: {
        sharing: view.sharing,
        createdBy: view.createdBy,
        createdTime: view.createdTime,
        modifiedBy: view.modifiedBy,
        modifiedTime: view.modifiedTime,
        locked: view.locked ?? false,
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

  /** Only relations the module offers, on fields the author can see. */
  const relatedOf = (
    module: string,
    rows: readonly RelatedModuleFilter[],
    viewer: ViewViewer,
  ): readonly RelatedModuleFilter[] => {
    validateRelatedModules(rows);
    const offered = relatedFilterRowsOf(module).map(({ relation }) => relation);
    for (const { module: name, criteria } of rows) {
      const relation = relatedFilterRelations[name];
      if (!offered.includes(name))
        throw new ValidationError({ relatedModules: ["Choose a valid related module."] });
      if (isShut(name, viewer)) throw new ForbiddenError(undefined, "field_forbidden");
      const fields = relation.outside ? emailFilterFields : moduleOf(relation.module).fields;
      const byName = new Map(fields.map((field) => [field.apiName, field]));
      for (const criterion of criteria) {
        if (viewer.hiddenOf(relation.module).has(criterion.field))
          throw new ForbiddenError(undefined, "field_forbidden");
        validateCriteria(criterion, byName);
      }
    }
    return rows;
  };

  const checked = (
    module: string,
    input: CustomViewInput,
    viewer: ViewViewer,
    owner: string,
    current?: CustomView,
  ) => {
    const errors: FieldErrorInput = {};
    const refuse: Refuse = (field, key, values) => {
      errors[field] = [refusalText(key, values)];
    };
    const { fields, systemViews } = moduleOf(module);
    const byName = new Map(fields.map((field) => [field.apiName, field]));
    const usable = (name: string) => byName.has(name) && !viewer.absent.has(name);
    const name = typeof input.name === "string" ? input.name.trim() : "";
    const taken = [
      ...systemViews,
      ...inModule(module).filter((view) => view.id !== current?.id && view.createdBy === owner),
    ].some((view) => foldCase(view.name) === foldCase(name));
    if (!name) refuse("name", "viewNameMissing");
    else if (name.length > MAX_NAME) refuse("name", "viewNameTooLong");
    else if (taken) refuse("name", "viewNameTaken");

    const columns = [...input.columns];
    if (!columns.length) refuse("columns", "viewColumnsMissing");
    else if (columns.some((column) => !usable(column))) refuse("columns", "viewColumnsUnknown");
    else if (new Set(columns).size !== columns.length) refuse("columns", "viewColumnsRepeated");
    // Columns the editor cannot see stay in the view for everybody else.
    const unseen = (current?.columns ?? []).filter((column) => viewer.absent.has(column));

    if (
      current &&
      (input.criteria !== undefined || input.relatedModules !== undefined) &&
      usesHidden(current, viewer)
    )
      throw new ForbiddenError(undefined, "field_forbidden");
    let criteria = current?.criteria ?? null;
    if (input.criteria !== undefined) {
      criteria = input.criteria;
      const rows = criteriaRows(criteria);
      if (rows.length > MAX_VIEW_CRITERIA)
        refuse("criteria", "viewCriteriaLimit", {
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
    const relatedModules =
      input.relatedModules === undefined
        ? current?.relatedModules
        : relatedOf(module, input.relatedModules, viewer);
    const keepsSort = input.sort === null && current?.sort && viewer.hidden.has(current.sort.field);
    const sort = keepsSort ? (current?.sort ?? null) : input.sort;
    if (input.sort) {
      const field = viewer.hidden.has(input.sort.field) ? undefined : byName.get(input.sort.field);
      if (
        input.sort.field !== "id" &&
        (!field || field.acceptsJsonArray || ["ALARM", "RRULE", "subform"].includes(field.dataType))
      )
        refuse("sort", "viewSortUnknown");
    }
    const sharing = sharingOf(input.sharing, refuse);
    if (Object.keys(errors).length) throw new ValidationError(errors);
    return copy({
      name,
      columns: [...columns, ...unseen],
      criteria,
      relatedModules: relatedModules?.length ? relatedModules : undefined,
      sort,
      sharing,
      locked: sharing.access !== "only_me" && (input.locked ?? current?.locked ?? false),
    });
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
    /** Likewise for the related records. */
    relatedModules: (module: string, id: string, viewer: ViewViewer) =>
      find(module, id, viewer).view.relatedModules,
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
    async remove(
      module: string,
      id: string,
      viewer: ViewViewer,
      assertUnused?: (module: string, id: string) => Promise<void>,
    ) {
      editable(module, id, viewer);
      await assertUnused?.(module, id);
      return store.transact(() => {
        editable(module, id, viewer);
        const views = new Map(store.views);
        views.delete(id);
        store.views = views;
      });
    },
  };
}

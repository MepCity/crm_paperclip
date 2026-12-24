import { schema } from "@crm/db";
import { and, eq } from "drizzle-orm";
import { catalogueNameOf } from "../access/catalogue";
import type { InMemorySchemaCoordinator } from "../customization/coordinator";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RecordLockedError,
  ValidationError,
} from "../errors";
import { coveringMasks, masksFor, withMasks } from "../masking/access";
import type { FieldMask, MaskingSettings } from "../masking/model";
import { activeMasking } from "../masking/store";
import { withoutMasks } from "../masking/write";
import type {
  Criteria,
  FieldValue,
  PortalActorRef,
  RecordInput,
  SortSpec,
} from "../records/contract";
import { createFixtureRecordService, openRecordStore } from "../records/fixture";
import { fixtureModules } from "../records/fixture/registry";
import { OPEN_PICKLIST_FIELDS } from "../records/picklist-policy";
import {
  PORTAL_CASE_START,
  PORTAL_MAX_PER_PAGE,
  type PortalPredicate,
  type PortalSelectQuery,
  type PortalSelectResult,
  type PortalSelectRow,
} from "../records/portal-select";
import type { ChosenOwner } from "../records/thresholds";
import { type VisitorChoices, visitorChoices } from "../records/visitor-choices";
import type { RecordWriteObserver } from "../records/write-observer";
import { systemOrgContext, withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import type { PortalPrincipal } from "./auth/service";
import {
  isPortalExposable,
  moduleFields,
  PORTAL_MODULE_RULES,
  PORTAL_MODULES,
  type PortalModule,
  type PortalModuleConfig,
  type PortalModules,
  type PortalUserTypeSettings,
  portalModulesSchema,
  portalServerSetFields,
  portalUserTypeSettingsSchema,
} from "./matrix";

/**
 * Portal data access (ADR 0019a §3–§4). Every read and write goes through the portal query
 * builder below and the record service's portal actor. One body for every "not found":
 * missing id, other organisation, failed proof, recycle bin, module not enabled (§4.4).
 * The portal data API never answers 403.
 */
export const PORTAL_NOT_FOUND_BODY = Object.freeze({ message: "Not found." });

export type PortalDataFailure =
  | { ok: false; status: 404; body: typeof PORTAL_NOT_FOUND_BODY }
  | {
      ok: false;
      status: 422;
      body: { message: string; errors: Record<string, readonly string[]> };
      /** The refusal itself, for a caller that words it in the visitor's language. */
      error?: ValidationError;
    };

export type PortalDataResult<T> = { ok: true; status: 200 | 201; data: T } | PortalDataFailure;

export interface PortalListParams {
  page?: string | null;
  perPage?: string | null;
  sortBy?: string | null;
  sortOrder?: string | null;
  search?: string | null;
  /** JSON-encoded criteria over projected fields. */
  filters?: string | null;
}

export interface PortalListPage {
  data: readonly PortalSelectRow[];
  info: {
    page: number;
    per_page: number;
    more_records: boolean;
    sort_by: string;
    sort_order: "asc" | "desc";
  };
}

export interface PortalRecordBody {
  data: PortalSelectRow;
}

export interface PortalDataDeps {
  /** Automation and approval observers (ADR 0013), the same chain member writes use. */
  writeObserver?: (ctx: OrgContext) => RecordWriteObserver | undefined;
  /** The owner an assignment rule chooses (ADR 0013); without it the portal's creator owns cases. */
  assignOwner?: (
    orgId: string,
    module: string,
    ruleId: string,
    fields: RecordInput,
  ) => Promise<{ userId: string; chosen?: ChosenOwner } | null>;
  schema?: InMemorySchemaCoordinator;
  now?: () => Date;
}

/** Principal fields the data layer reads; the session (Portals A) supplies them. */
export type PortalDataPrincipal = Pick<
  PortalPrincipal,
  "orgId" | "portalId" | "identityId" | "userTypeId" | "displayName" | "recordId"
>;

/** Related lists: the child lookup that points at a portal parent record (§3 lookups only). */
const RELATED_FIELDS: Partial<Record<PortalModule, Partial<Record<PortalModule, string>>>> = {
  Accounts: {
    Contacts: "Account_Name",
    Deals: "Account_Name",
    Cases: "Account_Name",
    Quotes: "Account_Name",
    Invoices: "Account_Name",
  },
  Contacts: {
    Deals: "Contact_Name",
    Cases: "Related_To",
    Quotes: "Contact_Name",
    Invoices: "Contact_Name",
  },
};

const DEFAULT_PER_PAGE = 20;
const NOT_FOUND = { ok: false, status: 404, body: PORTAL_NOT_FOUND_BODY } as const;

function invalid(
  errors: Record<string, readonly string[]>,
  error?: ValidationError,
): PortalDataFailure {
  return {
    ok: false,
    status: 422,
    body: { message: "Check the highlighted fields.", errors },
    ...(error ? { error } : {}),
  };
}

/** A list the visitor fills in; the options carry their stored English or typed names. */
export interface PortalListField extends VisitorChoices {
  apiName: string;
  /** Several options can be chosen. */
  several: boolean;
  defaultValue: FieldValue;
  /** Of the options: the global set they come from and whether they go by name. */
  globalSet?: string;
  alphabetical?: true;
}

class PortalInvalid extends Error {
  constructor(readonly errors: Record<string, readonly string[]>) {
    super("invalid portal request");
  }
}

function isPortalModule(module: string): module is PortalModule {
  return (PORTAL_MODULES as readonly string[]).includes(module);
}

/** The §3 relationship proof of one module in the user type's scope. */
export function portalProof(module: PortalModule, config: PortalModuleConfig): PortalPredicate {
  const rule = PORTAL_MODULE_RULES[module];
  const terms: PortalPredicate[] = [];
  if (rule.contactLookup) terms.push({ op: "eq", field: rule.contactLookup, ref: "contact" });
  if (module === "Accounts") terms.push({ op: "eq", field: "id", ref: "contactAccount" });
  else if (config.scope === "account" && rule.accountLookup)
    terms.push({ op: "eq", field: rule.accountLookup, ref: "contactAccount" });
  const [only] = terms;
  if (terms.length === 1 && only) return only;
  return { op: "or", terms };
}

/** Projected columns that still exist and may be exposed (re-checked at query time). */
export function portalColumns(module: PortalModule, config: PortalModuleConfig): string[] {
  const defs = new Map(moduleFields(module).map((field) => [field.apiName, field]));
  return config.fields.flatMap((field) => {
    const def = defs.get(field.apiName);
    return def && isPortalExposable(def) ? [field.apiName] : [];
  });
}

function editableColumns(module: PortalModule, config: PortalModuleConfig): Set<string> {
  const columns = new Set(portalColumns(module, config));
  const serverSet = new Set(portalServerSetFields(module));
  return new Set(
    config.fields
      .filter((f) => f.mode === "edit" && columns.has(f.apiName) && !serverSet.has(f.apiName))
      .map((f) => f.apiName),
  );
}

function criteriaFields(criteria: Criteria, out: string[] = []): string[] {
  if ("group" in criteria) for (const item of criteria.group) criteriaFields(item, out);
  else out.push(criteria.field);
  return out;
}

function positiveInt(value: string | null | undefined, fallback: number, key: string): number {
  if (value === null || value === undefined || value === "") return fallback;
  if (!/^\d{1,6}$/.test(value)) throw new PortalInvalid({ [key]: ["Choose a positive integer."] });
  const parsed = Number(value);
  if (parsed < 1) throw new PortalInvalid({ [key]: ["Choose a positive integer."] });
  return parsed;
}

/** What a visitor meets of the masks of the organization: they have no profile that lifts one. */
interface PortalMasks {
  of(module: string): ReadonlyMap<string, FieldMask>;
  /** Fields that would tell a masked value. */
  absent(module: string): ReadonlySet<string>;
}
const VISITOR = { profileId: "", profileKind: "standard" as const, fieldAccess: new Map() };
function portalMasks(settings: MaskingSettings | undefined): PortalMasks | undefined {
  if (!settings) return undefined;
  const { masks, withheld } = masksFor(VISITOR, settings);
  return {
    of: (module) => coveringMasks({ masks }, module),
    absent: (module) => withheld?.get(catalogueNameOf(module)) ?? new Set(),
  };
}

interface UserTypeView {
  masks?: PortalMasks;
  modules: PortalModules;
  settings: PortalUserTypeSettings;
  portalCreator: string;
  /** The organization's zone; portal users have none of their own. */
  timeZone: string;
}

/** Query builder: list parameters → a proof-carrying `PortalSelectQuery` (§4.2). */
export function buildPortalListQuery(
  module: PortalModule,
  modules: PortalModules,
  params: PortalListParams,
  parent?: PortalSelectQuery["parent"],
  masks?: PortalMasks,
): PortalSelectQuery {
  const config = modules[module];
  if (!config) throw new NotFoundError("Not found.");
  const columns = portalColumns(module, config).filter((name) => !masks?.absent(module).has(name));
  // Sorting or filtering by a masked value would tell what it is.
  const projected = new Set(columns.filter((name) => !masks?.of(module).has(name)));
  const page = positiveInt(params.page, 1, "page");
  const perPage = positiveInt(params.perPage, DEFAULT_PER_PAGE, "per_page");
  if (perPage > PORTAL_MAX_PER_PAGE)
    throw new PortalInvalid({ per_page: [`Choose at most ${PORTAL_MAX_PER_PAGE} records.`] });
  const sortField = params.sortBy || "id";
  if (sortField !== "id" && !projected.has(sortField))
    throw new PortalInvalid({ sort_by: [`Field "${sortField}" is not available.`] });
  const order = params.sortOrder || "desc";
  if (order !== "asc" && order !== "desc")
    throw new PortalInvalid({ sort_order: ["Choose asc or desc."] });
  const sort: SortSpec = { field: sortField, order };
  let filters: Criteria | undefined;
  if (params.filters) {
    try {
      filters = JSON.parse(params.filters) as Criteria;
    } catch {
      throw new PortalInvalid({ filters: ["Invalid filter."] });
    }
    if (!filters || typeof filters !== "object" || Array.isArray(filters))
      throw new PortalInvalid({ filters: ["Invalid filter."] });
    for (const field of criteriaFields(filters))
      if (!projected.has(field))
        throw new PortalInvalid({ filters: [`Field "${field}" is not available.`] });
  }
  let search: PortalSelectQuery["search"];
  const text = params.search?.trim();
  if (text) {
    const bundle = fixtureModules[module];
    const candidates = [...(bundle?.searchFields ?? []), bundle?.displayNameField ?? ""];
    const fields = [...new Set(candidates.filter((name) => projected.has(name)))];
    if (!fields.length) throw new PortalInvalid({ search: ["Search is not available."] });
    search = { text, fields };
  }
  return {
    module,
    proof: portalProof(module, config),
    ...(parent ? { parent } : {}),
    columns,
    ...(filters ? { filters } : {}),
    ...(search ? { search } : {}),
    sort,
    page,
    perPage,
    linkProofs: linkProofs(modules),
  };
}

function linkProofs(modules: PortalModules): Partial<Record<string, PortalPredicate>> {
  return Object.fromEntries(
    PORTAL_MODULES.flatMap((module) => {
      const config = modules[module];
      return config?.enabled && config.actions.view ? [[module, portalProof(module, config)]] : [];
    }),
  );
}

export function buildPortalRecordQuery(
  module: PortalModule,
  modules: PortalModules,
  id: string,
  masks?: PortalMasks,
): PortalSelectQuery {
  const config = modules[module];
  if (!config) throw new NotFoundError("Not found.");
  return {
    module,
    proof: portalProof(module, config),
    id,
    columns: portalColumns(module, config).filter((name) => !masks?.absent(module).has(name)),
    sort: { field: "id", order: "desc" },
    page: 1,
    perPage: 1,
    linkProofs: linkProofs(modules),
  };
}

export function createPortalDataService(deps: PortalDataDeps = {}) {
  const loadUserType = async (principal: PortalDataPrincipal): Promise<UserTypeView | null> =>
    withOrg(systemOrgContext(principal.orgId), async (tx) => {
      const [row] = await tx
        .select({
          modules: schema.portalUserTypes.modules,
          settings: schema.portalUserTypes.settings,
          creator: schema.portals.createdBy,
          timeZone: schema.organizations.timeZone,
        })
        .from(schema.portalUserTypes)
        .innerJoin(
          schema.portals,
          and(
            eq(schema.portals.organizationId, schema.portalUserTypes.organizationId),
            eq(schema.portals.id, schema.portalUserTypes.portalId),
          ),
        )
        .innerJoin(
          schema.organizations,
          eq(schema.organizations.id, schema.portalUserTypes.organizationId),
        )
        .where(
          and(
            eq(schema.portalUserTypes.organizationId, principal.orgId),
            eq(schema.portalUserTypes.portalId, principal.portalId),
            eq(schema.portalUserTypes.id, principal.userTypeId),
          ),
        );
      if (!row) return null;
      const modules = portalModulesSchema.safeParse(row.modules);
      const settings = portalUserTypeSettingsSchema.safeParse(row.settings);
      const masks = portalMasks(await activeMasking(tx, principal.orgId));
      return {
        ...(masks ? { masks } : {}),
        modules: modules.success ? (modules.data as PortalModules) : {},
        settings: settings.success ? settings.data : { caseOwner: null },
        portalCreator: row.creator,
        timeZone: row.timeZone,
      };
    });

  const listMemberIds = (orgId: string) => async (): Promise<readonly string[]> =>
    withOrg(systemOrgContext(orgId), async (tx) =>
      (
        await tx
          .select({ userId: schema.memberships.userId })
          .from(schema.memberships)
          .where(eq(schema.memberships.organizationId, orgId))
      ).map((row) => row.userId),
    );

  const recordsFor = (principal: PortalDataPrincipal, view: UserTypeView) => {
    const actor: PortalActorRef = {
      kind: "portal",
      identityId: principal.identityId,
      userTypeId: principal.userTypeId,
      contactId: principal.recordId,
      editableFields: {
        ...(view.modules.Contacts?.enabled && view.modules.Contacts.actions.edit
          ? { Contacts: [...editableColumns("Contacts", view.modules.Contacts)] }
          : {}),
        ...(view.modules.Cases?.enabled && view.modules.Cases.actions.create
          ? { Cases: [...editableColumns("Cases", view.modules.Cases)] }
          : {}),
      },
    };
    // Writes are stamped with the portal creator as the member of record; history and the
    // actor kind name the portal identity (§4.3).
    const ctx: OrgContext = {
      orgId: principal.orgId,
      userId: view.portalCreator,
      orgSlug: "",
      orgName: "",
      role: "member",
      timeZone: view.timeZone,
    };
    return createFixtureRecordService(ctx, {
      actor,
      actorName: principal.displayName || "Portal user",
      listMemberIds: listMemberIds(principal.orgId),
      ...(deps.schema ? { schema: deps.schema } : {}),
      ...(deps.now ? { now: deps.now } : {}),
      writeObserver: deps.writeObserver?.(ctx),
    });
  };

  /** Runs one portal operation; every failure becomes the §4.4 404 or a 422. */
  const run = async <T>(
    principal: PortalDataPrincipal,
    module: string,
    work: (
      view: UserTypeView,
      config: PortalModuleConfig,
      module: PortalModule,
    ) => Promise<{ status: 200 | 201; data: T }>,
  ): Promise<PortalDataResult<T>> => {
    if (!isPortalModule(module)) return NOT_FOUND;
    const view = await loadUserType(principal);
    const config = view?.modules[module];
    if (!view || !config?.enabled || !config.actions.view) return NOT_FOUND;
    try {
      // Portal reads answer synchronously from an opened store.
      await openRecordStore(systemOrgContext(principal.orgId));
      const { status, data } = await work(view, config, module);
      return { ok: true, status, data };
    } catch (error) {
      if (error instanceof PortalInvalid) return invalid(error.errors);
      if (error instanceof ValidationError) return invalid(error.fieldErrors, error);
      // Own-record write refusals (approval lock, unique value) stay inside the 422 family.
      if (error instanceof RecordLockedError || error instanceof ConflictError)
        return invalid({ record: [error.message] });
      // A refused operation never becomes a 403 (existence must not leak).
      if (error instanceof NotFoundError || error instanceof ForbiddenError) return NOT_FOUND;
      throw error;
    }
  };

  const masked = (view: UserTypeView, module: string, row: PortalSelectRow): PortalSelectRow =>
    view.masks
      ? { ...row, fields: withMasks(row.fields as RecordInput, view.masks.of(module)) }
      : row;

  const one = (
    records: ReturnType<typeof recordsFor>,
    view: UserTypeView,
    module: PortalModule,
    id: string,
  ): PortalSelectRow => {
    const [row] = records.portalSelect(
      buildPortalRecordQuery(module, view.modules, id, view.masks),
    ).records;
    if (!row) throw new NotFoundError("Not found.");
    return masked(view, module, row);
  };

  const page = (
    view: UserTypeView,
    module: string,
    result: PortalSelectResult,
    sort: SortSpec,
  ): PortalListPage => ({
    data: result.records.map((row) => masked(view, module, row)),
    info: {
      page: result.page,
      per_page: result.perPage,
      more_records: result.moreRecords,
      sort_by: sort.field,
      sort_order: sort.order,
    },
  });

  const assertKeys = (
    input: Record<string, unknown>,
    editable: ReadonlySet<string>,
    serverSet: readonly string[],
  ) => {
    const errors: Record<string, string[]> = {};
    for (const key of Object.keys(input)) {
      if (serverSet.includes(key)) errors[key] = ["This field is set by the portal."];
      else if (!editable.has(key)) errors[key] = ["This field cannot be edited."];
    }
    if (Object.keys(errors).length) throw new PortalInvalid(errors);
  };

  const caseOwner = async (
    principal: PortalDataPrincipal,
    view: UserTypeView,
    input: RecordInput,
  ) => {
    const members = await listMemberIds(principal.orgId)();
    const owner = view.settings.caseOwner;
    if (owner?.kind === "user" && members.includes(owner.userId)) return { id: owner.userId };
    if (owner?.kind === "assignment_rule") {
      const assigned = await deps.assignOwner?.(principal.orgId, "Cases", owner.ruleId, input);
      if (assigned && members.includes(assigned.userId))
        return {
          id: assigned.userId,
          ...(assigned.chosen
            ? {
                assignment: {
                  ...assigned.chosen,
                  channel: "rule" as const,
                  fallbackOwnerId: view.portalCreator,
                },
              }
            : {}),
        };
    }
    return { id: view.portalCreator };
  };

  return {
    async list(
      principal: PortalDataPrincipal,
      module: string,
      params: PortalListParams,
    ): Promise<PortalDataResult<PortalListPage>> {
      return run(principal, module, async (view, _config, m) => {
        const query = buildPortalListQuery(m, view.modules, params, undefined, view.masks);
        return {
          status: 200,
          data: page(view, m, recordsFor(principal, view).portalSelect(query), query.sort),
        };
      });
    },

    async get(
      principal: PortalDataPrincipal,
      module: string,
      id: string,
    ): Promise<PortalDataResult<PortalRecordBody>> {
      return run(principal, module, async (view, _config, m) => ({
        status: 200,
        data: { data: one(recordsFor(principal, view), view, m, id) },
      }));
    },

    /**
     * Related list of a portal record: the parent is proved by its own query first, then the
     * child list runs with the CHILD's proof plus the parent pointer; the parent's proof is
     * never inherited (§3).
     */
    async related(
      principal: PortalDataPrincipal,
      module: string,
      id: string,
      childModule: string,
      params: PortalListParams,
    ): Promise<PortalDataResult<PortalListPage>> {
      return run(principal, module, async (view, _config, m) => {
        const records = recordsFor(principal, view);
        one(records, view, m, id);
        const field = isPortalModule(childModule) ? RELATED_FIELDS[m]?.[childModule] : undefined;
        const child = isPortalModule(childModule) ? view.modules[childModule] : undefined;
        if (!field || !child?.enabled || !child.actions.view || !isPortalModule(childModule))
          throw new NotFoundError("Not found.");
        const query = buildPortalListQuery(
          childModule,
          view.modules,
          params,
          { field, module: m, id },
          view.masks,
        );
        return {
          status: 200,
          data: page(view, childModule, records.portalSelect(query), query.sort),
        };
      });
    },

    /**
     * The lists on the form for a new case, or for the visitor's own contact, with what they may
     * choose. Nothing is told about a field that the user type does not let them edit.
     */
    async choices(
      principal: PortalDataPrincipal,
      module: string,
    ): Promise<PortalDataResult<{ fields: PortalListField[] }>> {
      return run(principal, module, async (view, config, m) => {
        const own = m === "Contacts" && config.actions.edit;
        if (!own && !(m === "Cases" && config.actions.create))
          throw new NotFoundError("Not found.");
        // The contact is proved as for a read before anything of it narrows the lists.
        if (own) one(recordsFor(principal, view), view, m, principal.recordId);
        const system = createFixtureRecordService(systemOrgContext(principal.orgId), {
          system: true,
          ...(deps.schema ? { schema: deps.schema } : {}),
        });
        const { fields, fieldDependencies } = await system.getModule(m);
        const editable = editableColumns(m, config);
        const lists = [...editable].flatMap((name) => {
          const field = fields.find(({ apiName }) => apiName === name);
          return field?.picklist?.length && !OPEN_PICKLIST_FIELDS.has(name) ? [field] : [];
        });
        const asked = new Set(lists.map(({ apiName }) => apiName));
        const start = {
          ...Object.fromEntries(fields.map((field) => [field.apiName, field.defaultValue])),
          ...PORTAL_CASE_START,
        } as Record<string, FieldValue | undefined>;
        const values = own ? (await system.get(m, principal.recordId)).fields : start;
        const data = lists.map((field) => ({
          apiName: field.apiName,
          several: field.dataType === "multiselectpicklist",
          defaultValue: own ? null : (start[field.apiName] ?? null),
          ...(field.globalSet ? { globalSet: field.globalSet } : {}),
          ...(field.alphabetical ? { alphabetical: field.alphabetical } : {}),
          ...visitorChoices(
            field,
            fieldDependencies?.find(({ child }) => child === field.apiName),
            asked,
            values,
          ),
        }));
        return { status: 200, data: { fields: data } };
      });
    },

    /** Case create (§4.3): projected `edit` keys only; relationship and owner server-side. */
    async create(
      principal: PortalDataPrincipal,
      module: string,
      input: Record<string, unknown>,
    ): Promise<PortalDataResult<PortalRecordBody>> {
      return run(principal, module, async (view, config, m) => {
        if (m !== "Cases" || !config.actions.create) throw new NotFoundError("Not found.");
        assertKeys(input, editableColumns(m, config), portalServerSetFields(m));
        if (view.masks) withoutMasks(input as RecordInput, view.masks.of(m));
        const records = recordsFor(principal, view);
        const { id: Owner, assignment } = await caseOwner(principal, view, input as RecordInput);
        const created = await records.create(
          m,
          { ...(input as RecordInput), Owner },
          assignment && { assignment },
        );
        return { status: 201, data: { data: one(records, view, m, created.id) } };
      });
    },

    /** Contacts self-edit (§4.3): the identity's own Contact, projected `edit` keys only. */
    async update(
      principal: PortalDataPrincipal,
      module: string,
      id: string,
      input: Record<string, unknown>,
    ): Promise<PortalDataResult<PortalRecordBody>> {
      return run(principal, module, async (view, config, m) => {
        const records = recordsFor(principal, view);
        // Proof first, from the same query path as reads: other ids are plain 404s.
        const shown = one(records, view, m, id);
        if (m !== "Contacts" || !config.actions.edit || id !== principal.recordId)
          throw new NotFoundError("Not found.");
        assertKeys(input, editableColumns(m, config), []);
        const sent = view.masks
          ? withoutMasks(input as RecordInput, view.masks.of(m), {
              // What was shown comes from the record, so a mask only ever stands for its value.
              fields: shown.fields as RecordInput,
              mode: "update",
            })
          : (input as RecordInput);
        await records.update(m, id, sent);
        return { status: 200, data: { data: one(records, view, m, id) } };
      });
    },
  };
}

export type PortalDataService = ReturnType<typeof createPortalDataService>;

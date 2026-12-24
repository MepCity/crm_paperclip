import { schema } from "@crm/db";
import { and, eq } from "drizzle-orm";
import { catalogueNameOf } from "../access/catalogue";
import type { InMemorySchemaCoordinator } from "../customization/coordinator";
import { type AppError, errorText, isAppError, NotFoundError, ValidationError } from "../errors";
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
import { concealed } from "../records/fixture/unseen-errors";
import {
  DEAL_REGISTRATIONS,
  linkedId,
  PARTNER_COMPANIES,
  PARTNER_CONTACT_FIELD,
  PARTNER_CONTACTS,
  PARTNER_FIELD,
} from "../records/partners";
import { OPEN_PICKLIST_FIELDS } from "../records/picklist-policy";
import {
  PARTNER_OWNER_FIELDS,
  PORTAL_CASE_START,
  PORTAL_MAX_PER_PAGE,
  type PortalContactModule,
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
  type AnyPortalModule,
  isPortalExposable,
  isPortalWritable,
  moduleFields,
  PORTAL_MODULE_RULES,
  type PortalModule,
  type PortalModuleConfig,
  type PortalModules,
  type PortalUserTypeSettings,
  portalModulesOf,
  portalServerSetFields,
  portalUserTypeSettingsSchema,
  readPortalModules,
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
  "orgId" | "portalId" | "identityId" | "userTypeId" | "displayName" | "recordModule" | "recordId"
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

/** The same for partners; each list keeps the proof of its own module. */
const PARTNER_RELATED_FIELDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  [PARTNER_COMPANIES]: {
    [PARTNER_CONTACTS]: PARTNER_FIELD,
    [DEAL_REGISTRATIONS]: PARTNER_FIELD,
    Deals: PARTNER_FIELD,
    Leads: PARTNER_FIELD,
    Accounts: PARTNER_FIELD,
  },
  [PARTNER_CONTACTS]: {
    [DEAL_REGISTRATIONS]: PARTNER_CONTACT_FIELD,
    Deals: PARTNER_CONTACT_FIELD,
    Leads: PARTNER_CONTACT_FIELD,
    Accounts: PARTNER_CONTACT_FIELD,
  },
  Accounts: { Deals: "Account_Name" },
};
const relatedField = (audience: PortalContactModule, parent: string, child: string) =>
  audience === PARTNER_CONTACTS
    ? PARTNER_RELATED_FIELDS[parent]?.[child]
    : RELATED_FIELDS[parent as PortalModule]?.[child as PortalModule];

const DEFAULT_PER_PAGE = 20;
const NOT_FOUND = { ok: false, status: 404, body: PORTAL_NOT_FOUND_BODY } as const;

const OWN_REFUSALS: ReadonlySet<AppError["code"]> = new Set([
  "record_locked",
  "record_locked_for_approval",
  "conflict",
]);
const NOTHING_THERE: ReadonlySet<AppError["code"]> = new Set([
  "not_found",
  "forbidden",
  "permission_denied",
  "field_forbidden",
]);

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

/** A field a partner fills in, as its form needs it. */
export interface PortalInput {
  apiName: string;
  dataType: string;
  required: boolean;
  maxLength?: number;
}

class PortalInvalid extends Error {
  constructor(readonly errors: Record<string, readonly string[]>) {
    super("invalid portal request");
  }
}

function isPortalModule(module: string, audience: PortalContactModule): module is AnyPortalModule {
  return (portalModulesOf(audience) as readonly string[]).includes(module);
}

/** The §3 relationship proof of one module in the user type's scope; a partner's is its company. */
export function portalProof(
  module: AnyPortalModule,
  config: PortalModuleConfig,
  audience: PortalContactModule = "Contacts",
): PortalPredicate {
  if (audience === PARTNER_CONTACTS)
    return {
      op: "eq",
      field: PARTNER_OWNER_FIELDS[module as keyof typeof PARTNER_OWNER_FIELDS],
      ref: "partnerCompany",
    };
  const rule = PORTAL_MODULE_RULES[module as PortalModule];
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
export function portalColumns(
  module: AnyPortalModule,
  config: PortalModuleConfig,
  audience: PortalContactModule = "Contacts",
): string[] {
  const defs = new Map(moduleFields(module).map((field) => [field.apiName, field]));
  return config.fields.flatMap((field) => {
    const def = defs.get(field.apiName);
    return def && isPortalExposable(def, module, audience) ? [field.apiName] : [];
  });
}

function editableColumns(
  module: AnyPortalModule,
  config: PortalModuleConfig,
  audience: PortalContactModule,
): Set<string> {
  const columns = new Set(portalColumns(module, config, audience));
  const defs = new Map(moduleFields(module).map((field) => [field.apiName, field]));
  return new Set(
    config.fields
      .filter((f) => {
        const def = defs.get(f.apiName);
        return f.mode === "edit" && columns.has(f.apiName) && def && isPortalWritable(def, module);
      })
      .map((f) => f.apiName),
  );
}

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);
function criteriaFields(criteria: Criteria, out: string[] = []): string[] {
  if (!criteria || typeof criteria !== "object" || ("group" in criteria && !isList(criteria.group)))
    throw new PortalInvalid({ filters: ["Invalid filter."] });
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
  audience: PortalContactModule;
  masks?: PortalMasks;
  modules: PortalModules;
  settings: PortalUserTypeSettings;
  portalCreator: string;
  /** The organization's zone; portal users have none of their own. */
  timeZone: string;
}

/** Query builder: list parameters → a proof-carrying `PortalSelectQuery` (§4.2). */
export function buildPortalListQuery(
  module: AnyPortalModule,
  modules: PortalModules,
  params: PortalListParams,
  parent?: PortalSelectQuery["parent"],
  audience: PortalContactModule = "Contacts",
  masks?: PortalMasks,
): PortalSelectQuery {
  const config = modules[module];
  if (!config) throw new NotFoundError("Not found.");
  const columns = portalColumns(module, config, audience).filter(
    (name) => !masks?.absent(module).has(name),
  );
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
    proof: portalProof(module, config, audience),
    ...(parent ? { parent } : {}),
    columns,
    ...(filters ? { filters } : {}),
    ...(search ? { search } : {}),
    sort,
    page,
    perPage,
    linkProofs: linkProofs(modules, audience),
  };
}

function linkProofs(
  modules: PortalModules,
  audience: PortalContactModule,
): Partial<Record<string, PortalPredicate>> {
  return Object.fromEntries(
    portalModulesOf(audience).flatMap((module) => {
      const config = modules[module];
      return config?.enabled && config.actions.view
        ? [[module, portalProof(module, config, audience)]]
        : [];
    }),
  );
}

export function buildPortalRecordQuery(
  module: AnyPortalModule,
  modules: PortalModules,
  id: string,
  audience: PortalContactModule = "Contacts",
  masks?: PortalMasks,
): PortalSelectQuery {
  const config = modules[module];
  if (!config) throw new NotFoundError("Not found.");
  return {
    module,
    proof: portalProof(module, config, audience),
    id,
    columns: portalColumns(module, config, audience).filter(
      (name) => !masks?.absent(module).has(name),
    ),
    sort: { field: "id", order: "desc" },
    page: 1,
    perPage: 1,
    linkProofs: linkProofs(modules, audience),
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
            // A group of customers never opens anything to a partner, or the other way round.
            eq(schema.portalUserTypes.primaryModule, principal.recordModule),
          ),
        );
      if (!row) return null;
      const settings = portalUserTypeSettingsSchema.safeParse(row.settings);
      const masks = portalMasks(await activeMasking(tx, principal.orgId));
      return {
        ...(masks ? { masks } : {}),
        audience: principal.recordModule,
        modules: readPortalModules(row.modules, principal.recordModule),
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
      contactModule: principal.recordModule,
      editableFields: Object.fromEntries(
        portalModulesOf(view.audience).flatMap((module) => {
          const config = view.modules[module];
          return config?.enabled && (config.actions.edit || config.actions.create)
            ? [[module, [...editableColumns(module, config, view.audience)]]]
            : [];
        }),
      ),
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
      module: AnyPortalModule,
    ) => Promise<{ status: 200 | 201; data: T }>,
  ): Promise<PortalDataResult<T>> => {
    if (!isPortalModule(module, principal.recordModule)) return NOT_FOUND;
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
      if (!isAppError(error)) throw error;
      // The visitor hears of the fields the portal shows them, and of no other.
      const shown = new Set(portalColumns(module, config, view.audience));
      const refusal = concealed(error, (name) => shown.has(name)) as AppError;
      if (refusal.code === "validation") {
        const refused = refusal as ValidationError;
        if (Object.keys(refused.fieldErrors).length) return invalid(refused.fieldErrors, refused);
      }
      // Own-record write refusals (either lock, unique value) stay inside the 422 family.
      if (refusal.code === "validation" || OWN_REFUSALS.has(refusal.code)) {
        const refused = new ValidationError({
          record: [
            refusal.messageKey
              ? errorText(refusal.messageKey, refusal.message, { ...refusal.messageValues })
              : refusal.message,
          ],
        });
        return invalid(refused.fieldErrors, refused);
      }
      // A refused operation never becomes a 403 (existence must not leak).
      if (NOTHING_THERE.has(refusal.code)) return NOT_FOUND;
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
    module: AnyPortalModule,
    id: string,
  ): PortalSelectRow => {
    const [row] = records.portalSelect(
      buildPortalRecordQuery(module, view.modules, id, view.audience, view.masks),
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

  const creatable = (view: UserTypeView, module: string) =>
    module === (view.audience === PARTNER_CONTACTS ? DEAL_REGISTRATIONS : "Cases");

  /** Who looks after the partner company gets what it registers. */
  const partnerManager = async (principal: PortalDataPrincipal, view: UserTypeView) => {
    const system = createFixtureRecordService(systemOrgContext(principal.orgId), {
      system: true,
      ...(deps.schema ? { schema: deps.schema } : {}),
    });
    const contact = await system.get(PARTNER_CONTACTS, principal.recordId);
    const company = linkedId(contact.fields[PARTNER_FIELD], PARTNER_COMPANIES);
    const owner = company && (await system.get(PARTNER_COMPANIES, company)).fields.Owner;
    const members = await listMemberIds(principal.orgId)();
    return typeof owner === "string" && members.includes(owner) ? owner : view.portalCreator;
  };

  return {
    async list(
      principal: PortalDataPrincipal,
      module: string,
      params: PortalListParams,
    ): Promise<PortalDataResult<PortalListPage>> {
      return run(principal, module, async (view, _config, m) => {
        const query = buildPortalListQuery(
          m,
          view.modules,
          params,
          undefined,
          view.audience,
          view.masks,
        );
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
        const field = relatedField(view.audience, m, childModule);
        const child = isPortalModule(childModule, view.audience)
          ? view.modules[childModule]
          : undefined;
        if (
          !field ||
          !child?.enabled ||
          !child.actions.view ||
          !isPortalModule(childModule, view.audience)
        )
          throw new NotFoundError("Not found.");
        const parent = { field, module: m, id };
        const query = buildPortalListQuery(
          childModule,
          view.modules,
          params,
          parent,
          view.audience,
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
     * choose. Nothing is told about a field that the user type does not let them edit. A partner
     * names the record it edits, or none to register a deal, and learns what each field takes.
     */
    async choices(
      principal: PortalDataPrincipal,
      module: string,
      id?: string | null,
    ): Promise<PortalDataResult<{ fields: PortalListField[]; inputs?: PortalInput[] }>> {
      return run(principal, module, async (view, config, m) => {
        const partner = view.audience === PARTNER_CONTACTS;
        const edited = partner ? id : m === "Contacts" ? principal.recordId : null;
        if (edited ? !config.actions.edit : !(creatable(view, m) && config.actions.create))
          throw new NotFoundError("Not found.");
        // The record is proved as for a read before anything of it narrows the lists.
        if (edited) one(recordsFor(principal, view), view, m, edited);
        const system = createFixtureRecordService(systemOrgContext(principal.orgId), {
          system: true,
          ...(deps.schema ? { schema: deps.schema } : {}),
        });
        const { fields, fieldDependencies } = await system.getModule(m);
        const editable = editableColumns(m, config, view.audience);
        const lists = [...editable].flatMap((name) => {
          const field = fields.find(({ apiName }) => apiName === name);
          return field?.picklist?.length && !OPEN_PICKLIST_FIELDS.has(name) ? [field] : [];
        });
        const asked = new Set(lists.map(({ apiName }) => apiName));
        const start = {
          ...Object.fromEntries(fields.map((field) => [field.apiName, field.defaultValue])),
          ...(m === "Cases" ? PORTAL_CASE_START : {}),
        } as Record<string, FieldValue | undefined>;
        const values = edited ? (await system.get(m, edited)).fields : start;
        const data = lists.map((field) => ({
          apiName: field.apiName,
          several: field.dataType === "multiselectpicklist",
          defaultValue: edited ? null : (start[field.apiName] ?? null),
          ...(field.globalSet ? { globalSet: field.globalSet } : {}),
          ...(field.alphabetical ? { alphabetical: field.alphabetical } : {}),
          ...visitorChoices(
            field,
            fieldDependencies?.find(({ child }) => child === field.apiName),
            asked,
            values,
          ),
        }));
        const inputs = [...editable].flatMap((name): PortalInput[] => {
          const field = fields.find(({ apiName }) => apiName === name);
          if (!field) return [];
          const { apiName, dataType, required = false, maxLength } = field;
          return [{ apiName, dataType, required, ...(maxLength ? { maxLength } : {}) }];
        });
        return { status: 200, data: { fields: data, ...(partner ? { inputs } : {}) } };
      });
    },

    /**
     * Case create, and for a partner the registration of a deal (§4.3, ADR 0047): projected `edit`
     * keys only; relationship and owner server-side. The answer to a partner is the same whatever
     * the organization already knows about that customer.
     */
    async create(
      principal: PortalDataPrincipal,
      module: string,
      input: Record<string, unknown>,
    ): Promise<PortalDataResult<PortalRecordBody>> {
      return run(principal, module, async (view, config, m) => {
        if (!creatable(view, m) || !config.actions.create) throw new NotFoundError("Not found.");
        assertKeys(input, editableColumns(m, config, view.audience), portalServerSetFields(m));
        if (view.masks) withoutMasks(input as RecordInput, view.masks.of(m));
        const records = recordsFor(principal, view);
        const { id: Owner, assignment } =
          view.audience === PARTNER_CONTACTS
            ? { id: await partnerManager(principal, view), assignment: undefined }
            : await caseOwner(principal, view, input as RecordInput);
        const created = await records.create(
          m,
          { ...(input as RecordInput), Owner },
          assignment && { assignment },
        );
        return { status: 201, data: { data: one(records, view, m, created.id) } };
      });
    },

    /**
     * Contacts self-edit (§4.3): the identity's own Contact, projected `edit` keys only. A partner
     * edits the records of its company, and of the contacts only its own.
     */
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
        const self = m === "Contacts" || m === PARTNER_CONTACTS;
        if (
          !config.actions.edit ||
          (self ? id !== principal.recordId : view.audience !== PARTNER_CONTACTS)
        )
          throw new NotFoundError("Not found.");
        assertKeys(input, editableColumns(m, config, view.audience), []);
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

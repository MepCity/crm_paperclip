import type { OrgContext } from "@crm/core";
import { can, fieldAccess, getAccessSnapshot, requestAccess } from "@crm/core/access";
import { NotFoundError, ValidationError } from "@crm/core/errors";
import type { FieldDefinition, FieldValue, RecordData } from "@crm/core/records";
import { getMadeModules } from "@/lib/made-modules";
import { getRecordService } from "@/lib/records";

const PAGE = 20;

export interface RequestModule {
  module: string;
  singular: string;
  plural: string;
  /** Whether new requests can be made. */
  open: boolean;
}
export interface RequestSummary {
  id: string;
  name: string;
  createdTime: string | null;
  modifiedTime: string | null;
}

/** What every module keeps itself, and what only its people decide. */
const NEVER_ASKED: ReadonlySet<string> = new Set(["Owner", "Email_Opt_Out", "Tag", "Record_Image"]);
/** Their inputs work with addresses of the module, which stay closed to a requester. */
const TEAM_ONLY: ReadonlySet<string> = new Set([
  ...["subform", "imageupload", "fileupload", "multiselectlookup", "profileimage"],
]);

/** Tell a requester nothing about the request. */
const OF_SYSTEM: ReadonlySet<string> = new Set(["id", "Last_Activity_Time", "Locked__s"]);

/** The team modules somebody only makes requests in. */
export async function requestModules(ctx: OrgContext): Promise<RequestModule[]> {
  const { teamModules } = await getAccessSnapshot(ctx);
  if (ctx.role === "admin" || !teamModules) return [];
  return (await getMadeModules(ctx).list()).flatMap(({ apiName, singular, plural }) => {
    const team = teamModules.get(apiName);
    return team?.profile === "requester"
      ? [{ module: apiName, singular, plural, open: team.actions.has("create") }]
      : [];
  });
}

/**
 * One module as its requester reaches it: only the records they made. Everything else about the
 * module stays closed, so whoever is no requester there finds nothing.
 */
async function opened(ctx: OrgContext, module: string) {
  const [found] = (await requestModules(ctx)).filter((one) => one.module === module);
  const snapshot = await getAccessSnapshot(ctx);
  const access = found && requestAccess(snapshot, module);
  if (!found || !access) throw new NotFoundError();
  const records = getRecordService(ctx, { blueprint: { access } });
  const metadata = await records.getModule(module);
  const shown = metadata.layout
    .flatMap(({ columns, fields }) => (columns.length > 1 ? interleaved(columns) : fields))
    .flatMap((name) => metadata.fields.find((field) => field.apiName === name) ?? [])
    .filter(({ apiName }) => fieldAccess(access, module, apiName) !== "hidden");
  return {
    found,
    records,
    shown,
    /** What the form asks for. */
    asked: shown.filter(
      (field) =>
        field.views.create &&
        !field.readOnly &&
        !field.formula &&
        !field.rollup &&
        !field.autoNumber &&
        !NEVER_ASKED.has(field.apiName) &&
        !TEAM_ONLY.has(field.dataType) &&
        fieldAccess(access, module, field.apiName) !== "read_only" &&
        // The records of a module somebody cannot open cannot be chosen.
        (!field.lookup || can(snapshot, field.lookup.module, "view")),
    ),
  };
}

/** Reading order of the columns of a section. */
const interleaved = (columns: readonly (readonly string[])[]): string[] =>
  Array.from({ length: Math.max(...columns.map(({ length }) => length)) }, (_, row) =>
    columns.flatMap((column) => column[row] ?? []),
  ).flat();

const summary = ({ id, fields }: RecordData): RequestSummary => ({
  id,
  name: String(fields.Name ?? ""),
  createdTime: typeof fields.Created_Time === "string" ? fields.Created_Time : null,
  modifiedTime: typeof fields.Modified_Time === "string" ? fields.Modified_Time : null,
});

export async function myRequests(ctx: OrgContext, module: string, page = 1) {
  const { records } = await opened(ctx, module);
  // The ready-made view of everything; the profile leaves only the records of the person in it.
  const all = (await records.listViews(module)).find(
    (view) => view.systemDefined && !view.criteria && !view.criteriaHidden,
  );
  if (!all) return { requests: [], more: false };
  const found = await records.list(module, {
    viewId: all.id,
    page,
    perPage: PAGE,
    fields: ["Name", "Created_Time", "Modified_Time"],
    sort: { field: "Created_Time", order: "desc" },
  });
  return { requests: found.records.map(summary), more: found.moreRecords };
}

export async function requestForm(ctx: OrgContext, module: string) {
  const { found, asked, shown } = await opened(ctx, module);
  return {
    module: found,
    fields: asked,
    /** Required fields the form cannot offer; without them nothing can be sent. */
    missing: shown.filter(
      (field) =>
        field.required &&
        !asked.includes(field) &&
        field.apiName !== "Owner" &&
        field.defaultValue === undefined,
    ),
  };
}

/** Stores a request of the person. Only fields of the form are taken, whatever was sent. */
export async function sendRequest(ctx: OrgContext, module: string, values: unknown) {
  const { found, records, asked } = await opened(ctx, module);
  if (!found.open) throw new NotFoundError();
  if (!values || typeof values !== "object" || Array.isArray(values)) throw new ValidationError({});
  const sent = values as Record<string, FieldValue>;
  const fields = Object.fromEntries(
    asked.flatMap(({ apiName }) =>
      Object.hasOwn(sent, apiName) ? [[apiName, sent[apiName] ?? null]] : [],
    ),
  );
  return (await records.create(module, fields)).id;
}

export async function myRequest(
  ctx: OrgContext,
  module: string,
  id: string,
): Promise<{ module: RequestModule; fields: FieldDefinition[]; record: RecordData }> {
  const { found, records, shown } = await opened(ctx, module);
  const record = await records.get(module, id);
  return {
    module: found,
    fields: shown.filter(
      ({ apiName, views }) =>
        views.view && (apiName === "Owner" || !NEVER_ASKED.has(apiName)) && !OF_SYSTEM.has(apiName),
    ),
    record,
  };
}

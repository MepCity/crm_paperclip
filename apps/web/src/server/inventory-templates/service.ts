import type { OrgContext } from "@crm/core";
import { catalogueNameOf, getAccessSnapshot, throughChannel } from "@crm/core/access";
import { ATTACHMENT_DOWNLOAD_HEADERS, contentDispositionAttachment } from "@crm/core/attachments";
import { ForbiddenError, NotFoundError, parseInput } from "@crm/core/errors";
import { InventoryTemplateStore } from "@crm/core/inventory-templates";
import {
  type DocumentModule,
  FIXED_FIELDS,
  INVENTORY_TEMPLATE_MODULES,
  isDocumentModule,
  isMergeModule,
  linkSource,
  PRODUCT_COLUMNS,
  PRODUCT_SOURCE,
  TEMPLATE_USES,
  type TemplateDefinition,
  type TemplateUse,
  templateDefinitionSchema,
  VARIABLE_SOURCE,
} from "@crm/core/inventory-templates/model";
import { writePdf } from "@crm/core/inventory-templates/pdf";
import { imageSources, type PrintDocument } from "@crm/core/inventory-templates/print";
import { DATE_ONLY_SUFFIX } from "@crm/core/mail/merge";
import type { FieldDefinition, RecordData } from "@crm/core/records";
import { templateVariables } from "@crm/core/variables";
import { z } from "zod";
import { getRecordService } from "@/lib/records";
import { blobs } from "@/server/documents/service";
import { isMergeField } from "@/server/mail/templates";
import { recordName } from "@/server/record-name";
import { fillTemplate } from "./fill";

const PREVIEW_RECORDS = 50;
const documentModule = z.enum(INVENTORY_TEMPLATE_MODULES as [DocumentModule, ...DocumentModule[]]);
const recordId = z.string().min(1).max(100);

export const getInventoryTemplateStore = (ctx: OrgContext) =>
  new InventoryTemplateStore(ctx, blobs);

/** The layout of the module that this person works with. */
export const layoutOf = async (ctx: OrgContext, module: DocumentModule): Promise<string> =>
  (await getRecordService(ctx).getModuleProjection(module)).layoutId;

function withDateChoice<T extends { name: string }>(
  field: T,
  dataType: FieldDefinition["dataType"],
) {
  return dataType === "datetime"
    ? [field, { ...field, name: field.name + DATE_ONLY_SUFFIX }]
    : [field];
}

/** Every field a template of the module can name; a name that is not here is shown as an error. */
export async function listTemplateFields(
  ctx: OrgContext,
  module: string | undefined,
  use: TemplateUse = "document",
) {
  if (!module || !(use === "merge" ? isMergeModule(module) : isDocumentModule(module)))
    throw new NotFoundError();
  const [metadata, variables] = await Promise.all([
    getRecordService(ctx).getModule(module),
    templateVariables(ctx),
  ]);
  const named = (source: string, { apiName, label, custom }: FieldDefinition) => ({
    module: source,
    name: apiName,
    label,
    ...(custom ? { custom: true } : {}),
  });
  return [
    ...metadata.fields
      .filter(isMergeField)
      .flatMap((field) => withDateChoice(named(module, field), field.dataType)),
    ...(await linkedFields(ctx, module, metadata.fields)),
    ...(isDocumentModule(module)
      ? PRODUCT_COLUMNS.map((name) => ({ module: PRODUCT_SOURCE, name, label: name }))
      : []),
    ...Object.entries(FIXED_FIELDS).flatMap(([source, names]) =>
      names.map((name) => ({ module: source, name, label: name })),
    ),
    ...variables.map(({ apiName, name }) => ({
      module: VARIABLE_SOURCE,
      name: apiName,
      label: name,
    })),
  ];
}

/** Fields of the records a record is linked to, and its owner. */
async function linkedFields(ctx: OrgContext, module: string, fields: readonly FieldDefinition[]) {
  const service = getRecordService(ctx);
  const parts = await Promise.all(
    fields.map(async (field) => {
      const link = { module: linkSource(module, field.apiName) };
      if (field.apiName === "Owner")
        return ["Name", "Email"].map((name) => ({
          ...link,
          name,
          label: name,
          link: { field: field.apiName, label: field.label, module: null },
        }));
      const target = field.dataType === "lookup" ? field.lookup?.module : undefined;
      if (!target) return [];
      try {
        return (await service.getModule(target)).fields
          .filter(isMergeField)
          .flatMap(({ apiName, label, custom, dataType }) =>
            withDateChoice(
              {
                ...link,
                name: apiName,
                label,
                ...(custom ? { custom: true } : {}),
                link: { field: field.apiName, label: field.label, module: target as string },
              },
              dataType,
            ),
          );
      } catch (error) {
        // A module this person cannot open has no fields to offer.
        if (error instanceof NotFoundError || error instanceof ForbiddenError) return [];
        throw error;
      }
    }),
  );
  return parts.flat();
}

/** Printing needs what the menu entry needs: the profile's "Print View" of the module. */
export async function assertPrint(ctx: OrgContext, module: string): Promise<void> {
  const { profileKind, permissions } = await getAccessSnapshot(ctx);
  if (profileKind === "administrator") return;
  if (!(permissions.tools.printView as readonly string[]).includes(catalogueNameOf(module)))
    throw new ForbiddenError(undefined, "permission_denied");
}

export async function fill(
  ctx: OrgContext,
  module: string,
  definition: TemplateDefinition,
  record: RecordData,
): Promise<PrintDocument> {
  const hasLogo = await getInventoryTemplateStore(ctx).hasLogo();
  return fillTemplate(ctx, { module, definition, record, hasLogo });
}

/** Reads each picture once, however many documents show it. */
export function templateImages(ctx: OrgContext) {
  const store = getInventoryTemplateStore(ctx);
  const images = new Map<string, { bytes: Uint8Array; mediaType: string }>();
  const missing = new Set<string>();
  return async (document: PrintDocument) => {
    for (const source of imageSources(document)) {
      if (images.has(source) || missing.has(source)) continue;
      const image = await store.readImage(source);
      if (image) images.set(source, image);
      else missing.add(source);
    }
    return images;
  };
}

export async function pdfResponse(ctx: OrgContext, document: PrintDocument): Promise<Response> {
  const bytes = await writePdf(document, await templateImages(ctx)(document));
  return new Response(new Uint8Array(bytes), {
    headers: {
      ...ATTACHMENT_DOWNLOAD_HEADERS,
      "Content-Type": "application/pdf",
      "Content-Disposition": contentDispositionAttachment(`${document.title}.pdf`),
      "Content-Length": String(bytes.length),
    },
  });
}

const printSchema = z.object({
  module: documentModule,
  recordId,
  templateId: z.uuid().nullable().default(null),
});

/** A stored document filled with the chosen or the default template, and what else can be chosen. */
export async function printRecord(ctx: OrgContext, input: unknown) {
  const { module, recordId, templateId } = parseInput(printSchema, input);
  await assertPrint(ctx, module);
  const store = getInventoryTemplateStore(ctx);
  const [record, layoutId] = await Promise.all([
    getRecordService(ctx).get(module, recordId),
    layoutOf(ctx, module),
  ]);
  const template = await store.forPrinting(module, layoutId, templateId);
  return {
    document: await fill(ctx, module, template.definition, record),
    templateId: template.id,
    templates: (await store.list(module)).map(({ id, name, isReady }) => ({ id, name, isReady })),
  };
}

export async function printPdf(ctx: OrgContext, input: unknown): Promise<Response> {
  const { document, templateId } = await printRecord(ctx, input);
  const response = await pdfResponse(ctx, document);
  if (templateId) await getInventoryTemplateStore(ctx).markUsed(templateId);
  return response;
}

const previewSchema = z
  .object({
    use: z.enum(TEMPLATE_USES).default("document"),
    module: z.string().max(100),
    definition: templateDefinitionSchema,
    recordId: recordId.nullable().default(null),
  })
  .refine(
    ({ use, module }) => (use === "merge" ? isMergeModule(module) : isDocumentModule(module)),
    {
      path: ["module"],
    },
  );

/** An unsaved template with a real record: the given one, or the newest the reader can open. */
export async function previewTemplate(ctx: OrgContext, input: unknown) {
  const { use, ...preview } = parseInput(previewSchema, input);
  // A merge hands out what an export does (ADR 0052), so its preview shows the same gaps.
  return use === "merge"
    ? throughChannel("export", () => filledPreview(ctx, preview))
    : filledPreview(ctx, preview);
}

async function filledPreview(
  ctx: OrgContext,
  {
    module,
    definition,
    recordId,
  }: { module: string; definition: TemplateDefinition; recordId: string | null },
) {
  const service = getRecordService(ctx);
  const view = (await service.listViews(module)).find((entry) => entry.isDefault);
  const newest = view
    ? await service.list(module, {
        viewId: view.id,
        page: 1,
        perPage: PREVIEW_RECORDS,
        sort: { field: "Created_Time", order: "desc" },
      })
    : { records: [] };
  const records = newest.records.map((record) => ({
    id: record.id,
    name: recordName(module, record),
  }));
  const chosen = recordId ?? records[0]?.id ?? null;
  if (!chosen) return { document: null, recordId: null, records };
  const record = await service.get(module, chosen);
  if (!records.some(({ id }) => id === chosen))
    records.unshift({ id: chosen, name: recordName(module, record) });
  return { document: await fill(ctx, module, definition, record), recordId: chosen, records };
}

export async function previewPdf(ctx: OrgContext, input: unknown): Promise<Response> {
  const { document } = await previewTemplate(ctx, input);
  if (!document) throw new NotFoundError();
  return pdfResponse(ctx, document);
}

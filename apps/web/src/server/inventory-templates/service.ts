import type { OrgContext } from "@crm/core";
import { catalogueNameOf, getAccessSnapshot } from "@crm/core/access";
import { ATTACHMENT_DOWNLOAD_HEADERS, contentDispositionAttachment } from "@crm/core/attachments";
import { ForbiddenError, NotFoundError, parseInput } from "@crm/core/errors";
import { InventoryTemplateStore } from "@crm/core/inventory-templates";
import {
  type DocumentModule,
  FIXED_FIELDS,
  INVENTORY_TEMPLATE_MODULES,
  isDocumentModule,
  PRODUCT_COLUMNS,
  PRODUCT_SOURCE,
  type TemplateDefinition,
  templateDefinitionSchema,
  VARIABLE_SOURCE,
} from "@crm/core/inventory-templates/model";
import { writePdf } from "@crm/core/inventory-templates/pdf";
import { imageSources, type PrintDocument } from "@crm/core/inventory-templates/print";
import type { RecordData } from "@crm/core/records";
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

/** Every field a template of the module can name; a name that is not here is shown as an error. */
export async function listTemplateFields(ctx: OrgContext, module: string | undefined) {
  if (!isDocumentModule(module)) throw new NotFoundError();
  const [metadata, variables] = await Promise.all([
    getRecordService(ctx).getModule(module),
    templateVariables(ctx),
  ]);
  return [
    ...metadata.fields.filter(isMergeField).map(({ apiName, label, custom }) => ({
      module: module as string,
      name: apiName,
      label,
      ...(custom ? { custom: true } : {}),
    })),
    ...PRODUCT_COLUMNS.map((name) => ({ module: PRODUCT_SOURCE, name, label: name })),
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

/** Printing needs what the menu entry needs: the profile's "Print View" of the module. */
async function assertPrint(ctx: OrgContext, module: DocumentModule): Promise<void> {
  const { profileKind, permissions } = await getAccessSnapshot(ctx);
  if (profileKind === "administrator") return;
  if (!(permissions.tools.printView as readonly string[]).includes(catalogueNameOf(module)))
    throw new ForbiddenError(undefined, "permission_denied");
}

async function fill(
  ctx: OrgContext,
  module: DocumentModule,
  definition: TemplateDefinition,
  record: RecordData,
): Promise<PrintDocument> {
  const hasLogo = await getInventoryTemplateStore(ctx).hasLogo();
  return fillTemplate(ctx, { module, definition, record, hasLogo });
}

async function pdfResponse(ctx: OrgContext, document: PrintDocument): Promise<Response> {
  const store = getInventoryTemplateStore(ctx);
  const images = new Map<string, { bytes: Uint8Array; mediaType: string }>();
  for (const source of imageSources(document)) {
    const image = await store.readImage(source);
    if (image) images.set(source, image);
  }
  const bytes = await writePdf(document, images);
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

const previewSchema = z.object({
  module: documentModule,
  definition: templateDefinitionSchema,
  recordId: recordId.nullable().default(null),
});

/** An unsaved template with a real record: the given one, or the newest the reader can open. */
export async function previewTemplate(ctx: OrgContext, input: unknown) {
  const { module, definition, recordId } = parseInput(previewSchema, input);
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

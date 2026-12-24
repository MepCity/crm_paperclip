import type { OrgContext } from "@crm/core";
import { catalogueNameOf, getAccessSnapshot, throughChannel } from "@crm/core/access";
import {
  ATTACHMENT_DOWNLOAD_HEADERS,
  contentDispositionAttachment,
  LocalDiskBlobStore,
  selectionBudget,
} from "@crm/core/attachments";
import { isAttachmentParent } from "@crm/core/attachments/modules";
import { defaultLanguage } from "@crm/core/default-language";
import { createDocumentMergeService, type MergeDeps } from "@crm/core/document-merges";
import { errorText, ForbiddenError, isAppError, NotFoundError, parseInput } from "@crm/core/errors";
import { isMergeModule } from "@crm/core/inventory-templates/model";
import { writePdf } from "@crm/core/inventory-templates/pdf";
import { createFixtureAttachmentLifecycle, openRecordStore } from "@crm/core/records/fixture";
import { z } from "zod";
import { supportedLanguage } from "@/i18n/resolve-language";
import { loadUserFormat } from "@/lib/format-settings";
import { getRecordService } from "@/lib/records";
import { attachFile } from "@/server/attachments/http";
import { jobQueue } from "@/server/automation/queue";
import {
  assertPrint,
  fill,
  getInventoryTemplateStore,
  templateImages,
} from "@/server/inventory-templates/service";

const attachmentBlobs = new LocalDiskBlobStore();

/**
 * One record is a print, as "Print View" allows; several leave the application as an export does
 * and need that right as well (ADR 0052).
 */
async function assertMerge(
  ctx: OrgContext,
  { module, records, attach }: { module: string; records: number; attach: boolean },
): Promise<void> {
  if (!isMergeModule(module)) throw new NotFoundError();
  await assertPrint(ctx, module);
  const { profileKind, permissions } = await getAccessSnapshot(ctx);
  if (profileKind === "administrator") return;
  if (
    records > 1 &&
    !(permissions.exportModules as readonly string[]).includes(catalogueNameOf(module))
  )
    throw new ForbiddenError(
      errorText(
        "mergeNeedsExport",
        "Creating documents for several records needs the export permission of the module.",
      ),
      "permission_denied",
    );
  if (attach && !permissions.features.attachments.create)
    throw new ForbiddenError(undefined, "permission_denied");
}

/** Whether a record is simply not there for this person, or may not leave the application. */
const isOutOfReach = (error: unknown) =>
  isAppError(error) && ["not_found", "forbidden", "record_locked"].includes(error.code);

/** One record in the template; null when it is left out. */
const filled = (
  ctx: OrgContext,
  module: string,
  definition: Parameters<typeof fill>[2],
  recordId: string,
) =>
  // Masked fields stay empty and records under a restriction are left out (ADR 0042).
  throughChannel("export", async () => {
    try {
      const record = await getRecordService(ctx).get(module, recordId);
      return await fill(ctx, module, definition, record);
    } catch (error) {
      if (isOutOfReach(error)) return null;
      throw error;
    }
  });

const source: MergeDeps["source"] = async (ctx, { module, templateId, records, attach }) => {
  await assertMerge(ctx, { module, records, attach });
  const store = getInventoryTemplateStore(ctx);
  const template = await store.forMerging(module, templateId);
  const language = supportedLanguage((await loadUserFormat(ctx)).language) ?? defaultLanguage();
  const images = templateImages(ctx);
  return {
    name: template.name,
    language,
    document: async (recordId) => {
      const document = await filled(ctx, module, template.definition, recordId);
      return (
        document && {
          name: document.title,
          bytes: await writePdf(document, await images(document)),
        }
      );
    },
    async attach(recordId, { name, bytes }) {
      if (!isAttachmentParent(module)) return;
      // The lifecycle answers synchronously, so the store must be open before it is built.
      await openRecordStore(ctx);
      await attachFile(
        {
          ctx,
          records: getRecordService(ctx),
          lifecycle: createFixtureAttachmentLifecycle(ctx),
          blobs: attachmentBlobs,
        },
        { module, recordId },
        {
          name: `${name}.pdf`,
          size: bytes.length,
          type: "application/pdf",
          stream: () => new Blob([new Uint8Array(bytes)]).stream(),
        },
        selectionBudget("record").maxBytes,
      );
    },
    used: () => store.markUsed(templateId),
  };
};

/** The mail merges of every organization; the application's worker finishes the long ones. */
export const documentMerges = createDocumentMergeService({ jobQueue, source });

const previewSchema = z.object({
  module: z.string().max(100),
  templateId: z.uuid(),
  recordId: z.string().min(1).max(100),
});

/** One record in a stored template, as the merge will write it. */
export async function previewMerge(ctx: OrgContext, input: unknown) {
  const { module, templateId, recordId } = parseInput(previewSchema, input);
  await assertMerge(ctx, { module, records: 1, attach: false });
  const { definition } = await getInventoryTemplateStore(ctx).forMerging(module, templateId);
  const document = await filled(ctx, module, definition, recordId);
  if (!document) throw new NotFoundError();
  return document;
}

export async function mergeFile(ctx: OrgContext, id: string): Promise<Response> {
  const { merge, size, body } = await documentMerges.file(ctx, id);
  return new Response(body, {
    headers: {
      ...ATTACHMENT_DOWNLOAD_HEADERS,
      "Content-Type": merge.output === "zip" ? "application/zip" : "application/pdf",
      "Content-Disposition": contentDispositionAttachment(merge.fileName ?? "document"),
      "Content-Length": String(size),
    },
  });
}

import { throughChannel } from "@crm/core/access";
import { CLIENT_CODE_LIMITS } from "@crm/core/client-code/model";
import { ValidationError } from "@crm/core/errors";
import { isRecordFileId } from "@crm/core/records";
import { z } from "zod";
import { type ApiHandlerInput, apiRoute, assertApiPermission } from "@/lib/api/server";
import { assertRuns, takeTurn } from "@/lib/client-code";
import { answerAttachment } from "@/server/attachments/wrapper";
import { readRecordFile, uploadForField } from "@/server/record-files";

export const dynamic = "force-dynamic";

const { fileBytes, nameLength, fieldPathLength } = CLIENT_CODE_LIMITS;
const id = z.string().min(1).max(nameLength);
const place = { widget: z.uuid(), module: id };
const uploadQuery = z.object({
  ...place,
  field: z.string().min(1).max(fieldPathLength),
});
const attachQuery = z.object({ ...place, record: id });
const readQuery = attachQuery.extend({ file: id });

/** Lets a widget that is on through, within its limits, and does the work as what leaves to it. */
async function forWidget<T>(
  { ctx, query, attributeUsage }: ApiHandlerInput<Record<string, string>>,
  schema: z.ZodType<T & { widget: string }>,
  work: (asked: T) => Promise<unknown>,
) {
  const asked = schema.safeParse(query);
  if (!asked.success) throw new ValidationError({ request: ["invalid"] });
  await assertRuns(ctx, { kind: "widget", id: asked.data.widget }, attributeUsage);
  takeTurn(ctx, "files");
  return throughChannel("external", () => work(asked.data));
}

/** A file that a field or the attachments of a record hold. */
export const GET = apiRoute(
  (input) =>
    forWidget(input, readQuery, async ({ module, record, file }) => {
      const { ctx, request } = input;
      if (!isRecordFileId(file))
        return answerAttachment(
          ctx,
          { module, recordId: record, attachmentId: file },
          request,
          fileBytes,
        );
      const params = { module };
      await assertApiPermission(ctx, { module: "$module", action: "view" }, { params });
      return readRecordFile(ctx, module, record, file);
    }),
  { permission: { memberOnly: "The rights to the module and its attachments are checked below." } },
);

/** With `record`: adds an attachment. With `field`: keeps a file for the record that will name it. */
export const POST = apiRoute(
  (input) => {
    const { ctx, request, query } = input;
    if (query.record !== undefined)
      return forWidget(input, attachQuery, ({ module, record }) =>
        answerAttachment(ctx, { module, recordId: record }, request, fileBytes),
      );
    return forWidget(input, uploadQuery, async ({ module, field }) => {
      const spec = (["create", "edit"] as const).map((action) => ({ module: "$module", action }));
      await assertApiPermission(ctx, { anyOf: spec }, { params: { module } });
      return { data: [await uploadForField(ctx, module, field, request)] };
    });
  },
  { permission: { memberOnly: "The rights to the module and its attachments are checked below." } },
);

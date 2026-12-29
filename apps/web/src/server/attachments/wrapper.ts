import {
  getSession,
  listMembers,
  type OrgContext,
  parseEnv,
  requireOrgContext,
  storedNames,
  userNameMap,
} from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { createUploadBatchRegistry, LocalDiskBlobStore } from "@crm/core/attachments";
import {
  errorText,
  ForbiddenError,
  isAppError,
  UnauthenticatedError,
  ValidationError,
} from "@crm/core/errors";
import { createFixtureAttachmentLifecycle, openRecordStore } from "@crm/core/records/fixture";
import { schemaGate } from "@crm/core/schema-gate";
import { fromProgram } from "@/lib/access/channel";
import { assertRoutePermission } from "@/lib/access/route-permission";
import { errorLocalizer } from "@/lib/api/error-language";
import { errorLanguage } from "@/lib/api/server";
import { encodeError, retryHeaders } from "@/lib/api/wire/errors";
import { getRecordService } from "@/lib/records";
import { getDocumentStore } from "@/server/documents/service";
import { maintenanceResponse } from "@/server/maintenance";
import { type AttachmentParams, handleAttachmentRequest } from "./http";

const blobs = new LocalDiskBlobStore();
const batches = createUploadBatchRegistry();

/** One attachment request of a person whose organization is known: their profile, then the work. */
export async function answerAttachment(
  ctx: OrgContext,
  params: AttachmentParams,
  request: Request,
  maxFileBytes?: number,
): Promise<Response> {
  const method = request.method.toUpperCase();
  assertRoutePermission(
    await getAccessSnapshot(ctx),
    {
      allOf: [
        {
          feature: "attachments",
          action: method === "GET" ? "view" : method === "DELETE" ? "delete" : "create",
        },
        { module: "$module", action: "view" },
      ],
    },
    { params: params as unknown as Record<string, string>, method },
  );
  // The lifecycle answers synchronously, so the store must be open before it is built.
  await openRecordStore(ctx);
  return handleAttachmentRequest(
    {
      ctx,
      records: getRecordService(ctx),
      lifecycle: createFixtureAttachmentLifecycle(ctx),
      blobs,
      batches,
      maxFileBytes,
      memberNames: () => userNameMap(fromProgram(request) ? storedNames(ctx) : ctx),
      sourceMemberIds: async () => new Set((await listMembers(ctx)).map(({ userId }) => userId)),
      sourceRecords: () => getRecordService(ctx, { source: "import", automation: false }),
      readDocument: (id) => getDocumentStore(ctx).readContent(id),
      errorLocalizer: async () => errorLocalizer(await errorLanguage(ctx.userId)),
    },
    params,
    request,
  );
}

/** Same gate order as `apiRoute` (origin, session, organization header), but the handler owns the Response. */
export function attachmentRoute() {
  return async (
    request: Request,
    context: { params?: Promise<AttachmentParams> },
  ): Promise<Response> => {
    if ((await schemaGate().state()) !== "ready") return maintenanceResponse(request);
    let userId: string | undefined;
    try {
      if (request.method.toUpperCase() !== "GET") {
        const origin = request.headers.get("Origin");
        if (origin !== new URL(parseEnv(process.env).APP_URL).origin) throw new ForbiddenError();
      }
      const session = await getSession(request.headers);
      if (!session) throw new UnauthenticatedError();
      userId = session.user.id;
      const orgSlug = request.headers.get("X-CRM-ORG");
      if (orgSlug === null || orgSlug.trim() === "")
        throw new ValidationError({
          organization: [errorText("organizationHeader", "An organization header is required.")],
        });
      const ctx = await requireOrgContext(request.headers, orgSlug);
      return await answerAttachment(ctx, (await context.params) as AttachmentParams, request);
    } catch (error) {
      if (!isAppError(error)) console.error("Unexpected API error", error);
      const encoded = encodeError(error, errorLocalizer(await errorLanguage(userId)));
      return Response.json(encoded.body, {
        status: encoded.status,
        headers: { "Cache-Control": "no-store", ...retryHeaders(encoded.body) },
      });
    }
  };
}

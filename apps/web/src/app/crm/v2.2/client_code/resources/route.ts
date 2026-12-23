import { CLIENT_CODE_LIMITS } from "@crm/core/client-code";
import { ValidationError } from "@crm/core/errors";
import { apiRoute } from "@/lib/api/server";
import { getStaticResources } from "@/lib/client-code";
import { noteSettings } from "@/server/audit-log/record";
import { readCodeUpload, uploadAnswer } from "@/server/code-upload";

export const dynamic = "force-dynamic";

/** Stores a new file, or a change of the one named by `?id=`. */
export const POST = apiRoute(
  ({ ctx, query, request }) =>
    uploadAnswer(async () => {
      const { data, file } = await readCodeUpload(request, CLIENT_CODE_LIMITS.resourceBytes);
      if (!query.id && !file) throw new ValidationError({ file: ["required"] });
      const saved =
        query.id || !file
          ? await getStaticResources().save(ctx, query.id ?? "", data, Number(data.revision), file)
          : await getStaticResources().create(ctx, data, file);
      await noteSettings(ctx, {
        area: "static_resources",
        action: query.id ? "updated" : "created",
        targetId: saved.id,
        targetName: saved.name,
      });
      return { resource: saved };
    }),
  { permission: { admin: "moduleCustomization" } },
);

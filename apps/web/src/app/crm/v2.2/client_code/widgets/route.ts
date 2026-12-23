import { CLIENT_CODE_LIMITS } from "@crm/core/client-code";
import { apiRoute } from "@/lib/api/server";
import { getWidgets } from "@/lib/client-code";
import { noteSettings } from "@/server/audit-log/record";
import { readCodeUpload, uploadAnswer } from "@/server/code-upload";

export const dynamic = "force-dynamic";

/** The widgets of the home page, or with `?module=` those of a record page. */
export const GET = apiRoute(
  async ({ ctx, query }) => ({ widgets: await getWidgets().offered(ctx, query.module || null) }),
  { permission: { memberOnly: "Names only; every request of a widget is checked on its own." } },
);

/** Stores a new widget, or a change of the one named by `?id=`. */
export const POST = apiRoute(
  ({ ctx, query, request }) =>
    uploadAnswer(async () => {
      const { data, file } = await readCodeUpload(request, CLIENT_CODE_LIMITS.widgetArchiveBytes);
      const saved = query.id
        ? await getWidgets().save(ctx, query.id, data, Number(data.revision), file?.bytes)
        : await getWidgets().create(ctx, data, file?.bytes);
      await noteSettings(ctx, {
        area: "widgets",
        action: query.id ? "updated" : "created",
        targetId: saved.id,
        targetName: saved.name,
        ...(saved.module ? { module: saved.module } : {}),
      });
      return { widget: saved };
    }),
  { permission: { admin: "moduleCustomization" } },
);

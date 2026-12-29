import { getSession } from "@crm/core";
import { widgetKey } from "@crm/core/client-code";
import { WIDGET_SANDBOX } from "@crm/core/client-code/model";
import { NotFoundError, UnauthenticatedError } from "@crm/core/errors";
import { frameSandbox } from "@crm/core/web-tabs/model";
import { apiRoute } from "@/lib/api/server";
import { getWidgets } from "@/lib/client-code";
import { appOrigin } from "@/lib/web-tabs";

export const dynamic = "force-dynamic";

/** Where the frame of a widget goes and how far it is locked in, for this session. */
export const GET = apiRoute<{ widgetId: string }>(
  async ({ ctx, params, request }) => {
    const widget = await getWidgets().open(ctx, params.widgetId);
    const { id, name, version, hosting, page } = widget;
    if (hosting === "external") {
      const sandbox = frameSandbox(page, { origin: appOrigin() });
      if (sandbox === null) throw new NotFoundError();
      return { name, address: page, sandbox, internal: false };
    }
    const session = await getSession(request.headers);
    if (!session) throw new UnauthenticatedError();
    const key = widgetKey({ session: session.sessionId, org: ctx.orgId, widget: id, version });
    const path = page.split("/").map(encodeURIComponent).join("/");
    return {
      name,
      address: `/crm/v2.2/widget_files/${key}/${path}`,
      sandbox: WIDGET_SANDBOX,
      internal: true,
    };
  },
  { permission: { memberOnly: "A widget is for everybody; its requests are checked one by one." } },
);

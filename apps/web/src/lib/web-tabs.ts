import { parseEnv } from "@crm/core";
import { shownModuleNames } from "@crm/core/records/made";
import { createWebTabs, type WebTabs } from "@crm/core/web-tabs";
import { requireActionPermission } from "./access/action-guard";
import { getWidgets } from "./client-code";
import { builtInNames, getMadeModules } from "./made-modules";

export const appOrigin = () => new URL(parseEnv(process.env).APP_URL).origin;

let tabs: WebTabs | undefined;

export const getWebTabs = (): WebTabs =>
  (tabs ??= createWebTabs({
    assertManager: (ctx) => requireActionPermission(ctx, { admin: "moduleCustomization" }),
    async reservedNames(ctx) {
      // Loads what the organization has made and renamed.
      await getMadeModules(ctx).list();
      return [...shownModuleNames(ctx.orgId, builtInNames).values()].flat();
    },
    origin: appOrigin,
    widget: (ctx, id) => getWidgets().forWebTab(ctx, id),
  }));

import { queryForCode } from "@crm/core/queries";
import { shownModuleNames } from "@crm/core/records/made";
import { createUiComponents, type UiComponents } from "@crm/core/ui-components";
import { actionSource, customButtons } from "@/server/custom-actions/service";
import { builtInNames, getMadeModules } from "./made-modules";
import { getWebTabs } from "./web-tabs";

let components: UiComponents | undefined;

/** Interface components; what somebody may do or open is decided by their profile (ADR 0041). */
export const getUiComponents = (): UiComponents =>
  (components ??= createUiComponents({
    async menuNames(ctx) {
      await getMadeModules(ctx).list();
      return [
        ...[...shownModuleNames(ctx.orgId, builtInNames).values()].flat(),
        ...(await getWebTabs().list(ctx)).map(({ name }) => name),
      ];
    },
    fields: (ctx, module) => actionSource.fields(ctx, module),
    values: (ctx, module, target, used) => actionSource.values(ctx, module, target, used),
    buttonComponent: (ctx, module, id) => customButtons().componentOf(ctx, module, id),
    storedQuery: queryForCode,
    webTab: (ctx, id) => getWebTabs().open(ctx, id),
  }));

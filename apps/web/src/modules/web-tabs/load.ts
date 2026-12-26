import type { OrgContext } from "@crm/core";
import { profileChoices } from "@crm/core/access";
import { isFunctionAdmin } from "@crm/core/functions";
import { getWidgets } from "@/lib/client-code";
import { getUiComponents } from "@/lib/ui-components";
import { getWebTabs } from "@/lib/web-tabs";

/** What the editor offers to choose from, and the details its preview shows. */
export async function editorChoices(ctx: OrgContext) {
  const [profiles, values, widgets, components] = await Promise.all([
    profileChoices(ctx),
    getWebTabs().ownValues(ctx),
    // Only administrators see the widgets, and so can choose one.
    isFunctionAdmin(ctx).then((admin) => (admin ? getWidgets().list(ctx) : [])),
    getUiComponents().choices(ctx),
  ]);
  return {
    values,
    components,
    widgets: widgets.filter(({ type }) => type === "web_tab").map(({ id, name }) => ({ id, name })),
    profiles: profiles
      .filter(({ kind }) => kind !== "administrator")
      .map(({ id, name }) => ({ id, name })),
  };
}

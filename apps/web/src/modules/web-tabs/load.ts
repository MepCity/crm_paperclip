import type { OrgContext } from "@crm/core";
import { profileChoices } from "@crm/core/access";
import { getWebTabs } from "@/lib/web-tabs";

/** What the editor offers to choose from, and the details its preview shows. */
export async function editorChoices(ctx: OrgContext) {
  const [profiles, values] = await Promise.all([profileChoices(ctx), getWebTabs().ownValues(ctx)]);
  return {
    values,
    profiles: profiles
      .filter(({ kind }) => kind !== "administrator")
      .map(({ id, name }) => ({ id, name })),
  };
}

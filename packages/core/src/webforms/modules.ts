import { getAccessSnapshot } from "../access/context";
import { configures } from "../access-gate";
import { errorText, NotFoundError } from "../errors";
import { openModules } from "../records/fixture/made/service";
import { loadedStore } from "../records/fixture/open-store";
import { isMadeModule } from "../records/made-modules";
import type { OrgContext } from "../tenancy/types";
import { webformModuleStatus } from "./types";

export async function availableWebformModule(ctx: OrgContext, module: string): Promise<boolean> {
  if (isMadeModule(module)) await openModules(ctx);
  return webformModuleStatus(module, loadedStore(ctx.orgId)?.made.get(module)) === "available";
}

export async function assertAvailableWebformModule(ctx: OrgContext, module: string): Promise<void> {
  if (!(await availableWebformModule(ctx, module))) throw unavailableModule();
}

function unavailableModule(): NotFoundError {
  return new NotFoundError(
    errorText("webformModuleUnavailable", "This module is unavailable for web forms."),
  );
}

export async function canSetUpWebforms(ctx: OrgContext): Promise<(module: string) => boolean> {
  if (ctx.role === "admin") return () => true;
  const [snapshot] = await Promise.all([getAccessSnapshot(ctx), openModules(ctx)]);
  const made = loadedStore(ctx.orgId)?.made;
  return (module) => {
    const entry = made?.get(module);
    return !(entry?.team && entry.deletedTime) && configures(snapshot, module, "manageWebforms");
  };
}

export async function assertWebformSetup(ctx: OrgContext, module: string): Promise<void> {
  if (!(await canSetUpWebforms(ctx))(module)) throw unavailableModule();
}

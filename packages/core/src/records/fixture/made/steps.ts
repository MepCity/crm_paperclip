import { assertProfiles, setModuleAccess } from "../../../access/made-modules";
import { assertTeamspace, foundTeamModule } from "../../../access/team-founding";
import { removeModuleSettings, settingsUse } from "./cleanup";
import type { MadeModuleSteps } from "./service";

export const madeStepsInDatabase: MadeModuleSteps = {
  assertProfiles,
  access: (ctx, module, profileIds) => setModuleAccess(ctx, module, profileIds),
  assertTeamspace,
  team: foundTeamModule,
  settingsUse,
  cleanup: removeModuleSettings,
};

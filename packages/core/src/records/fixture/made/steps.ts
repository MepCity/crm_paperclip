import { assertProfiles, setModuleAccess } from "../../../access/made-modules";
import { removeModuleSettings, settingsUse } from "./cleanup";
import type { MadeModuleSteps } from "./service";

export const madeStepsInDatabase: MadeModuleSteps = {
  assertProfiles,
  access: (ctx, module, profileIds) => setModuleAccess(ctx, module, profileIds),
  settingsUse,
  cleanup: removeModuleSettings,
};

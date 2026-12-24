import type { FixtureModuleHooks } from "../hooks";
import { applyProjectTaskRules } from "../projects/rules";

export const tasksHooks: FixtureModuleHooks = {
  applyRules(fields, input, previous, ctx) {
    fields.Closed_Time =
      fields.Status === "Completed"
        ? previous?.Status === "Completed"
          ? (previous.Closed_Time ?? fields.Modified_Time ?? null)
          : (fields.Modified_Time ?? null)
        : null;
    applyProjectTaskRules(fields, input, previous, ctx);
  },
};

import { errorText, ValidationError } from "../../../errors";
import type { FieldValue } from "../../contract";
import type { FixtureModuleHooks } from "../hooks";
export function referenceId(value: FieldValue | undefined): string | null {
  return value !== null &&
    typeof value === "object" &&
    "id" in value &&
    typeof value.id === "string"
    ? value.id
    : null;
}
export const campaignsHooks: FixtureModuleHooks = {
  applyRules(fields, input, _previous, ctx) {
    // A5-26: dates are calendar days (YYYY-MM-DD), so they compare as text. Only a write that
    // sets a date is checked: an old record keeps its other fields editable.
    const start = fields.Start_Date;
    const end = fields.End_Date;
    const datesChanged = "Start_Date" in input || "End_Date" in input;
    if (
      datesChanged &&
      typeof start === "string" &&
      typeof end === "string" &&
      start &&
      end &&
      end < start
    )
      throw new ValidationError({
        End_Date: [
          errorText("campaignEndBeforeStart", "The end date cannot be before the start date."),
        ],
      });
    const visited = new Set([String(fields.id)]);
    let parent = referenceId(fields.Parent_Campaign);
    while (parent) {
      if (visited.has(parent))
        throw new ValidationError({
          Parent_Campaign: [
            errorText("campaignAncestor", "A campaign cannot be its own ancestor."),
          ],
        });
      visited.add(parent);
      parent = referenceId(
        ctx.moduleStore("Campaigns").records.get(parent)?.fields.Parent_Campaign,
      );
    }
  },
};

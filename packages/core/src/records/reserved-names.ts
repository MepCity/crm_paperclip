import { foldCase } from "../text";
import { ABM_FIELDS } from "./abm";
import { CURRENCY_FIELD, EXCHANGE_RATE_FIELD } from "./currencies";
import { DEAL_TEAM_FIELD } from "./deal-team";
import { PIPELINE_FIELD } from "./pipelines";
import { SCORE_FIELDS, TOUCH_POINT_FIELDS } from "./scoring";
import { SEGMENT_FIELDS } from "./segmentation";
import { OWN_TERRITORY_FIELD, TERRITORY_FIELD } from "./territories";

/** Ending of the names that the server gives its own fields. */
const SERVER_SUFFIX = "__s";

/** Every field the server adds to modules by itself, whenever a feature is first used. */
export const SYSTEM_FIELD_NAMES: readonly string[] = [
  ...[TERRITORY_FIELD, OWN_TERRITORY_FIELD, DEAL_TEAM_FIELD],
  ...[CURRENCY_FIELD, EXCHANGE_RATE_FIELD, PIPELINE_FIELD],
  ...[...SCORE_FIELDS, ...TOUCH_POINT_FIELDS, ...SEGMENT_FIELDS, ...ABM_FIELDS],
  "Locked__s",
];

const RESERVED: ReadonlySet<string> = new Set(["id", ...SYSTEM_FIELD_NAMES].map(foldCase));

/**
 * Whether a new field may not be called this. Fields that already have such a name keep it, with
 * everything in them; the server's own field steps aside then.
 */
export const isReservedFieldName = (apiName: string): boolean => {
  const name = foldCase(apiName);
  return RESERVED.has(name) || name.endsWith(SERVER_SUFFIX);
};

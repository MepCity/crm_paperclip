import type { BlueprintDefinition, BlueprintHead } from "@crm/core/blueprints/model";

/** Failed calls carry a sentence for the user; `fields` maps a place to codes or sentences. */
export type BlueprintResult<T = null> =
  | { ok: true; value: T }
  | {
      ok: false;
      message: string;
      fields?: Readonly<Record<string, readonly string[]>>;
    };

export interface BlueprintVersion {
  head: BlueprintHead;
  definition: BlueprintDefinition;
}

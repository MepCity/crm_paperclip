import type { FieldDefinition } from "@crm/core/records";
import type { WizardModule } from "@crm/core/wizards/model";
import type { Named } from "@/modules/automation-rules/types";
import type { ButtonSettingsData } from "@/modules/custom-actions/port";
import type { WizardFormFields } from "./fields";

/** Failed calls carry a sentence for the user; `fields` maps a place to codes or sentences. */
export type WizardResult<T = null> =
  | { ok: true; value: T }
  | {
      ok: false;
      message: string;
      fields?: Readonly<Record<string, readonly string[]>>;
    };

/** What the builder offers to choose from. */
export interface WizardChoices {
  module: WizardModule;
  fields: readonly FieldDefinition[];
  form: WizardFormFields;
  users: readonly Named[];
  roles: readonly Named[];
  groups: readonly Named[];
  profiles: readonly Named[];
  emailTemplates: readonly Named[];
  widgets?: readonly Named[];
  queries?: readonly (Named & { params: readonly string[] })[];
  functions?: ButtonSettingsData["functions"];
}

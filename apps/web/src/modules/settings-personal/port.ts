import type { PersonalFormatInput, PersonalSettings, ProfileField } from "@crm/core";
import type { ActionState } from "@/lib/action";

export type { PersonalFormatInput, PersonalSettings, ProfileField };

export type PersonalSettingsUser = {
  name: string;
  email: string;
  /** Access role, profile and organisation of the signed-in member. */
  role?: string;
  profile?: string;
  organization?: string;
};

export type PersonalSettingsActions = {
  saveFormat(input: PersonalFormatInput): Promise<ActionState>;
  saveProfile(input: Partial<Record<ProfileField, string>>): Promise<ActionState>;
};

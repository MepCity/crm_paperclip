import type {
  NameFormatInput,
  PersonalFormatInput,
  PersonalSettings,
  ProfileField,
} from "@crm/core";
import type { ActionState } from "@/lib/action";
import type { SignatureActions } from "@/modules/email-settings/signatures-editor";

export type { PersonalFormatInput, PersonalSettings, ProfileField };

export type PersonalSettingsUser = {
  name: string;
  email: string;
  /** Access role, profile and organisation of the signed-in member. */
  role?: string;
  profile?: string;
  organization?: string;
  /** The organization was made by this person: nobody can take their rights away. */
  owner?: boolean;
};

export type PersonalSettingsActions = {
  saveFormat(input: PersonalFormatInput): Promise<ActionState>;
  saveNames(input: NameFormatInput): Promise<ActionState>;
  saveProfile(input: Partial<Record<ProfileField, string>>): Promise<ActionState>;
  signatures: SignatureActions;
};

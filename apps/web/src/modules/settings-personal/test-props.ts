import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "@crm/core/format";
import { DEFAULT_TEAMSPACE } from "@crm/core/teamspaces/model";
import type { PersonalSettings, PersonalSettingsActions } from "./port";

/** Screen props of a user who changed nothing yet; tests only. */
export function personalSettingsProps(change: Partial<PersonalSettings> = {}) {
  const settings: PersonalSettings = {
    language: null,
    profile: {
      firstName: "Ada",
      lastName: "Lovelace",
      alias: "",
      phone: "",
      mobile: "",
      website: "",
      fax: "",
      birthDate: "",
      street: "",
      city: "",
      state: "",
      zipCode: "",
      country: "",
    },
    format: {
      countryLocale: null,
      timeZone: null,
      dateFormat: null,
      timeFormat: null,
      numberFormat: null,
      distanceUnit: null,
    },
    names: { nameOrder: null, nameSort: null },
    audit: {
      invitedBy: null,
      addedAt: null,
      joinedAt: null,
      updatedAt: "2026-11-25T18:05:00.000Z",
    },
    groups: [],
    ...change,
  };
  const actions: PersonalSettingsActions = {
    saveFormat: async () => ({ status: "success" }),
    saveNames: async () => ({ status: "success" }),
    saveProfile: async () => ({ status: "success" }),
    signatures: {
      save: async () => ({ status: "success" }),
      remove: async () => ({ status: "success" }),
    },
  };
  return {
    settings,
    teamspaces: [{ id: DEFAULT_TEAMSPACE, name: "" }],
    signatures: [],
    actions,
    organizationFormat: formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT),
  };
}

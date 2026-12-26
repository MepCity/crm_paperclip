import {
  ADDRESS_PART_ORDER,
  ADDRESS_PARTS,
  addressPartName,
  isAddress,
} from "../records/address-fields";
import { countryOptions, stateOptions } from "../records/fixture/contacts/address-picklists";
import { COUNTRY_SET, STATE_SET } from "./global-sets";
import type { CustomizationField } from "./types";

/** A parent's definition owns all its scalar fields, including their stable identities. */
export function addressPartsOf(field: CustomizationField): CustomizationField[] {
  if (!isAddress(field)) return [];
  return ADDRESS_PART_ORDER.map((suffix) => {
    const [label, dataType, maxLength] = ADDRESS_PARTS[suffix];
    return {
      id: `${field.id}:${suffix}`,
      lifecycle: field.lifecycle,
      apiName: addressPartName(field.apiName, suffix),
      label: `${field.label} - ${label}`,
      dataType,
      maxLength,
      views: field.views,
      required: field.required && suffix === "Street_Address",
      readOnly: field.readOnly,
      unique: false,
      massUpdate: false,
      addressPart: { parent: field.apiName, suffix },
      ...(suffix === "Country_Region" ? { picklist: countryOptions, globalSet: COUNTRY_SET } : {}),
      ...(suffix === "State_Province" ? { picklist: stateOptions, globalSet: STATE_SET } : {}),
    };
  });
}

import type { FieldDefinition } from "./contract";

export const ADDRESS_PARTS = {
  Country_Region: ["Country / Region", "picklist", 120],
  Flat_House_No_Building_Apartment_Name: [
    "Flat / House No./ Building / Apartment Name",
    "text",
    255,
  ],
  Street_Address: ["Street Address", "text", 255],
  City: ["City", "text", 255],
  State_Province: ["State / Province", "picklist", 120],
  Zip_Postal_Code: ["Zip / Postal Code", "text", 255],
  Coordinates_Latitude: ["Latitude", "double", 50],
  Coordinates_Longitude: ["Longitude", "double", 50],
} as const;

export type AddressPart = keyof typeof ADDRESS_PARTS;
export const ADDRESS_PART_ORDER = Object.keys(ADDRESS_PARTS) as AddressPart[];
export const MAX_FIELD_API_NAME = 120;
export const MAX_ADDRESS_API_NAME =
  MAX_FIELD_API_NAME - 1 - Math.max(...ADDRESS_PART_ORDER.map((part) => part.length));

export const addressPartName = (parent: string, part: AddressPart) => `${parent}_${part}`;
export const addressPartNames = (parent: string) =>
  ADDRESS_PART_ORDER.map((part) => addressPartName(parent, part));

export const isAddress = (field: Pick<FieldDefinition, "dataType">) => field.dataType === "address";

const BUILT_IN_PARTS = [
  ...["Country", "Flat_House_No_Building_Apartment_Name", "Street", "City", "State"],
  // The postal code has another name in each kind of module.
  ...["Zip_Code", "Zip", "Code", "Coordinates", "Latitude", "Longitude"],
];

/** The fields that hold the parts of an address; none for a field of another kind. */
export function addressPartsAmong(
  field: Pick<FieldDefinition, "apiName" | "dataType" | "readOnly"> | undefined,
  known: { has(name: string): boolean },
): string[] {
  if (!field) return [];
  const names = isAddress(field)
    ? addressPartNames(field.apiName)
    : // A built-in address is a text the server composes: `Billing_Address` of `Billing_City`.
      field.readOnly && /^(.+_)?Address$/.test(field.apiName)
      ? BUILT_IN_PARTS.map((part) => field.apiName.slice(0, -"Address".length) + part)
      : [];
  return names.filter((name) => known.has(name));
}

/** The names with the parts of every address among them. */
export const withAddressParts = (
  names: Iterable<string>,
  fields: ReadonlyMap<string, FieldDefinition>,
): Set<string> =>
  new Set([...names].flatMap((name) => [name, ...addressPartsAmong(fields.get(name), fields)]));

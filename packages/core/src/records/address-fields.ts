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

/** The addresses that standard modules have, and what may stand behind their prefix. */
const BUILT_IN_ADDRESS = /^(Billing_|Shipping_|Mailing_|Other_|)Address$/;
const BUILT_IN_PARTS = [
  ...["Country", "Flat_House_No_Building_Apartment_Name", "Street", "City", "State"],
  // The postal code has another name in each kind of module.
  ...["Zip_Code", "Zip", "Code", "Coordinates", "Latitude", "Longitude"],
];

type Fields = ReadonlyMap<string, FieldDefinition>;

/**
 * The fields that hold the parts of an address; none for a field of another kind. A field of the
 * organization is a part of its own address only, whatever its name is.
 */
export function addressPartsAmong(field: FieldDefinition | undefined, fields: Fields): string[] {
  if (!field) return [];
  if (isAddress(field)) return addressPartNames(field.apiName).filter((name) => fields.has(name));
  const prefix = field.custom ? undefined : BUILT_IN_ADDRESS.exec(field.apiName)?.[1];
  if (prefix === undefined) return [];
  return BUILT_IN_PARTS.map((part) => prefix + part).filter(
    (name) => fields.has(name) && !fields.get(name)?.custom,
  );
}

/** A part can be entered only with these: a state is picked by country, coordinates are a pair. */
const ENTERED_WITH = [
  ["State", "Country"],
  ["State_Province", "Country_Region"],
  ["Latitude", "Longitude"],
  ["Longitude", "Latitude"],
] as const;

/**
 * The names with the parts of every address among them, except the kept parts and what those are
 * entered with.
 */
export function withAddressParts(
  names: Iterable<string>,
  fields: Fields,
  kept: (name: string) => boolean = () => false,
): Set<string> {
  const all = new Set(names);
  for (const name of [...all]) {
    const parts = addressPartsAmong(fields.get(name), fields);
    const stay = new Set(
      parts
        .filter(kept)
        .flatMap((part) => [
          part,
          ...ENTERED_WITH.flatMap(([end, other]) =>
            part === end || part.endsWith(`_${end}`) ? [part.slice(0, -end.length) + other] : [],
          ),
        ]),
    );
    for (const part of parts) if (!stay.has(part)) all.add(part);
  }
  return all;
}

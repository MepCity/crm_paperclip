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

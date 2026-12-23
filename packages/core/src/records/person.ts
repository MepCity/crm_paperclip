import type { FieldDefinition } from "./contract";

/** The field with the address a person is known by: "Email", or the first field of that type. */
export function emailField(
  fields: readonly Pick<FieldDefinition, "apiName" | "dataType">[],
): string | undefined {
  const addresses = fields.filter((field) => field.dataType === "email");
  return (addresses.find((field) => field.apiName === "Email") ?? addresses[0])?.apiName;
}

import type { FieldDefinition, FieldValue, ModuleApiName } from "@crm/core/records";

const PERSON_MODULES: ReadonlySet<string> = new Set(["Leads", "Contacts"]);

const COMMON_SALUTATIONS: readonly string[] = [
  "Mr.",
  "Mrs.",
  "Ms.",
  "Dr.",
  "Prof.",
  "Mr",
  "Mrs",
  "Ms",
  "Dr",
  "Prof",
  "Bay",
  "Bayan",
  "Hanım",
  "Sn.",
  "Sayın",
];

/** Collects salutation picklist labels (stored + localized) for stripping in person lists. */
export function salutationLabelsFrom(
  fields: readonly Pick<FieldDefinition, "apiName" | "picklist">[] | undefined,
): string[] {
  const field = fields?.find((item) => item.apiName === "Salutation");
  if (!field?.picklist) return [];
  const values = new Set<string>();
  for (const option of field.picklist) {
    for (const candidate of [option.storedValue, option.displayValue]) {
      const trimmed = candidate?.trim();
      if (trimmed && trimmed !== "-None-") values.add(trimmed);
    }
  }
  return [...values];
}

function stripToken(name: string, token: string): string | null {
  if (name.startsWith(`${token} `)) {
    const rest = name.slice(token.length + 1).trim();
    return rest || null;
  }
  if (name.endsWith(` ${token}`)) {
    const rest = name.slice(0, -(token.length + 1)).trim();
    return rest || null;
  }
  const middle = ` ${token} `;
  const index = name.indexOf(middle);
  if (index > 0) {
    const rest = `${name.slice(0, index)} ${name.slice(index + middle.length)}`.trim();
    return rest || null;
  }
  return null;
}

/**
 * In Leads and Contacts lists the name column omits the salutation (Mr./Ms./Bay...).
 * Sorting, search and record detail pages keep the stored full name.
 */
export function listPersonName(
  module: ModuleApiName | undefined,
  fieldApiName: string,
  value: FieldValue,
  salutation?: FieldValue,
  salutationOptions?: readonly string[],
): FieldValue {
  if (!module || !PERSON_MODULES.has(module) || fieldApiName !== "Full_Name") return value;
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return value;

  if (typeof salutation === "string") {
    const exact = salutation.trim();
    if (exact && exact !== "-None-") {
      const stripped = stripToken(trimmed, exact);
      if (stripped) return stripped;
    }
  }

  const candidates = [...new Set([...(salutationOptions ?? []), ...COMMON_SALUTATIONS])].sort(
    (a, b) => b.length - a.length,
  );
  for (const candidate of candidates) {
    const stripped = stripToken(trimmed, candidate);
    if (stripped) return stripped;
  }
  return value;
}

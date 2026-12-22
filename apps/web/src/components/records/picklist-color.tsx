import type { FieldDefinition, FieldValue, PicklistColor } from "@crm/core/records";

const TOKENS: Record<PicklistColor, string> = {
  gray: "--color-text-muted",
  blue: "--color-accent-blue",
  green: "--color-success",
  yellow: "--color-accent-yellow",
  orange: "--color-accent-orange",
  red: "--color-danger",
  pink: "--color-accent-pink",
  purple: "--color-accent-purple",
};

/** The colour itself, for a dot beside an option in a list of choices. */
export const picklistColor = (color: PicklistColor | undefined): string | undefined =>
  color && `var(${TOKENS[color]})`;

/** A chosen option on its colour; the text stays dark so every colour is readable. */
export function ColoredOption({ color, children }: { color: PicklistColor; children: string }) {
  return (
    <span
      data-picklist-color={color}
      className="inline-block rounded px-1.5"
      style={{ backgroundColor: `color-mix(in srgb, ${picklistColor(color)} 22%, transparent)` }}
    >
      {children}
    </span>
  );
}

/** The options of a picklist value with their colours; undefined when none of them has one. */
export function coloredOptions(field: FieldDefinition, value: FieldValue) {
  if (field.dataType !== "picklist" && field.dataType !== "multiselectpicklist") return undefined;
  const chosen = (Array.isArray(value) ? value : [value]).map((item) => ({
    text: String(item),
    option: field.picklist?.find((option) => option.storedValue === item),
  }));
  if (!chosen.some(({ option }) => option?.color)) return undefined;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {chosen.map(({ text, option }) =>
        option?.color ? (
          <ColoredOption key={text} color={option.color}>
            {option.displayValue}
          </ColoredOption>
        ) : (
          <span key={text}>{option?.displayValue ?? text}</span>
        ),
      )}
    </span>
  );
}

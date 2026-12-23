import { type ErrorText, errorText } from "../errors";

/** A keyed text whose English sentence has its values filled in, as readers of English see it. */
export const filledText = (
  key: string,
  text: string,
  values: Record<string, string | number> = {},
): ErrorText =>
  errorText(
    key,
    text.replace(/\{(\w+)\}/g, (gap, name: string) => String(values[name] ?? gap)),
    values,
  );

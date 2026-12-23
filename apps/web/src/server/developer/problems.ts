import { type ErrorText, errorText, isAppError, ValidationError } from "@crm/core/errors";

/** Sentences for the codes the services of the developer pages answer with. */
const SENTENCES: Readonly<Record<string, ErrorText>> = {
  required: errorText("problemRequired", "Fill this in."),
  taken: errorText("problemTaken", "This name is already used."),
  too_long: errorText("problemTooLong", "This is too long."),
  type: errorText("problemType", "The value does not fit the type."),
  invalid: errorText("problemInvalid", "Check this value."),
};

/**
 * For callers without a screen, which has its own words for every code: the REST API and the code
 * of functions. `names` turns the names of the service into theirs.
 */
export async function inWords<T>(
  work: Promise<T>,
  names: Readonly<Record<string, string>> = {},
): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const known =
      isAppError(error) && error.code === "validation" ? (error as ValidationError) : null;
    if (known?.messageKey !== "checkFields") throw error;
    throw new ValidationError(
      Object.fromEntries(
        Object.entries(known.fieldErrors).map(([place, codes]) => [
          names[place] ?? place,
          codes.map((code) => SENTENCES[code] ?? code),
        ]),
      ),
    );
  }
}

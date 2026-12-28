import {
  ConflictError,
  type ErrorText,
  errorText,
  type FieldErrorInput,
  isAppError,
  ValidationError,
} from "../../errors";
import type { RecordAccessChecker } from "../access-policy";
import type { RecordInput, RecordService } from "../contract";

/** Of an error by field: `Subform[0].Column` belongs to `Subform`. */
const fieldOf = (name: string) => name.split(/[[.]/)[0] ?? name;

const refused = () =>
  errorText(
    "unseenFieldRefused",
    "A field that you may not see does not allow this. Ask somebody who manages the CRM for help.",
  );

/**
 * A refusal without the names of fields that are hidden from the person: the rules of an
 * organization can ask for such a field, and its name alone tells that it is there. The person
 * reads that a field they may not see stands in the way.
 */
export function concealed(error: unknown, known: (name: string) => boolean): unknown {
  if (!isAppError(error)) return error;
  if (error.code === "conflict") {
    const { field } = error as ConflictError;
    return field === undefined || known(field) ? error : new ConflictError(refused());
  }
  if (error.code !== "validation") return error;
  const {
    fieldErrors,
    fieldErrorTexts,
    message,
    messageKey,
    messageValues,
    reason,
    duplicateField,
  } = error as ValidationError;
  const names = Object.keys(fieldErrors);
  const seen = names.filter((name) => known(name) || known(fieldOf(name)));
  if (seen.length === names.length) return error;
  const fields: FieldErrorInput = Object.fromEntries(
    seen.map((name) => [
      name,
      (fieldErrors[name] ?? []).map((text, index) => fieldErrorTexts?.[name]?.[index] ?? text),
    ]),
  );
  const own: string | ErrorText = messageKey
    ? errorText(messageKey, message, { ...messageValues })
    : message;
  return new ValidationError(
    fields,
    // The words of a validation rule were written for whoever saves the record.
    reason === "rule"
      ? own
      : reason === "mandatory"
        ? errorText(
            "unseenFieldMissing",
            "A required field that you may not see is empty. Ask somebody who manages the CRM for help.",
          )
        : refused(),
    reason,
    duplicateField && seen.includes(duplicateField) ? duplicateField : undefined,
  );
}

type Writes = Pick<
  RecordService,
  "create" | "update" | "massUpdate" | "merge" | "convertLead" | "convertDocument"
>;

/** The writes of a record service whose refusals name no field that is hidden from the person. */
export function concealingUnseen<T extends Writes>(
  service: T,
  accessFor: () => Promise<Pick<RecordAccessChecker, "absentFields"> | undefined>,
): T {
  const guarded = async <R>(
    modules: readonly string[],
    sent: readonly (RecordInput | undefined)[],
    work: () => Promise<R>,
  ): Promise<R> => {
    try {
      return await work();
    } catch (error) {
      const access = await accessFor();
      if (!access) throw error;
      // A name they sent tells nothing new.
      const visible = (name: string) =>
        !modules.some((module) => access.absentFields(module).has(name));
      if (
        isAppError(error) &&
        (error.code === "conflict" || (error as ValidationError).duplicateField)
      )
        throw concealed(error, visible);
      throw concealed(
        error,
        (name) => visible(name) || sent.some((input) => input && Object.hasOwn(input, name)),
      );
    }
  };
  const { convertLead, convertDocument } = service;
  return {
    ...service,
    create: (module, input, options) =>
      guarded([module], [input], () => service.create(module, input, options)),
    update: (module, id, input, options) =>
      guarded([module], [input], () => service.update(module, id, input, options)),
    massUpdate: (module, ids, input, options) =>
      guarded([module], [input], () => service.massUpdate(module, ids, input, options)),
    merge: (module, input, options) =>
      guarded([module], [input.values], () => service.merge(module, input, options)),
    ...(convertLead
      ? {
          convertLead: ((id, input, options) => {
            const targets = [input.account, input.contact, input.deal];
            return guarded(
              ["Accounts", "Contacts", "Deals"].filter((_, index) => targets[index]),
              targets.map(
                (target) => target && ("reuseId" in target ? target.update : target.create),
              ),
              () => convertLead(id, input, options),
            );
          }) satisfies typeof convertLead,
        }
      : {}),
    ...(convertDocument
      ? {
          convertDocument: ((source, id, target, options) =>
            guarded([target], [], () =>
              convertDocument(source, id, target, options),
            )) satisfies typeof convertDocument,
        }
      : {}),
  };
}

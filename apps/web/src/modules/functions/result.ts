import type { OrgContext } from "@crm/core";
import { isAppError, type ValidationError } from "@crm/core/errors";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";

export type Failure = {
  ok: false;
  /** Null: the screen has a sentence for it. */
  message: string | null;
  /** Codes of `functions.problem` by the place they are about. */
  fields: Record<string, string[]>;
};
export type Result<T> = { ok: true; value: T } | Failure;

/** Runs a server action; expected errors come back as data. */
export async function answered<T>(
  orgSlug: string,
  work: (ctx: OrgContext) => Promise<T>,
): Promise<Result<T>> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    return { ok: true, value: await work(ctx) };
  } catch (error) {
    if (!isAppError(error)) {
      console.error("A change of functions or schedules failed", error);
      return { ok: false, message: null, fields: {} };
    }
    const state = await actionErrorState(error);
    const { fieldErrors, messageKey } = error as ValidationError;
    return {
      ok: false,
      message: state.status === "error" ? state.message : null,
      // A sentence of its own says more than the code of its field.
      fields: messageKey === "checkFields" ? fieldErrors : {},
    };
  }
}

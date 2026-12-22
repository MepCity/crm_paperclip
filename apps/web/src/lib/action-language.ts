import { isAppError } from "@crm/core/errors";
import { requestLanguage } from "@/i18n/request";
import { type ActionState, toActionState } from "./action";
import { errorLocalizer } from "./api/error-language";

/** Server-action failure state with the message in the signed-in user's language. */
export async function actionErrorState(error: unknown): Promise<ActionState> {
  if (!isAppError(error)) return toActionState(error);
  return toActionState(error, errorLocalizer(await requestLanguage()));
}

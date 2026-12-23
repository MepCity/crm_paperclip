import { AppError, type ErrorCode, ValidationError } from "@crm/core/errors";
import type { KioskFailure, KioskRunView, KioskStart } from "@crm/core/kiosks";
import { errorLocalizer } from "@/lib/api/error-language";
import { errorLanguage } from "@/lib/api/server";

type Localizer = ReturnType<typeof errorLocalizer>;

/** A stored failure as a sentence in the reader's language. */
function worded(failure: KioskFailure, { message, fields, internal }: Localizer): KioskFailure {
  if (failure.code === "internal") return { code: failure.code, message: internal };
  const text = (key: string | undefined, english: string, values?: KioskFailure["values"]) =>
    key ? { key, text: english, ...(values ? { values } : {}) } : english;
  const { code, field } = failure;
  const sentence = message(
    new AppError(code as ErrorCode, text(failure.key, failure.message, failure.values)),
  );
  if (!field) return { code, message: sentence };
  const reasons = fields(
    new ValidationError({ field: [text(field.key, field.message, field.values)] }),
  );
  return {
    code,
    message: sentence,
    field: { ...field, message: reasons.field?.[0] ?? field.message },
  };
}

export function wordedRun(run: KioskRunView, localizer: Localizer): KioskRunView {
  return {
    ...run,
    failure: run.failure && worded(run.failure, localizer),
    log: run.log.map(({ failure, ...entry }) =>
      failure ? { ...entry, failure: worded(failure, localizer) } : entry,
    ),
  };
}

/** The run as its reader sees it. Every way that hands a run to a browser goes through here. */
export async function runFor(userId: string, run: KioskRunView): Promise<KioskRunView> {
  return wordedRun(run, errorLocalizer(await errorLanguage(userId)));
}

export const startFor = async (userId: string, start: KioskStart): Promise<KioskStart> =>
  "run" in start ? { run: await runFor(userId, start.run) } : start;

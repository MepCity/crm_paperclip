import type { FixtureModuleHooks } from "./hooks";

/** Notes how and when a person was taken out of the mailings, and forgets it with the mark. */
export const applyOptOutRules: NonNullable<FixtureModuleHooks["applyRules"]> = (
  fields,
  _input,
  previous,
  ctx,
  options,
) => {
  const out = fields.Email_Opt_Out === true;
  if (out === (previous?.Email_Opt_Out === true)) {
    if (out && options?.optOutMode) fields.Unsubscribed_Mode = options.optOutMode;
    return;
  }
  fields.Unsubscribed_Mode = out ? (options?.optOutMode ?? "Manual") : null;
  fields.Unsubscribed_Time = out ? (ctx.now?.() ?? new Date()).toISOString() : null;
};

import { errorText, isAppError } from "../errors";
import type { OrgContext } from "../tenancy/types";
import type { RecordData } from "./contract";

export const PROCESSING_STOPPED = errorText(
  "processingStopped",
  "This record is locked for processing under the compliance settings.",
);

/**
 * What another area forbids on every way a record is written or a message is sent, whoever asks
 * and through which service. The application installs it once per process.
 */
export interface RecordRestrictions {
  /** Refuses to change or delete one of these records. */
  assertEditable(ctx: OrgContext, input: { module: string; ids: readonly string[] }): Promise<void>;
  /** Asked before calls are written; what it returns refuses a call inside the write. */
  callGuard(
    ctx: OrgContext,
  ): Promise<
    ((written: { record: RecordData; previous: RecordData | undefined }) => void) | undefined
  >;
  /** Refuses a message; the addresses are given by the field of the message they are in. */
  assertMail(
    ctx: Pick<OrgContext, "orgId">,
    recipients: Readonly<Record<string, readonly string[]>>,
  ): Promise<void>;
}

const key = Symbol.for("mepcity.records.restrictions");
const runtime = globalThis as { [key]?: RecordRestrictions };

export function installRecordRestrictions(restrictions: RecordRestrictions | undefined): void {
  runtime[key] = restrictions;
}

/** Undefined in plain memory, where no settings exist. */
export const recordRestrictions = (): RecordRestrictions | undefined => runtime[key];

/** Refusal of a message to somebody who asked for no more mail (ADR 0051). */
export const MAIL_OPTED_OUT = "mailOptedOut";
const KEYS = new Set(["processingStopped", "callStopped", "mailStopped", MAIL_OPTED_OUT]);

/** Whether an error is a refusal of the restrictions; another try would end the same way. */
export const isRestricted = (error: unknown): boolean =>
  isAppError(error) && KEYS.has(error.messageKey ?? "");

/** Whether it was refused because the person unsubscribed, and not by the compliance settings. */
export const isOptedOut = (error: unknown): boolean =>
  isAppError(error) && error.messageKey === MAIL_OPTED_OUT;

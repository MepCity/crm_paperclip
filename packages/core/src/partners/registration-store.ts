import { sql } from "drizzle-orm";
import { rowsOf } from "../approvals/shared";
import type { Transaction } from "../tenancy/types";
import {
  DEFAULT_REGISTRATION_SETTINGS,
  type RegistrationSettings,
  registrationSettingsSchema,
} from "./registration-model";

/** How deal registrations are reviewed; the defaults until somebody saves the page. */
export async function registrationSettingsIn(
  tx: Transaction,
  orgId: string,
): Promise<RegistrationSettings> {
  const [row] = rowsOf(
    await tx.execute(
      sql`SELECT registration FROM partner_settings WHERE organization_id = ${orgId}`,
    ),
  );
  const parsed = registrationSettingsSchema.safeParse(row?.registration);
  return parsed.success ? parsed.data : DEFAULT_REGISTRATION_SETTINGS;
}

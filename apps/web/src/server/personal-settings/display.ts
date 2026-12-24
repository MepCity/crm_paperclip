import { getDb } from "@crm/core";
import { eq, schema, sql } from "@crm/db";
import { cache } from "react";
import { type DisplayPatch, type DisplaySettings, readDisplaySettings } from "@/lib/display/model";

/** Identity tables remain behind the existing authentication persistence boundary. */
export async function loadDisplaySettings(userId: string): Promise<DisplaySettings> {
  const [user] = await getDb()
    .select({ settings: schema.users.displaySettings })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  return readDisplaySettings(user?.settings);
}

/** Once per request; a page is shown in the standard look rather than not at all. */
export const pageDisplaySettings = cache(async (userId: string): Promise<DisplaySettings> => {
  try {
    return await loadDisplaySettings(userId);
  } catch {
    return readDisplaySettings(null);
  }
});

/** Writes only the settings of the change, so two tabs do not undo each other. */
export async function saveDisplaySettings(
  userId: string,
  patch: DisplayPatch,
): Promise<DisplaySettings> {
  const [user] = await getDb()
    .update(schema.users)
    .set({
      displaySettings: sql`jsonb_strip_nulls(${schema.users.displaySettings} || ${JSON.stringify(patch)}::jsonb)`,
    })
    .where(eq(schema.users.id, userId))
    .returning({ settings: schema.users.displaySettings });
  if (!user) throw new Error("UserNotFound");
  return readDisplaySettings(user.settings);
}

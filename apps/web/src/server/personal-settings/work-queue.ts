import { getDb } from "@crm/core";
import { eq, schema } from "@crm/db";

export async function hasSeenWorkQueueWelcome(userId: string): Promise<boolean> {
  const [user] = await getDb()
    .select({ at: schema.users.workQueueWelcomedAt })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  return Boolean(user?.at);
}

export async function markWorkQueueWelcomeSeen(userId: string) {
  await getDb()
    .update(schema.users)
    .set({ workQueueWelcomedAt: new Date() })
    .where(eq(schema.users.id, userId));
}

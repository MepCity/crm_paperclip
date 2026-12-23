"use server";

import { requireUser } from "@/lib/session";
import { markWorkQueueWelcomeSeen } from "@/server/personal-settings/work-queue";

/** Writes only the signed-in user's own row, so it takes no arguments. */
export async function dismissWorkQueueWelcome() {
  await markWorkQueueWelcomeSeen((await requireUser()).id);
}

"use server";

import { declareActionExempt } from "@/lib/access/action-guard";
import { requireUser } from "@/lib/session";
import { markWorkQueueWelcomeSeen } from "@/server/personal-settings/work-queue";

/** Writes only the signed-in user's own row, so it takes no arguments. */
export async function dismissWorkQueueWelcome() {
  declareActionExempt("memberOnly", "Writes only the signed-in user's own row.");
  await markWorkQueueWelcomeSeen((await requireUser()).id);
}

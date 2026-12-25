import type { TaskNoticeSubject } from "@crm/core/activity-automation";
import { translator } from "@/i18n/catalogs";

export const taskNoticeSubject: TaskNoticeSubject = (language, kind) =>
  translator(language)(kind === "assigned" ? "feeds.mailTaskAssigned" : "feeds.mailTaskReminder");

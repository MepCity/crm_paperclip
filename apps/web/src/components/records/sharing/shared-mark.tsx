"use client";

import type { RecordShare } from "@crm/core/records/record-shares";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";

/** People beside a record that is shared with some, a globe beside one that everybody sees. */
export function SharedMark({ type, className }: { type: RecordShare["type"]; className: string }) {
  const t = useUiTranslations();
  const Mark = type === "public" ? Icons.globe : Icons.users;
  return (
    <Mark
      role="img"
      aria-label={t(
        type === "public" ? "recordTools.sharing.markPublic" : "recordTools.sharing.markPrivate",
      )}
      className={className}
    />
  );
}

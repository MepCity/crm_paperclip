"use client";

import type { ModuleApiName, RecordData } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useModulePermission } from "@/lib/access";
import { useOptionalOrgSlug } from "@/lib/api/client/provider";
import { openActivityCreate } from "@/modules/activity-add-new";
import { ACTIVITY_PARENT_MODULES } from "./detail/record-call-context";

/**
 * The handset next to a phone number in lists and cards. Like the record page's Phone Call
 * control it opens the Log a Call form for that record, so the call can be recorded.
 * Records of other modules cannot be a call's party; there the control says it is unavailable.
 */
export function PhoneCallButton({
  module,
  record,
  orgSlug: givenOrgSlug,
  returnTo,
  className,
  variant = "icon",
  iconClassName = "size-3.5",
}: {
  module: ModuleApiName;
  record: Pick<RecordData, "id" | "fields">;
  /** The organisation; taken from the API provider when omitted. */
  orgSlug?: string;
  returnTo?: string;
  className?: string;
  variant?: "icon" | "ghost";
  iconClassName?: string;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const contextOrgSlug = useOptionalOrgSlug();
  const orgSlug = givenOrgSlug ?? contextOrgSlug;
  const mayLog = useModulePermission("Calls", "create");
  const canLog = orgSlug !== null && ACTIVITY_PARENT_MODULES.includes(module);
  if (canLog && !mayLog) return null;
  return (
    <Button
      variant={variant}
      size="compact"
      aria-label={t("recordUi.common.call")}
      laterModule={canLog ? undefined : "M5"}
      onPress={() => {
        if (!canLog || orgSlug === null) return;
        openActivityCreate(orgSlug, "Calls", module, record, (path) => router.push(path), returnTo);
      }}
      className={className}
    >
      <Icons.phone aria-hidden className={iconClassName} />
    </Button>
  );
}

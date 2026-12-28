"use client";

import type { ModuleApiName } from "@crm/core/records";
import { isMadeModule } from "@crm/core/records/made-modules";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useOrgSlug } from "@/lib/api/client/provider";
import { moduleSubmissionsPath } from "@/lib/crm-paths";
import { useSubmissions } from "./use-submissions";

/** Tells list users that submissions wait; nothing is drawn when none do. */
export function WaitingSubmissionsNotice({ module }: { module: ModuleApiName }) {
  const t = useUiTranslations();
  const orgSlug = useOrgSlug();
  const count = useSubmissions({ module, notice: isMadeModule(module) }).data?.total ?? 0;
  if (!count) return null;
  return (
    <p className="px-6 py-2 text-md">
      <Link href={moduleSubmissionsPath(orgSlug, module)} className="text-primary hover:underline">
        {t("modules.webforms.submissions.waitingCount", { count })}
      </Link>
    </p>
  );
}

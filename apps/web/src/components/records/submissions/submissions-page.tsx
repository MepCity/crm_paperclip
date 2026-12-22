"use client";

import type { ModuleApiName } from "@crm/core/records";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { SubmissionsPanel } from "./submissions-panel";

export function SubmissionsPage({
  module,
  pluralLabel,
  listHref,
}: {
  module: ModuleApiName;
  pluralLabel: string;
  listHref: string;
}) {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-auto bg-bg p-6 text-text">
      <div className="flex items-center gap-2">
        <Link href={listHref} aria-label={t("common.actions.back")}>
          <Icons.arrowLeft className="h-4 w-4" aria-hidden />
        </Link>
        <h1 className="text-xl font-bold text-text-strong">
          {t("modules.webforms.submissions.title", {
            module: adapter.getModulePlural(module, pluralLabel),
          })}
        </h1>
      </div>
      <div className="rounded-lg border border-border bg-surface p-5">
        <SubmissionsPanel module={module} />
      </div>
    </div>
  );
}

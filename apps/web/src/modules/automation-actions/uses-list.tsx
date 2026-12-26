"use client";

import type { ActionUse } from "@crm/core/automation/model";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";

const USE_PATH: Record<ActionUse["kind"], string> = {
  workflow: "workflow-rules",
  blueprint: "blueprint",
  connected: "connected-workflow",
  approval: "approval-processes",
};

export function UsesList({ orgSlug, uses }: { orgSlug: string; uses: readonly ActionUse[] }) {
  const t = useUiTranslations();
  if (!uses.length)
    return <span className="text-text-muted">{t("automation.library.unused")}</span>;
  return (
    <ul>
      {uses.map(({ kind, id, name }) => (
        <li key={`${kind}:${id}`}>
          <span className="text-text-muted">{t(`automation.library.use.${kind}`)}: </span>
          <Link
            className="text-primary-hover! underline"
            href={`/crm/${orgSlug}/settings/${USE_PATH[kind]}/${id}`}
          >
            {name}
          </Link>
        </li>
      ))}
    </ul>
  );
}

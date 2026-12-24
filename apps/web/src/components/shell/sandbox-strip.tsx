"use client";

import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";

export interface SandboxStripProps {
  name: string;
  /** Address of the production organization. */
  production: string;
  /** The sandbox whose change set the viewer may open in production. */
  changeSet: string | null;
}

/** Shown on every page of a sandbox (ADR 0043). Its ground is the same by day and night, and so is its ink. */
export function SandboxStrip({ name, production, changeSet }: SandboxStripProps) {
  const t = useUiTranslations();
  return (
    <section
      aria-label={t("dataAdmin.sandbox.stripLabel")}
      className="flex shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-accent-orange px-4 py-1.5 text-center text-sm font-semibold text-(--color-on-accent)"
    >
      <span>{t("dataAdmin.sandbox.strip", { name })}</span>
      {changeSet && (
        <Link
          href={`/crm/${production}/settings/sandbox/${changeSet}`}
          variant="body"
          className="text-(--color-on-accent)! underline"
        >
          {t("dataAdmin.sandbox.changeSet")}
        </Link>
      )}
      <Link
        href={`/crm/${production}`}
        variant="body"
        className="text-(--color-on-accent)! underline"
      >
        {t("dataAdmin.sandbox.leave")}
      </Link>
    </section>
  );
}

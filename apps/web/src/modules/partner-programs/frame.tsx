"use client";

import type { ReactNode } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { panelClass } from "@/modules/functions/shared";

export function ProgramsFrame({ children }: { children: ReactNode }) {
  const t = useUiTranslations();
  return (
    <section aria-label={t("partners.program.title")} className={panelClass}>
      <h2 className="text-xl font-semibold text-text">{t("partners.program.title")}</h2>
      {children}
    </section>
  );
}

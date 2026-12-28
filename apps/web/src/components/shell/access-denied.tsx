"use client";

import { useContext } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { PageTitle, PageTitleContext } from "./page-title";

/** The in-shell denied state (403) shown by module routes and settings pages without permission. */
export function AccessDenied() {
  const t = useUiTranslations();
  const inShell = useContext(PageTitleContext);
  const title = t("common.accessDeniedTitle");
  return (
    <div className="p-6" role="alert" data-testid="access-denied">
      {inShell && <PageTitle title={title} />}
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="mt-2 text-md text-text-muted">{t("common.accessDenied")}</p>
    </div>
  );
}

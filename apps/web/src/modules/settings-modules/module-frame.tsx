"use client";

import { isMadeModule } from "@crm/core/records/made-modules";
import { foldCase } from "@crm/core/text";
import { ArrowLeft, HelpCircle, Search } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { useSettingsLabel } from "@/i18n/settings-labels";
import { configuresModule, usePermissions } from "@/lib/access";
import { isShutModule } from "@/lib/access/module-allows";
import { useMadeModules } from "@/lib/made-modules-context";
import {
  hasModulePage,
  MODULE_TABS,
  type ModulePage,
  PREFERENCE_MODULES,
  SIDEBAR_MODULES,
  settingsModuleLabel,
  settingsModuleOf,
  TEAM_MODULE_TABS,
} from "./fields-model";

/** The module list and the tabs around every page that configures one module. */
export function ModuleFrame({
  orgSlug,
  module,
  page,
  help,
  children,
}: {
  orgSlug: string;
  module: string;
  page: ModulePage;
  /** Label of the help button, where the page has one. */
  help?: string;
  children: ReactNode;
}) {
  const copy = useSettingsLabel();
  const t = useUiTranslations();
  const [moduleQuery, setModuleQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const current = settingsModuleLabel(module);
  const permissions = usePermissions();
  const all = useMadeModules();
  const team = all.some((one) => one.team && one.apiName === module);
  const made = all.filter(({ apiName }) => configuresModule(permissions, apiName));
  const modules = [
    ...(permissions && !permissions.admin.moduleCustomization ? [] : SIDEBAR_MODULES).filter(
      (label) => !isShutModule(permissions, settingsModuleOf(label) ?? label),
    ),
    ...made.map(({ apiName }) => apiName),
  ].filter((m) => foldCase(copy(m)).includes(foldCase(moduleQuery.trim())));
  const teamPage = (TEAM_MODULE_TABS as readonly string[]).includes(page);
  const tabs = PREFERENCE_MODULES.includes(module)
    ? MODULE_TABS.flatMap((tab) =>
        tab.name === "Summary" ? [{ name: "Preferences", page: "preferences" as const }, tab] : tab,
      )
    : MODULE_TABS;
  const href = (name: string, target: ModulePage) => {
    const has =
      teamPage && target === page ? all.some((one) => one.team && one.apiName === name) : true;
    return `/crm/${orgSlug}/settings/modules/${encodeURIComponent(name)}/${has && hasModulePage(name, target) ? target : "layouts"}`;
  };

  return (
    <div
      className="settings-module-frame flex rounded-lg border border-border bg-surface shadow-xs"
      {...{ [`data-settings-${page}`]: true }}
    >
      <aside className="w-56 shrink-0 border-r border-border p-3">
        <div className="mb-3 flex items-center justify-between">
          <Link
            href={`/crm/${orgSlug}/settings/modules`}
            className="flex items-center gap-1 text-sm font-semibold text-text"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            {copy("Back to Modules")}
          </Link>
          <button
            type="button"
            aria-label={copy("Search modules")}
            onClick={() => setSearching((s) => !s)}
            className="text-text-muted"
          >
            <Search className="size-4" aria-hidden="true" />
          </button>
        </div>
        {searching ? (
          <input
            type="search"
            aria-label={copy("Filter modules")}
            value={moduleQuery}
            onChange={(e) => setModuleQuery(e.target.value)}
            className="mb-2 w-full rounded-md border border-border px-2 py-1 text-sm"
          />
        ) : null}
        <nav aria-label={copy("Modules")}>
          <ul>
            {modules.map((m) => (
              <li key={m}>
                {m === current ? (
                  <span
                    aria-current="page"
                    className="block rounded-md bg-surface-muted px-2 py-2 text-sm font-semibold text-text"
                  >
                    {copy(m)}
                  </span>
                ) : settingsModuleOf(m) || isMadeModule(m) ? (
                  <Link
                    href={href(
                      settingsModuleOf(m) ?? m,
                      // Most modules have no preferences: their first page opens instead.
                      page === "preferences" &&
                        !PREFERENCE_MODULES.includes(settingsModuleOf(m) ?? m)
                        ? "layouts"
                        : page,
                    )}
                    className="block px-2 py-2 text-sm text-text-muted hover:text-text"
                  >
                    {copy(m)}
                  </Link>
                ) : (
                  <span
                    aria-disabled="true"
                    title={t("settings.notAvailable")}
                    className="block px-2 py-2 text-sm text-text-muted/60"
                  >
                    {copy(m)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </nav>
      </aside>
      <div className="min-w-0 flex-1">
        <div className="border-b border-border px-6 pt-5 pb-3">
          <h1 className="text-xl font-semibold text-text">{copy(current)}</h1>
        </div>
        <div className="flex items-center gap-6 border-b border-border px-6">
          <div
            role="tablist"
            aria-label={copy("Module configuration")}
            className="flex items-center gap-6"
          >
            {team &&
              TEAM_MODULE_TABS.map((target) =>
                target === page ? (
                  <button
                    key={target}
                    type="button"
                    role="tab"
                    aria-selected="true"
                    className="border-b-2 border-primary py-3 text-sm font-semibold text-text"
                  >
                    {t(`teamModules.${target}.title`)}
                  </button>
                ) : (
                  <Link
                    key={target}
                    role="tab"
                    aria-selected="false"
                    href={href(module, target)}
                    className="py-3 text-sm text-text-muted hover:text-text"
                  >
                    {t(`teamModules.${target}.title`)}
                  </Link>
                ),
              )}
            {tabs.map(({ name: label, page: target }) => {
              if (target === page) {
                return (
                  <button
                    key={label}
                    type="button"
                    role="tab"
                    aria-selected="true"
                    className="border-b-2 border-primary py-4 text-sm font-semibold text-text"
                  >
                    {copy(label)}
                  </button>
                );
              }
              if (target && hasModulePage(module, target)) {
                return (
                  <Link
                    key={label}
                    href={href(module, target)}
                    role="tab"
                    aria-selected="false"
                    className="py-4 text-sm text-text-muted hover:text-text"
                  >
                    {copy(label)}
                  </Link>
                );
              }
              return (
                <button
                  key={label}
                  type="button"
                  role="tab"
                  aria-selected="false"
                  disabled
                  title={t("settings.notAvailable")}
                  className="py-4 text-sm text-text-muted opacity-60 cursor-not-allowed"
                >
                  {copy(label)}
                </button>
              );
            })}
          </div>
          {module === "Products" ? (
            <Link
              href={`/crm/${orgSlug}/settings/taxes`}
              className="ml-auto py-4 text-sm text-primary hover:underline"
            >
              {t("settings.modulePages.taxes")}
            </Link>
          ) : null}
          {help ? (
            <button
              type="button"
              aria-label={copy(help)}
              disabled
              title={t("settings.notAvailable")}
              className="ml-auto text-text-muted"
            >
              <HelpCircle className="size-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
}

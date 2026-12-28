"use client";

import { formatDate } from "@crm/core/format";
import { foldCase } from "@crm/core/text";
import {
  BarChart3,
  Briefcase,
  Building2,
  Calendar,
  CheckSquare,
  Home,
  Info,
  LayoutGrid,
  type LucideIcon,
  Network,
  Phone,
  Settings,
  User,
  UserPlus,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { SettingsListSearch } from "@/components/settings/list-search";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { StatusSwitch } from "@/components/ui/switch";
import { accessName } from "@/i18n/access-names";
import { english, type MessageKey, translator } from "@/i18n/catalogs";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useSettingsLabel } from "@/i18n/settings-labels";
import { useAdminPermission } from "@/lib/access";
import { useFormat } from "@/lib/format-context";
import { moduleEntry } from "@/modules/directory";
import { CreateModuleDialog } from "./create-module-dialog";
import { TEAM_MODULE_TABS } from "./fields-model";
import { MadeModuleActions, MadeModuleStatus } from "./made-module-actions";
import { ModuleSubtabIntro } from "./module-subtab-intro";
import { ModuleTabs } from "./module-tabs";
import type { ModuleSummary } from "./port";
import { RenameModuleDialog } from "./rename-module-dialog";

const heads = [
  "Displayed In Tabs As",
  "Module Name",
  "Teamspace",
  "Shared To",
  "Last Modified",
  "Status",
];

const KINDS = ["all", "organization", "team"] as const;

const MODULE_ICONS: Record<string, LucideIcon> = {
  Home,
  Workqueue: CheckSquare,
  Leads: UserPlus,
  Contacts: Users,
  Accounts: Building2,
  Deals: Briefcase,
  Tasks: CheckSquare,
  Meetings: Calendar,
  Calls: Phone,
  Reports: BarChart3,
};

export function SettingsModulesScreen({
  modules,
  orgSlug,
}: {
  modules: readonly ModuleSummary[];
  orgSlug: string;
}) {
  const copy = useSettingsLabel();
  const t = useUiTranslations();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<(typeof KINDS)[number]>("all");
  const canCreate = useAdminPermission("moduleCustomization");
  const canCreateTeam = useAdminPermission("createTeamModule");
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);

  const builtIn = translator(useUiLanguage());
  const listed = (label: string) => display.getNamedLabel(copy(label));
  const rows = modules.map((row) => ({
    ...row,
    // The module keeps its built-in name beside the one the organization gave it.
    original: Object.hasOwn(english.metadata.modules, row.apiName)
      ? builtIn(`metadata.modules.${row.apiName}.plural` as MessageKey)
      : row.made
        ? row.label
        : listed(row.label),
    name: row.editor ? display.getModulePlural(row.editor.module, row.label) : listed(row.label),
  }));
  const q = foldCase(query.trim());
  const shown = rows.filter(
    (r) =>
      (kind === "all" || (kind === "team") === Boolean(r.made?.team)) &&
      (!q || foldCase(r.name).includes(q) || foldCase(r.original).includes(q)),
  );
  const madeOrder = rows.filter((row) => row.made).map((row) => row.apiName);
  const renamed = rows.find((row) => row.apiName === renaming);

  return (
    <div className="rounded-lg border border-border bg-surface shadow-xs" data-settings-modules>
      <div className="px-6">
        <ModuleTabs orgSlug={orgSlug} current="modules" />
      </div>
      <ModuleSubtabIntro
        title={t("setup.pages.modules")}
        description={t("teamModules.list.intro")}
      />
      <div className="p-6 pt-0">
        <div className="mb-4 flex flex-wrap items-center gap-4">
          <SettingsListSearch
            label={copy("Search modules")}
            placeholder={copy("Search")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <select
            aria-label={t("teamModules.list.filter")}
            value={kind}
            onChange={(event) => setKind(event.target.value as typeof kind)}
            className="rounded-md border border-border bg-surface px-2 py-2 text-sm"
          >
            {KINDS.map((one) => (
              <option key={one} value={one}>
                {t(`teamModules.list.${one}`)}
              </option>
            ))}
          </select>
          <span className="flex items-center gap-1.5 text-sm text-text-muted">
            <span aria-hidden="true" data-testid="legend-custom" className="relative size-4">
              <LayoutGrid className="size-4 text-text-muted" />
              <Settings className="absolute -bottom-1 -right-1 size-2 text-text-muted" />
            </span>
            {copy("Custom Module")}
          </span>
          <span className="flex items-center gap-1.5 text-sm text-text-muted">
            <Network aria-hidden="true" data-testid="legend-team" className="size-4 text-success" />
            {copy("Team Module")}
          </span>
          <div className="ml-auto flex items-center gap-4">
            {(canCreate || canCreateTeam) && (
              <Button size="settings" onPress={() => setCreating(true)}>
                {copy("Create New Module")}
              </Button>
            )}
          </div>
        </div>
        <div className="max-h-[640px] overflow-auto rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 border-b border-border bg-surface">
              <tr>
                {heads.map((h) => (
                  <th key={h} scope="col" className="px-4 py-3 font-semibold text-text">
                    {copy(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 ? (
                <tr>
                  <td colSpan={heads.length} className="px-4 py-8 text-center text-text-muted">
                    {copy("No modules found")}
                  </td>
                </tr>
              ) : (
                shown.map((r) => (
                  <tr key={r.apiName} className="border-b border-border last:border-0">
                    <td className="px-4 py-4">
                      <span className="flex items-center gap-2">
                        <ModuleIcon
                          apiName={r.apiName}
                          made={Boolean(r.made)}
                          team={Boolean(r.made?.team)}
                        />
                        {r.editor ? (
                          <>
                            <Link
                              href={`/crm/${orgSlug}/settings/modules/${r.editor.module}/fields`}
                              className="font-semibold text-[length:var(--text-settings-module-name)] text-primary"
                            >
                              {r.name}
                            </Link>
                            <MenuTrigger>
                              <Button
                                variant="icon"
                                aria-label={t("settings.moduleNames.actions", { module: r.name })}
                              >
                                <Icons.ellipsis aria-hidden className="size-4" />
                              </Button>
                              <Menu
                                aria-label={t("settings.moduleNames.actions", { module: r.name })}
                                onAction={() => setRenaming(r.apiName)}
                              >
                                <MenuItem id="rename">{t("settings.moduleNames.rename")}</MenuItem>
                              </Menu>
                            </MenuTrigger>
                            {r.made ? (
                              <MadeModuleActions
                                orgSlug={orgSlug}
                                module={r.apiName}
                                name={r.name}
                                order={madeOrder}
                              />
                            ) : null}
                          </>
                        ) : (
                          <span className="font-semibold text-[length:var(--text-settings-module-name)] text-primary">
                            {r.name}
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="px-4 py-4">{r.original}</td>
                    <td className="px-4 py-4 text-primary">
                      {r.made?.team
                        ? r.made.team.teamspace || t("teamspaces.defaultName")
                        : `1 ${copy("Teamspace")}`}
                    </td>
                    <td className="px-4 py-4">
                      {r.made?.team ? (
                        <span className="flex flex-col">
                          {TEAM_MODULE_TABS.map((page) => (
                            <Link
                              key={page}
                              href={`/crm/${orgSlug}/settings/modules/${r.apiName}/${page}`}
                              className="text-primary"
                            >
                              {t(`teamModules.${page}.title`)}
                            </Link>
                          ))}
                        </span>
                      ) : r.made ? (
                        r.made.profiles.map((name) => accessName(name, t)).join(", ")
                      ) : (
                        copy("All Profiles")
                      )}
                    </td>
                    <td className="px-4 py-4">
                      {r.lastModifiedAt ? (
                        <span className="flex items-center gap-2">
                          <span
                            aria-hidden="true"
                            data-testid="modifier-avatar"
                            className="flex size-6 items-center justify-center rounded-full bg-border text-text-muted"
                          >
                            <User className="size-3.5" />
                          </span>
                          {formatDate(r.lastModifiedAt, {
                            ...format,
                            locale: format.language === "tr" ? "tr-TR" : "en-US",
                          })}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-4">
                      <div className="flex items-center gap-2">
                        {r.made ? (
                          <MadeModuleStatus
                            orgSlug={orgSlug}
                            module={r.apiName}
                            name={r.name}
                            hidden={r.made.hidden}
                          />
                        ) : (
                          <span title={t("settings.moduleNames.fixed")}>
                            <StatusSwitch
                              aria-label={t("settings.moduleStatus", { name: r.name })}
                              isSelected
                              disabled
                            />
                          </span>
                        )}
                        {(r.apiName === "Leads" || r.apiName === "Contacts") && (
                          <Info
                            data-testid="status-info-icon"
                            className="size-3.5 text-text-muted"
                            aria-label={t("settings.layoutEditor.systemModule", {
                              module: r.name,
                            })}
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      {creating ? (
        <CreateModuleDialog orgSlug={orgSlug} onClose={() => setCreating(false)} />
      ) : null}
      {renamed?.editor ? (
        <RenameModuleDialog
          orgSlug={orgSlug}
          row={{ ...renamed, editor: renamed.editor }}
          others={rows.filter((row) => row !== renamed).map((row) => row.name)}
          onClose={() => setRenaming(null)}
        />
      ) : null}
    </div>
  );
}

function ModuleIcon({ apiName, made, team }: { apiName: string; made: boolean; team: boolean }) {
  const Icon = team
    ? Network
    : (MODULE_ICONS[apiName] ?? moduleEntry(apiName)?.navigation.icon ?? LayoutGrid);
  return (
    <span
      data-testid="module-icon"
      aria-hidden="true"
      className="flex size-(--size-settings-module-icon) shrink-0 items-center justify-center rounded-md bg-primary-subtle text-text-muted"
    >
      <Icon className="size-4" />
      {made && !team ? <Settings className="-ml-1.5 size-2 self-end" /> : null}
    </span>
  );
}

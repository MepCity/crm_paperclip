"use client";

import { foldCase } from "@crm/core/text";
import { ArrowLeft, HelpCircle, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { english, type MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useSettingsLabel } from "@/i18n/settings-labels";
import { type FieldEditorData, useFieldEditor } from "./fields-editor";
import {
  type FieldRow,
  filterFieldRows,
  groupAddressRows,
  LEAD_FIELD_LIST_ORDER,
  MODULE_TABS,
  SIDEBAR_MODULES,
  settingsModuleLabel,
  settingsModuleOf,
} from "./fields-model";

const SUBTABS = ["Field Listing", "Field Permissions", "AI Governance"];

export function FieldsScreen({
  orgSlug,
  module,
  rows,
  editor,
}: {
  orgSlug: string;
  module: string;
  rows: FieldRow[];
  /** Present only for an admin on an editing-enabled deployment. */
  editor?: FieldEditorData;
}) {
  return <FieldsScreenBody orgSlug={orgSlug} module={module} rows={rows} editor={editor} />;
}

const NO_EDITOR: FieldEditorData = {
  revision: "",
  layout: { id: "", label: "", isDefault: true, sections: [] },
  fields: [],
  retired: [],
};

function FieldsScreenBody({
  orgSlug,
  module,
  rows,
  editor,
}: {
  orgSlug: string;
  module: string;
  rows: FieldRow[];
  editor?: FieldEditorData;
}) {
  const copy = useSettingsLabel();
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const edit = useFieldEditor(orgSlug, module, editor ?? NO_EDITOR);
  const [query, setQuery] = useState("");
  const current = settingsModuleLabel(module);
  const [moduleQuery, setModuleQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const sortedRows = useMemo(
    () =>
      groupAddressRows(rows, module)
        .map((row) => {
          const isSystemLead = module === "Leads" && !row.custom && display.language === "tr";
          const labelKey = row.apiName as keyof typeof english.settings.leadFieldLabels;
          const typeKey = row.apiName as keyof typeof english.settings.leadFieldTypes;
          return {
            ...row,
            label:
              isSystemLead && english.settings.leadFieldLabels[labelKey] === row.label
                ? t(`settings.leadFieldLabels.${labelKey}` as MessageKey)
                : row.custom
                  ? row.label
                  : copy(display.getFieldLabel(module, row)),
            dataType:
              isSystemLead && english.settings.leadFieldTypes[typeKey]
                ? t(`settings.leadFieldTypes.${typeKey}` as MessageKey)
                : copy(row.dataType),
          };
        })
        .sort((a, b) => {
          if (module === "Leads" && display.language === "tr") {
            const rank = (row: FieldRow) =>
              row.custom ? 999 : LEAD_FIELD_LIST_ORDER.indexOf(row.apiName);
            const difference = (rank(a) < 0 ? 999 : rank(a)) - (rank(b) < 0 ? 999 : rank(b));
            if (difference) return difference;
          }
          return a.label.localeCompare(b.label, display.language, { sensitivity: "base" });
        }),
    [rows, module, display, copy, t],
  );
  const shown = useMemo(() => filterFieldRows(sortedRows, query), [sortedRows, query]);
  const modules = SIDEBAR_MODULES.filter((m) =>
    foldCase(copy(m)).includes(foldCase(moduleQuery.trim())),
  );

  return (
    <div className="flex rounded-lg border border-border bg-surface shadow-xs" data-settings-fields>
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
                ) : settingsModuleOf(m) ? (
                  <Link
                    href={`/crm/${orgSlug}/settings/modules/${settingsModuleOf(m)}/fields`}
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
        <div
          role="tablist"
          aria-label={copy("Module configuration")}
          className="flex items-center gap-6 border-b border-border px-6"
        >
          {MODULE_TABS.map((tab) => {
            if (tab === "Fields") {
              return (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected="true"
                  className="border-b-2 border-primary py-4 text-sm font-semibold text-text"
                >
                  {copy(tab)}
                </button>
              );
            }
            if (tab === "Layouts") {
              return (
                <Link
                  key={tab}
                  href={`/crm/${orgSlug}/settings/modules/${encodeURIComponent(module)}/layouts`}
                  role="tab"
                  aria-selected="false"
                  className="py-4 text-sm text-text-muted hover:text-text"
                >
                  {copy(tab)}
                </Link>
              );
            }
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected="false"
                disabled
                title={t("settings.notAvailable")}
                className="py-4 text-sm text-text-muted opacity-60 cursor-not-allowed"
              >
                {copy(tab)}
              </button>
            );
          })}
          <button
            type="button"
            aria-label={copy("Fields help")}
            disabled
            title={t("settings.notAvailable")}
            className="ml-auto text-text-muted"
          >
            <HelpCircle className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="p-6">
          <div
            role="tablist"
            aria-label={copy("Field views")}
            className="mb-4 inline-flex rounded-full border border-border bg-surface-muted p-1"
          >
            {SUBTABS.map((tab, i) =>
              editor && tab === "Field Permissions" ? (
                <Link
                  key={tab}
                  href={`/crm/${orgSlug}/settings/field-permissions?module=${current}`}
                  role="tab"
                  aria-selected="false"
                  className="rounded-full px-4 py-1 text-sm text-text-muted hover:text-text"
                >
                  {copy(tab)}
                </Link>
              ) : (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={i === 0}
                  disabled={i !== 0}
                  title={i === 0 ? undefined : t("settings.notAvailable")}
                  className={`rounded-full px-4 py-1 text-sm transition-colors ${
                    i === 0
                      ? "bg-surface font-semibold text-text shadow-xs"
                      : "text-text-muted opacity-60 cursor-not-allowed"
                  }`}
                >
                  {copy(tab)}
                </button>
              ),
            )}
          </div>
          <div className="mb-4 flex items-center justify-between gap-3">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-text-muted"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label={copy("Search Fields or Data Types")}
                placeholder={copy("Search Fields or Data Types")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="w-72 rounded-md border border-border bg-surface py-2 pl-8 pr-3 text-sm focus:border-primary focus:outline-hidden"
              />
            </div>
            {editor && module === "Leads" ? (
              <Link
                href={`/crm/${orgSlug}/settings/modules/Leads/conversion-mapping`}
                className="ml-auto text-sm font-semibold text-accent-blue"
              >
                {t("settings.fieldEditor.conversionMapping")}
              </Link>
            ) : null}
            {editor ? (
              edit.toolbar
            ) : (
              <button
                type="button"
                disabled
                title={t("settings.notAvailable")}
                className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-text opacity-60 cursor-not-allowed"
              >
                {copy("Create and Edit Fields")}
              </button>
            )}
          </div>
          {editor ? edit.banner : null}
          <div className="max-h-[640px] overflow-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 border-b border-border bg-surface">
                <tr>
                  {(editor
                    ? ["Fields", "Data Type", "Custom Field", "Actions"]
                    : ["Fields", "Data Type", "Custom Field"]
                  ).map((h) => (
                    <th key={h} scope="col" className="px-4 py-3 font-semibold text-text">
                      {copy(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 ? (
                  <tr>
                    <td colSpan={editor ? 4 : 3} className="px-4 py-8 text-center text-text-muted">
                      {copy("No fields found")}
                    </td>
                  </tr>
                ) : (
                  shown.map((r) => (
                    <tr key={r.apiName} className="border-b border-border last:border-0">
                      <td className="px-4 py-3">
                        {r.label}
                        {r.placed === false ? (
                          <span className="ml-2 rounded bg-surface-muted px-1.5 py-0.5 text-xs text-text-muted">
                            {t("settings.fieldEditor.unused")}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">{copy(r.dataType)}</td>
                      <td className="px-4 py-3">{r.custom ? copy("Custom") : ""}</td>
                      {editor ? (
                        <td className="px-4 py-3">
                          {r.apiName === "Address" ? null : edit.actions(r)}
                        </td>
                      ) : null}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {editor ? edit.retired : null}
        </div>
      </div>
      {editor ? edit.dialog : null}
    </div>
  );
}

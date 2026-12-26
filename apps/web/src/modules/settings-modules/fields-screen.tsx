"use client";
import { Search } from "lucide-react";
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
  settingsModuleLabel,
} from "./fields-model";
import { ModuleFrame } from "./module-frame";

const SUBTABS = ["Field Listing", "Field Permissions", "AI Governance"];

export function FieldsScreen({
  orgSlug,
  module,
  rows,
  editor,
  field,
}: {
  orgSlug: string;
  module: string;
  rows: FieldRow[];
  /** Present only for an admin on an editing-enabled deployment. */
  editor?: FieldEditorData;
  /** API name of the field a link leads to; the list starts with that one. */
  field?: string;
}) {
  return (
    <FieldsScreenBody
      key={field}
      orgSlug={orgSlug}
      module={module}
      rows={rows}
      editor={editor}
      field={field}
    />
  );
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
  field,
}: {
  orgSlug: string;
  module: string;
  rows: FieldRow[];
  editor?: FieldEditorData;
  field?: string;
}) {
  const copy = useSettingsLabel();
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const edit = useFieldEditor(orgSlug, module, editor ?? NO_EDITOR);
  const [typed, setQuery] = useState<string | null>(null);
  const current = settingsModuleLabel(module);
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
  const query = typed ?? sortedRows.find(({ apiName }) => apiName === field)?.label ?? "";
  const shown = useMemo(() => filterFieldRows(sortedRows, query), [sortedRows, query]);

  return (
    <ModuleFrame orgSlug={orgSlug} module={module} page="fields" help="Fields help">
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
            className="ml-auto text-sm font-semibold text-primary"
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
                      {r.apiName === "Address" && !r.custom ? null : edit.actions(r)}
                    </td>
                  ) : null}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {editor ? edit.retired : null}
      {editor ? edit.dialog : null}
    </ModuleFrame>
  );
}

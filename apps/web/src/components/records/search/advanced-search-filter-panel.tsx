"use client";

import type { Criteria, ModuleApiName } from "@crm/core/records";
import { foldCase } from "@crm/core/text";
import { useMemo, useState } from "react";
import {
  type FilterDraft,
  FilterEditor,
  type FilterEditorDefinition,
  initialFilterDraft,
} from "@/components/records/list/filter-editor";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { MultiSelectOption } from "@/components/ui/multi-select";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { usePermissions } from "@/lib/access";
import { moduleAllows } from "@/lib/access/module-allows";
import type { OrgMember } from "@/lib/api/client/http-record-service";
import { type PanelFilterInput, panelFiltersToCriteria } from "@/lib/records/filter-criteria";
import type { ModuleEntry } from "@/modules/directory";
import { getDocumentedModuleFilterItems, SYSTEM_FILTER_FIELDS } from "./constants";

export interface AdvancedSearchFilterPanelProps {
  appliedModules: readonly ModuleApiName[];
  appliedSelectedFields?: readonly string[];
  appliedDrafts?: Readonly<Record<string, FilterDraft>>;
  onApply: (params: {
    modules: ModuleApiName[];
    criteria?: Criteria;
    selectedFields: string[];
    drafts: Record<string, FilterDraft>;
  }) => void;
  onClear: () => void;
  users: readonly OrgMember[];
  moduleDefinitions?: readonly ModuleEntry[];
}

export function AdvancedSearchFilterPanel({
  appliedModules,
  appliedSelectedFields,
  appliedDrafts,
  onApply,
  onClear,
  users,
  moduleDefinitions,
}: AdvancedSearchFilterPanelProps) {
  const [draftModules, setDraftModules] = useState<ModuleApiName[]>(() => [...appliedModules]);
  const [prevApplied, setPrevApplied] = useState(appliedModules);
  if (appliedModules !== prevApplied) {
    setPrevApplied(appliedModules);
    setDraftModules([...appliedModules]);
  }

  const [moduleSearch, setModuleSearch] = useState("");
  const [selectedFieldApiNames, setSelectedFieldApiNames] = useState<string[]>(() => [
    ...(appliedSelectedFields ?? []),
  ]);
  const [prevAppliedFields, setPrevAppliedFields] = useState(appliedSelectedFields);
  if (appliedSelectedFields !== prevAppliedFields) {
    setPrevAppliedFields(appliedSelectedFields);
    setSelectedFieldApiNames([...(appliedSelectedFields ?? [])]);
  }

  const [drafts, setDrafts] = useState<Record<string, FilterDraft>>(() => ({
    ...(appliedDrafts ?? {}),
  }));
  const [prevAppliedDrafts, setPrevAppliedDrafts] = useState(appliedDrafts);
  if (appliedDrafts !== prevAppliedDrafts) {
    setPrevAppliedDrafts(appliedDrafts);
    setDrafts({ ...(appliedDrafts ?? {}) });
  }

  const userOptions: MultiSelectOption[] = useMemo(
    () => users.map((u) => ({ id: u.userId, label: u.name })),
    [users],
  );

  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const permissions = usePermissions();
  const baseItems = useMemo(
    // A module that is closed to the person is not a later one: they do not hear of it.
    () =>
      getDocumentedModuleFilterItems(moduleDefinitions).filter(({ moduleApiName }) =>
        moduleAllows(permissions, moduleApiName, "view"),
      ),
    [moduleDefinitions, permissions],
  );
  const documentedItems = baseItems.map((item) => ({
    ...item,
    label: adapter.getModulePlural(item.moduleApiName, item.label),
  }));

  const moduleQuery = foldCase(moduleSearch.trim());
  const filteredModules = moduleQuery
    ? documentedItems.filter((item) => foldCase(item.label).includes(moduleQuery))
    : documentedItems;

  const fieldDefinitions = useMemo<Record<string, FilterEditorDefinition>>(() => {
    const res: Record<string, FilterEditorDefinition> = {};
    for (const field of SYSTEM_FILTER_FIELDS) {
      if (field.dataType === "ownerlookup") {
        res[field.apiName] = {
          fieldType: "ownerlookup",
          options: userOptions,
        };
      } else {
        res[field.apiName] = {
          fieldType: "datetime",
        };
      }
    }
    return res;
  }, [userOptions]);

  function handleToggleModule(moduleName: ModuleApiName, checked: boolean) {
    if (checked) {
      setDraftModules((prev) => [...prev, moduleName]);
    } else {
      setDraftModules((prev) => prev.filter((m) => m !== moduleName));
    }
  }

  function handleToggleField(apiName: string, checked: boolean) {
    if (checked) {
      const editor = fieldDefinitions[apiName];
      if (editor) {
        setDrafts((prev) => ({
          ...prev,
          [apiName]: prev[apiName] ?? initialFilterDraft(editor),
        }));
      }
      setSelectedFieldApiNames((prev) => [...prev, apiName]);
    } else {
      setSelectedFieldApiNames((prev) => prev.filter((name) => name !== apiName));
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[apiName];
        return next;
      });
    }
  }

  function handleApply() {
    const inputs: PanelFilterInput[] = [];
    for (const apiName of selectedFieldApiNames) {
      const draft = drafts[apiName];
      if (!draft) continue;
      inputs.push({
        field: apiName,
        operatorId: draft.operatorId,
        value: draft.value,
        daysUnit: draft.daysUnit,
      });
    }

    const criteria = panelFiltersToCriteria(inputs);
    onApply({
      modules: [...draftModules],
      criteria,
      selectedFields: [...selectedFieldApiNames],
      drafts: { ...drafts },
    });
  }

  function handleClear() {
    setSelectedFieldApiNames([]);
    setDrafts({});
    setDraftModules([]);
    onClear();
  }

  return (
    <aside
      aria-label={t("recordUi.search.filterPanel")}
      className="w-72 shrink-0 max-md:w-full rounded-md border border-panel-border bg-surface p-4 flex flex-col gap-4 text-text"
    >
      {/* Modules Section */}
      <div>
        <h3 className="mb-2 text-sm font-bold text-text">{t("recordUi.search.modules")}</h3>
        <TextField
          label={t("recordUi.search.searchModules")}
          hideLabel
          placeholder={t("records.chrome.search")}
          value={moduleSearch}
          onChange={setModuleSearch}
          className="mb-3 w-full"
        />

        <div className="mt-3 flex max-h-56 flex-col gap-2 overflow-y-auto py-0.5 pr-1">
          {filteredModules.map((item) => {
            if (item.isRegistered) {
              const isChecked = draftModules.includes(item.moduleApiName);
              return (
                <Checkbox
                  key={item.id}
                  label={item.label}
                  isSelected={isChecked}
                  onChange={(checked) => handleToggleModule(item.moduleApiName, checked)}
                />
              );
            }
            return <Checkbox key={item.id} label={item.label} laterModule={item.laterModule} />;
          })}
        </div>
      </div>

      {/* Filter By Fields Section */}
      <div className="border-t border-border pt-3">
        <h3 className="mb-2 text-sm font-bold text-text">{t("records.filter.byFields")}</h3>
        <div className="flex flex-col gap-3">
          {SYSTEM_FILTER_FIELDS.map((field) => {
            const isChecked = selectedFieldApiNames.includes(field.apiName);
            const editor = fieldDefinitions[field.apiName];
            const draft = drafts[field.apiName];

            return (
              <div key={field.id} className="flex flex-col gap-1.5">
                <Checkbox
                  label={t(field.labelKey)}
                  isSelected={isChecked}
                  onChange={(checked) => handleToggleField(field.apiName, checked)}
                />

                {isChecked && editor && draft && (
                  <div className="pl-6 pt-1">
                    <FilterEditor
                      label={t(field.labelKey)}
                      editor={editor}
                      draft={draft}
                      onChange={(nextDraft) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [field.apiName]: nextDraft,
                        }))
                      }
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Something ticked now, or ticked before and still in effect */}
      {draftModules.length +
        selectedFieldApiNames.length +
        appliedModules.length +
        (appliedSelectedFields?.length ?? 0) >
      0 ? (
        <div className="flex items-center gap-2 pt-3 border-t border-border mt-auto">
          <Button variant="primary" size="sm" onPress={handleApply}>
            {t("records.filter.apply")}
          </Button>
          <Button variant="secondary" size="sm" onPress={handleClear}>
            {t("records.filter.clear")}
          </Button>
        </div>
      ) : null}
    </aside>
  );
}

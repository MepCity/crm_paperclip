"use client";

import { formatDate } from "@crm/core/format";
import { foldCase } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog as AriaDialog, Heading, Modal } from "react-aria-components";
import { SettingsStartFeatures } from "@/components/settings/start-features";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogOverlay } from "@/components/ui/dialog-overlay";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { SelectItem } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { messageOr } from "@/lib/api/client/message-or";
import { useFormat } from "@/lib/format-context";
import { AbTestsPanel } from "./ab-tests-panel";
import {
  activateWebform,
  createAutoResponseRule,
  createWebform,
  deactivateWebform,
  deleteAutoResponseRule,
  deleteWebform,
  fetchAutoResponseRules,
  fetchWebforms,
  reorderAutoResponseRules,
  updateAutoResponseRule,
} from "./api";
import type { Webform, WebformAutoResponseRule, WebformModule, WebformModuleOption } from "./types";
import {
  AbTestingIllustration,
  FormAnalyticsIllustration,
  FormCreationIllustration,
} from "./webforms-illustrations";

type Tab = "webforms" | "ab-tests" | "auto-response-rules";

interface WebformsListScreenProps {
  orgSlug: string;
  initialTab?: Tab;
}

function focusField(field: HTMLInputElement | null) {
  field?.focus();
}

export function WebformsListScreen({ orgSlug, initialTab = "webforms" }: WebformsListScreenProps) {
  const t = useUiTranslations();
  const orgFormat = useFormat();
  const display = useMetadataDisplayAdapter();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<Tab>(initialTab);
  const [testedForm, setTestedForm] = useState<string>();

  // Webforms state
  const [forms, setForms] = useState<Webform[]>([]);
  const [modules, setModules] = useState<WebformModuleOption[]>([]);
  const [formModuleFilter, setFormModuleFilter] = useState("All");
  const visibleForms = forms.filter(
    ({ module }) => formModuleFilter === "All" || formModuleFilter === module,
  );
  const moduleLabel = (module: string) =>
    display.getModulePlural(module, modules.find(({ apiName }) => apiName === module)?.label);
  const responseModules = modules.filter(({ hasEmail }) => hasEmail);
  const [loadingForms, setLoadingForms] = useState(true);
  const [formsError, setFormsError] = useState<string | null>(null);

  // Create Form Dialog state (W2)
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [formName, setFormName] = useState("");
  const [formModule, setFormModule] = useState<WebformModule | "">("");
  const [formLayout, setFormLayout] = useState("Standard Layout");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [moduleMenuOpen, setModuleMenuOpen] = useState(false);
  const [moduleSearchQuery, setModuleSearchQuery] = useState("");
  const moduleMenuRef = useRef<HTMLDivElement>(null);
  const moduleTriggerRef = useRef<HTMLButtonElement>(null);

  // Delete Form state
  const [deleteFormTarget, setDeleteFormTarget] = useState<Webform | null>(null);
  const [deletingForm, setDeletingForm] = useState(false);

  // Auto-response rules state
  const [rules, setRules] = useState<WebformAutoResponseRule[]>([]);
  const [loadingRules, setLoadingRules] = useState(false);
  const [ruleModuleFilter, setRuleModuleFilter] = useState<string>("All");
  const [rulesError, setRulesError] = useState<string | null>(null);

  // Rule dialog state
  const [ruleDialogOpen, setRuleDialogOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<WebformAutoResponseRule | null>(null);
  const [ruleName, setRuleName] = useState("");
  const [ruleModule, setRuleModule] = useState<WebformModule>("Leads");
  const [ruleActive, setRuleActive] = useState(true);
  const [savingRule, setSavingRule] = useState(false);
  const [deleteRuleTarget, setDeleteRuleTarget] = useState<WebformAutoResponseRule | null>(null);
  const [deletingRule, setDeletingRule] = useState(false);

  const loadForms = useCallback(async () => {
    try {
      setLoadingForms(true);
      setFormsError(null);
      const res = await fetchWebforms(orgSlug);
      setForms(res.webforms);
      setModules(res.modules);
    } catch (err) {
      setFormsError(messageOr(err, t("loadErrors.webforms.loadList")));
    } finally {
      setLoadingForms(false);
    }
  }, [orgSlug, t]);

  const loadRules = useCallback(async () => {
    try {
      setLoadingRules(true);
      setRulesError(null);
      const mod = ruleModuleFilter === "All" ? undefined : (ruleModuleFilter as WebformModule);
      const res = await fetchAutoResponseRules(orgSlug, mod);
      setRules(res);
    } catch (err) {
      setRulesError(messageOr(err, t("loadErrors.webforms.loadRules")));
    } finally {
      setLoadingRules(false);
    }
  }, [orgSlug, ruleModuleFilter, t]);

  useEffect(() => {
    loadForms();
  }, [loadForms]);

  useEffect(() => {
    if (activeTab === "auto-response-rules") {
      loadRules();
    }
  }, [activeTab, loadRules]);

  const handleOpenCreateDialog = () => {
    setFormName("");
    setFormModule("");
    setFormLayout("Standard Layout");
    setCreateError(null);
    setModuleMenuOpen(false);
    setModuleSearchQuery("");
    setCreateDialogOpen(true);
  };

  const handleCloseCreateDialog = () => {
    setCreateDialogOpen(false);
    setFormName("");
    setFormModule("");
    setFormLayout("Standard Layout");
    setCreateError(null);
    setModuleMenuOpen(false);
    setModuleSearchQuery("");
  };

  useEffect(() => {
    if (!moduleMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        moduleMenuRef.current &&
        !moduleMenuRef.current.contains(e.target as Node) &&
        moduleTriggerRef.current &&
        !moduleTriggerRef.current.contains(e.target as Node)
      ) {
        setModuleMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && moduleMenuRef.current?.contains(e.target as Node)) {
        e.preventDefault();
        e.stopPropagation();
        setModuleMenuOpen(false);
        moduleTriggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [moduleMenuOpen]);

  const handleCreateForm = async () => {
    if (!formName.trim() || !formModule) return;
    try {
      setCreating(true);
      setCreateError(null);
      const created = await createWebform(orgSlug, {
        name: formName.trim(),
        module: formModule,
        layout: formLayout,
      });
      handleCloseCreateDialog();
      router.push(`/crm/${orgSlug}/settings/webforms/${created.id}`);
    } catch (err) {
      setCreateError(messageOr(err, t("loadErrors.webforms.create")));
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActivate = async (form: Webform) => {
    try {
      if (form.status === "active") {
        await deactivateWebform(orgSlug, form.id);
      } else {
        await activateWebform(orgSlug, form.id);
      }
      await loadForms();
    } catch (err) {
      setFormsError(messageOr(err, t("loadErrors.webforms.status")));
    }
  };

  const handleDeleteForm = async () => {
    if (!deleteFormTarget) return;
    try {
      setDeletingForm(true);
      await deleteWebform(orgSlug, deleteFormTarget.id);
      setDeleteFormTarget(null);
      await loadForms();
    } catch (err) {
      setFormsError(messageOr(err, t("loadErrors.webforms.delete")));
    } finally {
      setDeletingForm(false);
    }
  };

  const handleSaveRule = async () => {
    if (!ruleName.trim()) return;
    try {
      setSavingRule(true);
      if (editingRule) {
        await updateAutoResponseRule(orgSlug, editingRule.id, {
          name: ruleName.trim(),
          active: ruleActive,
        });
      } else {
        await createAutoResponseRule(orgSlug, {
          name: ruleName.trim(),
          module: ruleModule,
          active: ruleActive,
        });
      }
      setRuleDialogOpen(false);
      setEditingRule(null);
      setRuleName("");
      await loadRules();
    } catch (err) {
      setRulesError(messageOr(err, t("loadErrors.webforms.saveRule")));
    } finally {
      setSavingRule(false);
    }
  };

  const handleDeleteRule = async () => {
    if (!deleteRuleTarget) return;
    try {
      setDeletingRule(true);
      await deleteAutoResponseRule(orgSlug, deleteRuleTarget.id);
      setDeleteRuleTarget(null);
      await loadRules();
    } catch (err) {
      setRulesError(messageOr(err, t("loadErrors.webforms.deleteRule")));
    } finally {
      setDeletingRule(false);
    }
  };

  const ruleNeighbor = (index: number, direction: "up" | "down") => {
    const module = rules[index]?.module;
    return direction === "up"
      ? rules.findLastIndex((rule, at) => at < index && rule.module === module)
      : rules.findIndex((rule, at) => at > index && rule.module === module);
  };

  const handleMoveRule = async (index: number, direction: "up" | "down") => {
    const targetIndex = ruleNeighbor(index, direction);
    const moved = rules[index];
    const target = rules[targetIndex];
    if (!moved || !target) return;
    const reordered = [...rules];
    reordered[index] = target;
    reordered[targetIndex] = moved;
    setRules(reordered);
    try {
      await reorderAutoResponseRules(
        orgSlug,
        moved.module,
        reordered.filter((rule) => rule.module === moved.module).map((rule) => rule.id),
      );
    } catch (err) {
      setRules((current) => (current === reordered ? rules : current));
      setRulesError(messageOr(err, t("loadErrors.webforms.saveRule")));
    }
  };

  const filteredModules = modules
    .map(({ apiName }) => apiName)
    .filter((module) => foldCase(moduleLabel(module)).includes(foldCase(moduleSearchQuery.trim())));
  const allModules = t("modules.webforms.rules.allModules");
  const filterOptions = [
    { id: "All", label: allModules },
    ...modules.map(({ apiName }) => ({ id: apiName, label: moduleLabel(apiName) })),
  ];

  return (
    <div className="relative flex flex-col">
      {/* Tabs */}
      <div role="tablist" className="flex border-b border-border px-6 pt-3 bg-surface">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "webforms"}
          onClick={() => setActiveTab("webforms")}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
            activeTab === "webforms"
              ? "border-primary text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          {t("modules.webforms.tabs.webforms")}
        </button>
        {(forms.length > 0 || activeTab === "ab-tests") && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "ab-tests"}
            onClick={() => {
              setTestedForm(undefined);
              setActiveTab("ab-tests");
            }}
            className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
              activeTab === "ab-tests"
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {t("modules.webforms.tabs.abTests")}
          </button>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "auto-response-rules"}
          onClick={() => setActiveTab("auto-response-rules")}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
            activeTab === "auto-response-rules"
              ? "border-primary text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          {t("modules.webforms.tabs.rules")}
        </button>
      </div>

      {activeTab === "ab-tests" && (
        <AbTestsPanel
          orgSlug={orgSlug}
          forms={forms.filter(({ module }) => modules.some(({ apiName }) => apiName === module))}
          newFor={testedForm}
        />
      )}

      {/* Webforms Tab Content */}
      {activeTab === "webforms" && (
        <div className={forms.length > 0 ? "flex flex-col gap-4 p-6" : ""}>
          {forms.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-4">
                <SearchableSelect
                  label={t("modules.webforms.dialogs.module")}
                  hideLabel
                  valueText={
                    formModuleFilter === "All" ? allModules : moduleLabel(formModuleFilter)
                  }
                  options={filterOptions}
                  optionKey={({ id }) => id}
                  optionText={({ label }) => label}
                  selectedKey={formModuleFilter}
                  onSelect={({ id }) => setFormModuleFilter(id)}
                  searchLabel={t("modules.webforms.dialogs.searchModulesPlaceholder")}
                  searchPlaceholder={t("modules.webforms.dialogs.searchModulesPlaceholder")}
                  panelTitle={t("modules.webforms.dialogs.module")}
                >
                  {({ id, label }) => <SelectItem id={id}>{label}</SelectItem>}
                </SearchableSelect>
                <span className="text-sm text-muted-foreground">
                  {t("modules.webforms.list.count", { count: visibleForms.length })}
                </span>
              </div>
              <Button
                size="settings"
                onClick={handleOpenCreateDialog}
                data-testid="new-form-button"
              >
                {t("modules.webforms.list.newForm")}
              </Button>
            </div>
          )}

          {formsError && (
            <div className="p-3 text-sm text-destructive bg-destructive/10 rounded-md">
              {formsError}
            </div>
          )}

          {loadingForms ? (
            <div className="flex justify-center py-12">
              <Spinner className="size-6 text-muted-foreground" />
            </div>
          ) : forms.length === 0 ? (
            <div className="space-y-6 py-8" data-testid="webforms-empty-state">
              <Link
                href={`/crm/${orgSlug}/settings/webforms/help#what-is-webform`}
                aria-label={t("modules.webforms.list.contextHelp")}
                className="settings-help-flag absolute -end-(--size-settings-content-inset) top-16 flex h-(--size-settings-help-flag-height) w-(--size-settings-help-flag-width) items-center justify-end pe-1 text-sm font-bold text-(--color-settings-help-flag-text)!"
                data-testid="contextual-help-marker"
              >
                <span aria-hidden>?</span>
              </Link>
              <header className="text-center">
                <h2 className="text-(length:--text-settings-webforms-start) font-semibold text-text-strong">
                  {t("modules.webforms.list.emptyHeading")}
                </h2>
              </header>
              <SettingsStartFeatures
                features={[
                  {
                    title: t("modules.webforms.list.formBuilding"),
                    description: t("modules.webforms.list.formBuildingDesc"),
                    illustration: <FormCreationIllustration />,
                  },
                  {
                    title: t("modules.webforms.list.analytics"),
                    description: (
                      <>
                        {t("modules.webforms.list.analyticsDesc")}{" "}
                        <Link
                          href={`/crm/${orgSlug}/settings/webforms/help#analytics`}
                          variant="body"
                          className="underline"
                          data-testid="analytics-learn-more"
                        >
                          {t("modules.webforms.list.learnMore")}
                        </Link>
                      </>
                    ),
                    illustration: <FormAnalyticsIllustration />,
                  },
                  {
                    title: t("modules.webforms.list.abTesting"),
                    description: (
                      <>
                        {t("modules.webforms.list.abTestingDesc")}{" "}
                        <Link
                          href={`/crm/${orgSlug}/settings/webforms/help#ab-testing`}
                          variant="body"
                          className="underline"
                          data-testid="ab-testing-learn-more"
                        >
                          {t("modules.webforms.list.learnMore")}
                        </Link>
                      </>
                    ),
                    illustration: <AbTestingIllustration />,
                  },
                ]}
              />
              <p className="text-center text-sm leading-(--leading-settings-body) text-(--color-settings-description)">
                {t("modules.webforms.description")}
              </p>
              <div className="flex justify-center">
                <Button
                  size="settings"
                  onPress={handleOpenCreateDialog}
                  data-testid="new-form-button"
                >
                  {t("modules.webforms.list.newForm")}
                </Button>
              </div>
            </div>
          ) : (
            /* Populated Table of Webforms */
            <div className="border border-border rounded-lg overflow-hidden bg-card">
              <table className="w-full text-left text-sm" data-testid="webforms-table">
                <thead className="bg-muted/50 border-b border-border text-muted-foreground font-semibold">
                  <tr>
                    <th className="px-4 py-3">{t("modules.webforms.list.table.formName")}</th>
                    <th className="px-4 py-3">{t("modules.webforms.list.table.module")}</th>
                    <th className="px-4 py-3">{t("modules.webforms.list.table.status")}</th>
                    <th className="px-4 py-3">{t("modules.webforms.list.table.created")}</th>
                    <th className="px-4 py-3 text-right">
                      {t("modules.webforms.list.table.actions")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {visibleForms.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-3">
                        {t("common.empty")}
                      </td>
                    </tr>
                  )}
                  {visibleForms.map((form) => (
                    <tr key={form.id} className="hover:bg-muted/20 transition-colors">
                      <td className="px-4 py-3 font-semibold">
                        <Link
                          href={`/crm/${orgSlug}/settings/webforms/${form.id}`}
                          className="text-primary hover:underline"
                        >
                          {form.name}
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {moduleLabel(form.module)}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={
                            form.status === "active"
                              ? "success"
                              : form.status === "inactive"
                                ? "warning"
                                : "neutral"
                          }
                        >
                          {form.status === "active"
                            ? t("modules.webforms.builder.statusActive")
                            : form.status === "inactive"
                              ? t("modules.webforms.builder.statusInactive")
                              : t("modules.webforms.builder.statusDraft")}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground text-xs">
                        {formatDate(form.createdAt, orgFormat)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              router.push(`/crm/${orgSlug}/settings/webforms/${form.id}/analytics`)
                            }
                            data-testid={`form-analytics-${form.id}`}
                          >
                            {t("modules.webforms.list.analytics")}
                          </Button>
                          {form.publishedVersionId &&
                          modules.some(({ apiName }) => apiName === form.module) ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setTestedForm(form.id);
                                setActiveTab("ab-tests");
                              }}
                            >
                              {t("modules.webforms.tabs.abTests")}
                            </Button>
                          ) : null}
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              router.push(`/crm/${orgSlug}/settings/webforms/${form.id}`)
                            }
                          >
                            {t("modules.webforms.list.editForm")}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            isDisabled={
                              form.status !== "active" &&
                              !modules.some(({ apiName }) => apiName === form.module)
                            }
                            onClick={() => handleToggleActivate(form)}
                          >
                            {form.status === "active"
                              ? t("modules.webforms.list.deactivate")
                              : t("modules.webforms.list.activate")}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive hover:bg-destructive/10"
                            onClick={() => setDeleteFormTarget(form)}
                          >
                            {t("common.actions.delete")}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Auto-response Rules Tab Content */}
      {activeTab === "auto-response-rules" && (
        <div className="flex flex-col gap-4 p-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <label htmlFor="rule-module-filter" className="text-sm font-semibold text-foreground">
                {t("modules.webforms.rules.filterModule")}
              </label>
              <select
                id="rule-module-filter"
                value={ruleModuleFilter}
                onChange={(e) => setRuleModuleFilter(e.target.value)}
                className="h-8 rounded-md border border-border bg-background px-3 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
              >
                <option value="All">{t("modules.webforms.rules.allModules")}</option>
                {responseModules.map(({ apiName }) => (
                  <option key={apiName} value={apiName}>
                    {moduleLabel(apiName)}
                  </option>
                ))}
              </select>
            </div>
            <Button
              variant="primary"
              isDisabled={!responseModules.length}
              onClick={() => {
                setEditingRule(null);
                setRuleName("");
                setRuleModule(
                  responseModules.find(({ apiName }) => apiName === ruleModuleFilter)?.apiName ??
                    responseModules[0]?.apiName ??
                    "Leads",
                );
                setRuleActive(true);
                setRuleDialogOpen(true);
              }}
              data-testid="new-rule-button"
            >
              {t("modules.webforms.rules.newRule")}
            </Button>
          </div>

          {rulesError && (
            <div className="p-3 text-sm text-destructive bg-destructive/10 rounded-md">
              {rulesError}
            </div>
          )}

          {loadingRules ? (
            <div className="flex justify-center py-12">
              <Spinner className="size-6 text-muted-foreground" />
            </div>
          ) : rules.length === 0 ? (
            <div className="p-8 text-center border border-border rounded-lg bg-card text-muted-foreground">
              {t("modules.webforms.rules.empty")}
            </div>
          ) : (
            <div className="border border-border rounded-lg overflow-hidden bg-card">
              <table className="w-full text-left text-sm" data-testid="rules-table">
                <thead className="bg-muted/50 border-b border-border text-muted-foreground font-semibold">
                  <tr>
                    <th className="px-4 py-3 w-12">{t("modules.webforms.rules.order")}</th>
                    <th className="px-4 py-3">{t("modules.webforms.rules.ruleName")}</th>
                    <th className="px-4 py-3">{t("modules.webforms.rules.module")}</th>
                    <th className="px-4 py-3">{t("modules.webforms.rules.criteria")}</th>
                    <th className="px-4 py-3">{t("modules.webforms.rules.status")}</th>
                    <th className="px-4 py-3 text-right">{t("modules.webforms.rules.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rules.map((rule, idx) => (
                    <tr key={rule.id} className="hover:bg-muted/20 transition-colors">
                      <td className="px-4 py-3 text-muted-foreground text-xs">{idx + 1}</td>
                      <td className="px-4 py-3 font-semibold text-foreground">{rule.name}</td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {moduleLabel(rule.module)}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground text-xs">
                        {rule.criteria.kind === "all_records"
                          ? t("modules.webforms.rules.allSubmissions")
                          : t("modules.webforms.rules.customCriteria")}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={rule.active ? "success" : "neutral"}>
                          {rule.active
                            ? t("modules.webforms.rules.active")
                            : t("modules.webforms.rules.inactive")}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            isDisabled={ruleNeighbor(idx, "up") === -1}
                            onClick={() => handleMoveRule(idx, "up")}
                          >
                            ↑
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            isDisabled={ruleNeighbor(idx, "down") === -1}
                            onClick={() => handleMoveRule(idx, "down")}
                          >
                            ↓
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setEditingRule(rule);
                              setRuleName(rule.name);
                              setRuleModule(rule.module);
                              setRuleActive(rule.active);
                              setRuleDialogOpen(true);
                            }}
                          >
                            {t("common.actions.edit")}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive hover:bg-destructive/10"
                            onClick={() => setDeleteRuleTarget(rule)}
                          >
                            {t("common.actions.delete")}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* W2 Initial Create Dialog */}
      <TopAlignedModal
        isOpen={createDialogOpen}
        onOpenChange={(open) => !open && handleCloseCreateDialog()}
        aria-labelledby="new-form-dialog-title"
        panelStyle={{ width: "600px", height: "273px" }}
        panelClassName="border border-t-0 border-border rounded-b-xl shadow-xl flex flex-col justify-between overflow-hidden"
      >
        <div className="flex flex-col justify-between h-full">
          <div>
            <div className="px-8 pt-7 pb-4">
              <h2 id="new-form-dialog-title" className="text-lg font-semibold text-foreground">
                {t("modules.webforms.dialogs.newFormTitle")}
              </h2>
            </div>

            {createError && (
              <div className="mx-8 mb-2 p-2 text-sm text-destructive bg-destructive/10 rounded">
                {createError}
              </div>
            )}

            <div className="flex flex-col gap-4 px-8">
              {/* Row 1: Form Name */}
              <div className="flex items-center gap-4">
                <label
                  htmlFor="form-name-input"
                  className="w-[140px] shrink-0 text-right text-sm text-foreground"
                >
                  {t("modules.webforms.dialogs.formName")}
                </label>
                <div className="w-[368px] relative">
                  <input
                    id="form-name-input"
                    ref={focusField}
                    type="text"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder={t("modules.webforms.dialogs.formNamePlaceholder")}
                    className="h-[34px] w-full rounded-md border border-border border-l-[3px] border-l-(--color-required-line) bg-background px-3 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                    data-testid="form-name-input"
                  />
                </div>
              </div>

              {/* Row 2: Module */}
              <div className="flex items-center gap-4">
                <label
                  id="form-module-label"
                  htmlFor="form-module-select"
                  className="w-[140px] shrink-0 text-right text-sm text-foreground"
                >
                  {t("modules.webforms.dialogs.module")}
                </label>
                <div className="w-[368px] relative" ref={moduleMenuRef}>
                  <button
                    id="form-module-select"
                    ref={moduleTriggerRef}
                    type="button"
                    aria-haspopup="listbox"
                    aria-expanded={moduleMenuOpen}
                    aria-labelledby="form-module-label form-module-select"
                    onClick={() => setModuleMenuOpen((prev) => !prev)}
                    className="h-[34px] w-full rounded-md border border-border border-l-[3px] border-l-(--color-required-line) bg-background px-3 text-sm flex items-center justify-between text-left focus:outline-none focus:ring-1 focus:ring-ring"
                    data-testid="form-module-select"
                  >
                    <span className={formModule ? "text-foreground" : "text-muted-foreground"}>
                      {formModule
                        ? moduleLabel(formModule)
                        : t("modules.webforms.dialogs.chooseModule")}
                    </span>
                    <Icons.chevronDown
                      className={`size-4 text-muted-foreground transition-transform ${
                        moduleMenuOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  {/* Searchable module dropdown menu */}
                  {moduleMenuOpen && (
                    <div
                      className="absolute left-0 top-full mt-1 w-full z-50 rounded-md border border-border bg-surface shadow-lg py-2 flex flex-col gap-1"
                      data-testid="module-menu"
                    >
                      <div className="px-2 pb-2 border-b border-border">
                        <div className="relative flex items-center">
                          <Icons.filterSearch className="absolute left-2.5 size-4 text-muted-foreground pointer-events-none" />
                          <input
                            ref={focusField}
                            type="text"
                            value={moduleSearchQuery}
                            onChange={(e) => setModuleSearchQuery(e.target.value)}
                            placeholder={t("modules.webforms.dialogs.searchModulesPlaceholder")}
                            className="h-8 w-full rounded-md border border-border bg-background pl-8 pr-3 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                            data-testid="module-search-input"
                          />
                        </div>
                      </div>
                      <div className="max-h-48 overflow-y-auto px-1 py-1" role="listbox">
                        {filteredModules.map((mod) => (
                          <button
                            key={mod}
                            type="button"
                            role="option"
                            aria-selected={formModule === mod}
                            onClick={() => {
                              setFormModule(mod);
                              setModuleMenuOpen(false);
                              setModuleSearchQuery("");
                            }}
                            className={`w-full text-left px-3 py-2 text-sm rounded-md transition-colors flex items-center justify-between ${
                              formModule === mod
                                ? "bg-primary/10 text-primary-hover font-semibold"
                                : "hover:bg-muted/50 text-foreground"
                            }`}
                            data-testid={`module-option-${mod}`}
                          >
                            <span>{moduleLabel(mod)}</span>
                            {formModule === mod && <Icons.check className="size-4 text-primary" />}
                          </button>
                        ))}
                        {filteredModules.length === 0 && (
                          <div className="px-3 py-2 text-sm text-muted-foreground">
                            {t("common.empty")}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-3 px-8 pt-4 pb-7 border-t border-border/50">
            <Button
              variant="secondary"
              onClick={handleCloseCreateDialog}
              isDisabled={creating}
              className="min-w-[58px] h-[32px] px-3 text-sm"
              data-testid="dialog-cancel-button"
            >
              {t("common.actions.cancel")}
            </Button>
            <Button
              variant="primary"
              onClick={handleCreateForm}
              isDisabled={!formName.trim() || !formModule || creating}
              className="min-w-[77px] h-[32px] px-3 text-sm"
              data-testid="dialog-create-button"
            >
              {creating ? <Spinner className="size-4" /> : t("common.actions.create")}
            </Button>
          </div>
        </div>
      </TopAlignedModal>

      {/* Delete Form Confirmation */}
      <ConfirmDialog
        isOpen={Boolean(deleteFormTarget)}
        onOpenChange={(open) => !open && setDeleteFormTarget(null)}
        title={t("modules.webforms.list.deleteDialog.title")}
        message={t("modules.webforms.list.deleteDialog.message", {
          name: deleteFormTarget?.name ?? "",
        })}
        confirmLabel={t("common.actions.delete")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        busy={deletingForm}
        onConfirm={handleDeleteForm}
      />

      {/* Auto-response Rule Modal */}
      {ruleDialogOpen && (
        <DialogOverlay isOpen onOpenChange={(open) => !open && setRuleDialogOpen(false)}>
          <Modal className="bg-surface border border-border rounded-lg shadow-lg max-w-md w-full p-6 outline-none">
            <AriaDialog
              aria-label={
                editingRule
                  ? t("modules.webforms.dialogs.editRuleTitle")
                  : t("modules.webforms.dialogs.newRuleTitle")
              }
              className="outline-none flex flex-col gap-4"
            >
              <Heading slot="title" className="text-lg font-semibold text-foreground">
                {editingRule
                  ? t("modules.webforms.dialogs.editRuleTitle")
                  : t("modules.webforms.dialogs.newRuleTitle")}
              </Heading>
              <div className="flex flex-col gap-4 py-2">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="rule-name-input"
                    className="text-sm font-semibold text-foreground"
                  >
                    {t("modules.webforms.dialogs.ruleName")}{" "}
                    <span className="text-destructive">*</span>
                  </label>
                  <input
                    id="rule-name-input"
                    type="text"
                    value={ruleName}
                    onChange={(e) => setRuleName(e.target.value)}
                    placeholder={t("modules.webforms.dialogs.ruleNamePlaceholder")}
                    className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                  />
                </div>
                {!editingRule && (
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="rule-module-select"
                      className="text-sm font-semibold text-foreground"
                    >
                      {t("modules.webforms.dialogs.module")}
                    </label>
                    <select
                      id="rule-module-select"
                      value={ruleModule}
                      onChange={(e) => setRuleModule(e.target.value as WebformModule)}
                      className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                    >
                      {responseModules.map(({ apiName }) => (
                        <option key={apiName} value={apiName}>
                          {moduleLabel(apiName)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <input
                    id="rule-active"
                    type="checkbox"
                    checked={ruleActive}
                    onChange={(e) => setRuleActive(e.target.checked)}
                    className="size-4 rounded border-border"
                  />
                  <label htmlFor="rule-active" className="text-sm text-foreground">
                    {t("modules.webforms.dialogs.ruleActive")}
                  </label>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  variant="secondary"
                  onClick={() => setRuleDialogOpen(false)}
                  isDisabled={savingRule}
                >
                  {t("common.actions.cancel")}
                </Button>
                <Button
                  variant="primary"
                  onClick={handleSaveRule}
                  isDisabled={!ruleName.trim() || savingRule}
                >
                  {savingRule ? <Spinner className="size-4" /> : t("common.actions.save")}
                </Button>
              </div>
            </AriaDialog>
          </Modal>
        </DialogOverlay>
      )}

      {/* Delete Rule Confirmation */}
      <ConfirmDialog
        isOpen={Boolean(deleteRuleTarget)}
        onOpenChange={(open) => !open && setDeleteRuleTarget(null)}
        title={t("modules.webforms.rules.deleteDialog.title")}
        message={t("modules.webforms.rules.deleteDialog.message", {
          name: deleteRuleTarget?.name ?? "",
        })}
        confirmLabel={t("common.actions.delete")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        busy={deletingRule}
        onConfirm={handleDeleteRule}
      />
    </div>
  );
}

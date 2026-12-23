"use client";

import type { Criteria, FieldDefinition } from "@crm/core/records";
import {
  LOCK_FIELD,
  type LockAction,
  type LockingConfiguration,
  type LockingInput,
  type LockingSetup,
  MAX_LOCK_NAME,
  MAX_LOCK_RULES,
} from "@crm/core/records/locking";
import { useRouter } from "next/navigation";
import { type ReactNode, useMemo, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  type CriteriaDraft,
  comparatorsFor,
  criteriaFromDraft,
  draftFromCriteria,
  EMPTY_CRITERIA,
  isDraftComplete,
  newRow,
} from "@/components/records/criteria/criteria-draft";
import { CriteriaEditor } from "@/components/records/criteria/criteria-editor";
import { useCriteriaText } from "@/components/records/criteria/criteria-text";
import type { ValueUser } from "@/components/records/criteria/value-input";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { MultiSelect } from "@/components/ui/multi-select";
import { RadioGroup } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { apiFetch } from "@/lib/api/client/fetch";
import { useFormat } from "@/lib/format-context";
import { ModuleFrame } from "./module-frame";
import { RuleDialog } from "./rule-parts";

const HELP = "Record locking help";
const MAX_CONDITIONS = 25;

export interface LockingPageData {
  setup: LockingSetup;
  /** Every field of the module, for criteria and labels. */
  fields: readonly FieldDefinition[];
  users: readonly ValueUser[];
  names: Readonly<Record<string, string>>;
  profiles: readonly { id: string; name: string }[];
}
interface Props {
  orgSlug: string;
  module: string;
  data: LockingPageData;
}

const useText = () => {
  const t = useUiTranslations();
  return (key: string, values?: MessageValues) =>
    t(`settings.locking.${key}` as MessageKey, values);
};
const listPath = (orgSlug: string, module: string) =>
  `/crm/${orgSlug}/settings/modules/${encodeURIComponent(module)}/locking-configuration`;
const apiPath = (module: string) =>
  `/crm/v2.2/settings/record_locking_configurations?module=${encodeURIComponent(module)}`;

function useFieldLabels(module: string, fields: readonly FieldDefinition[]) {
  const display = useMetadataDisplayAdapter();
  return useMemo(() => {
    const labels = new Map(
      fields.map((field) => [field.apiName, display.getFieldLabel(module, field)]),
    );
    const label = (name: string) => labels.get(name) ?? name;
    return {
      label,
      sorted: [...fields].sort((a, b) =>
        label(a.apiName).localeCompare(label(b.apiName), display.language),
      ),
    };
  }, [display, fields, module]);
}

/** What the module's locks are set to, or the invitation to set them. */
export function LockingScreen({ orgSlug, module, data }: Props) {
  const t = useUiTranslations();
  const text = useText();
  const router = useRouter();
  const { label } = useFieldLabels(module, data.fields);
  const criteriaText = useCriteriaText(module, data.fields, data.names);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const edit = () => router.push(`${listPath(orgSlug, module)}/create`);
  const { configuration } = data.setup;

  async function remove() {
    setBusy(true);
    setProblem(null);
    try {
      await apiFetch(orgSlug, apiPath(module), { method: "DELETE" });
      setDeleting(false);
      toast({ variant: "success", title: text("deleted") });
      router.refresh();
    } catch (error) {
      setProblem((error instanceof Error && error.message) || text("deleteFailed"));
      // The dialog stays open for another try.
      throw error;
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModuleFrame orgSlug={orgSlug} module={module} page="locking-configuration" help={HELP}>
      {configuration ? (
        <section aria-label={text("title")} className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="text-lg font-semibold text-text">{text("title")}</h2>
            <div className="flex gap-3">
              <Button variant="secondary" onPress={() => setDeleting(true)}>
                {text("delete")}
              </Button>
              <Button onPress={edit}>{text("edit")}</Button>
            </div>
          </div>
          <dl className="space-y-4 text-sm">
            <Entry name={text("manual")}>{text(configuration.manual ? "on" : "off")}</Entry>
            <Entry name={text("automatic")}>{text(configuration.automatic ? "on" : "off")}</Entry>
            {configuration.rules.length ? (
              <Entry name={text("rules")}>
                <ol className="space-y-3">
                  {configuration.rules.map((rule) => (
                    <li key={rule.id}>
                      <span className="block font-semibold">{rule.name}</span>
                      {criteriaText(rule.criteria).map((line) => (
                        <span key={line} className="block text-text-muted">
                          {line}
                        </span>
                      ))}
                    </li>
                  ))}
                </ol>
              </Entry>
            ) : null}
            <Entry name={text("profilesFor")}>
              {configuration.exemptProfiles.length
                ? `${text("allExcept")} ${configuration.exemptProfiles
                    .map((id) => data.profiles.find((profile) => profile.id === id)?.name)
                    .filter(Boolean)
                    .join(", ")}`
                : text("allProfiles")}
            </Entry>
            <Entry name={text("restricted")}>
              {configuration.restrictedActions
                .map((action) => text(`actions.${action}`))
                .join(", ")}
            </Entry>
            <Entry name={text("editable")}>
              {configuration.editableFields.map(label).join(", ") || text("none")}
            </Entry>
          </dl>
        </section>
      ) : (
        <div className="flex flex-col items-center gap-6 px-6 py-16 text-center">
          <p className="max-w-2xl text-md text-text">{text("intro")}</p>
          <Button onPress={edit}>{text("configure")}</Button>
        </div>
      )}
      <ConfirmDialog
        tone="danger"
        isOpen={deleting}
        title={text("deleteTitle")}
        message={text("deleteMessage")}
        confirmLabel={text("deleteConfirm")}
        cancelLabel={t("common.actions.cancel")}
        busy={busy}
        errorMessage={problem}
        onConfirm={remove}
        onOpenChange={(open) => {
          setDeleting(open);
          setProblem(null);
        }}
      />
    </ModuleFrame>
  );
}

function Entry({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[16rem_1fr]">
      <dt className="text-text-muted">{name}</dt>
      <dd className="text-text">{children}</dd>
    </div>
  );
}

type RuleDraft = LockingInput["rules"][number] & { key: number };

const EMPTY: LockingConfiguration = {
  manual: true,
  automatic: false,
  rules: [],
  exemptProfiles: [],
  restrictedActions: ["edit"],
  editableFields: [],
};

/** Sets or changes the one configuration a module has. */
export function LockingFormScreen({ orgSlug, module, data }: Props) {
  const t = useUiTranslations();
  const text = useText();
  const router = useRouter();
  const { label, sorted } = useFieldLabels(module, data.fields);
  const criteriaText = useCriteriaText(module, data.fields, data.names);
  const display = useMetadataDisplayAdapter();
  const stored = data.setup.configuration ?? EMPTY;
  const [manual, setManual] = useState(stored.manual);
  const [automatic, setAutomatic] = useState(stored.automatic);
  const [rules, setRules] = useState<readonly RuleDraft[]>(() =>
    stored.rules.map((rule, key) => ({ ...rule, key })),
  );
  const [scope, setScope] = useState(stored.exemptProfiles.length ? "except" : "all");
  const [profiles, setProfiles] = useState(() =>
    stored.exemptProfiles.filter((id) => data.profiles.some((profile) => profile.id === id)),
  );
  const [restricted, setRestricted] = useState(stored.restrictedActions);
  const [editable, setEditable] = useState(stored.editableFields);
  const [applyToExisting, setApplyToExisting] = useState(false);
  const [editing, setEditing] = useState<RuleDraft | "new" | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const values = [manual, automatic, rules, scope, profiles, restricted, editable, applyToExisting];
  const [changed] = useChanged(values);
  const unsaved = useUnsavedChanges(changed);
  const back = listPath(orgSlug, module);
  const complete =
    (manual || automatic) &&
    (!automatic || rules.length > 0) &&
    (scope === "all" || profiles.length > 0) &&
    restricted.length > 0;

  async function save() {
    setSaving(true);
    setProblem(null);
    const input: LockingInput = {
      manual,
      automatic,
      rules: rules.map(({ key: _key, ...rule }) => rule),
      exemptProfiles: scope === "all" ? [] : profiles,
      restrictedActions: restricted,
      editableFields: editable,
      ...(automatic && applyToExisting ? { applyToExisting } : {}),
    };
    try {
      await apiFetch(orgSlug, apiPath(module), { method: "PUT", body: input });
      await unsaved.settle();
      toast({ variant: "success", title: text("saved") });
      router.push(back);
      router.refresh();
    } catch (error) {
      setProblem((error instanceof Error && error.message) || text("saveFailed"));
      setSaving(false);
    }
  }

  return (
    <ModuleFrame orgSlug={orgSlug} module={module} page="locking-configuration" help={HELP}>
      {unsaved.dialog}
      <section aria-label={text("title")} className="max-w-3xl space-y-6">
        <h2 className="flex items-center gap-3 text-lg font-semibold text-text">
          {text("title")}
          <span className="rounded-full bg-surface-muted px-3 py-1 text-sm font-normal text-text-muted">
            {display.getModulePlural(module)}
          </span>
        </h2>
        <p className="text-sm text-text">
          {text("lockFor")} <strong>{display.getModulePlural(module)}</strong>
        </p>
        <Switch
          label={text("manual")}
          description={text("manualHelp")}
          isSelected={manual}
          onChange={setManual}
        />
        <Switch
          label={text("automatic")}
          description={text("automaticHelp")}
          isSelected={automatic}
          onChange={(on) => {
            setAutomatic(on);
            if (on && !rules.length) setEditing("new");
          }}
        />
        {automatic ? (
          <div className="space-y-3 rounded-md border border-border p-4">
            <h3 className="text-md font-semibold text-text">{text("rules")}</h3>
            <p className="text-sm text-text-muted">{text("rulesLimit", { max: MAX_LOCK_RULES })}</p>
            <ol className="space-y-2">
              {rules.map((rule) => (
                <li
                  key={rule.key}
                  className="flex items-start justify-between gap-4 rounded-md border border-border px-3 py-2 text-sm"
                >
                  <span>
                    <span className="block font-semibold text-text">{rule.name}</span>
                    {criteriaText(rule.criteria).map((line) => (
                      <span key={line} className="block text-text-muted">
                        {line}
                      </span>
                    ))}
                  </span>
                  <span className="flex shrink-0 gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={text("editNamed", { name: rule.name })}
                      onPress={() => setEditing(rule)}
                    >
                      {text("edit")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={text("removeNamed", { name: rule.name })}
                      onPress={() => setRules(rules.filter((other) => other !== rule))}
                    >
                      {text("remove")}
                    </Button>
                  </span>
                </li>
              ))}
            </ol>
            {rules.length < MAX_LOCK_RULES ? (
              <Button variant="secondary" onPress={() => setEditing("new")}>
                {text("addRule")}
              </Button>
            ) : null}
            <div>
              <Checkbox
                label={text("applyToExisting")}
                isSelected={applyToExisting}
                onChange={setApplyToExisting}
              />
              <p className="text-sm text-text-muted">{text("applyHelp")}</p>
            </div>
          </div>
        ) : null}
        <h3 className="text-md font-semibold text-text">{text("settingsTitle")}</h3>
        <RadioGroup
          label={text("profilesFor")}
          value={scope}
          onChange={setScope}
          options={[
            { value: "all", label: text("allProfiles") },
            { value: "except", label: text("allExcept") },
          ]}
        />
        {scope === "except" ? (
          <MultiSelect
            label={text("chooseProfiles")}
            placeholder={text("chooseProfiles")}
            options={data.profiles.map(({ id, name }) => ({ id, label: name }))}
            value={profiles}
            onChange={setProfiles}
          />
        ) : null}
        <MultiSelect
          showLabel
          label={text("restricted")}
          placeholder={text("chooseActions")}
          options={data.setup.actions.map((action) => ({
            id: action,
            label: text(`actions.${action}`),
            group: text(action === "send_email" ? "communicationActions" : "recordActions"),
          }))}
          value={restricted}
          onChange={(next) => setRestricted(next as LockAction[])}
        />
        <MultiSelect
          showLabel
          label={text("editable")}
          placeholder={text("addField")}
          options={sorted
            .filter(({ apiName }) => data.setup.fields.includes(apiName))
            .map(({ apiName }) => ({ id: apiName, label: label(apiName) }))}
          value={editable}
          onChange={setEditable}
        />
        {problem ? (
          <p role="alert" className="text-sm text-danger">
            {problem}
          </p>
        ) : null}
        <div className="flex gap-3 border-t border-border pt-4">
          <Button isDisabled={!complete || saving} onPress={() => void save()}>
            {t("common.actions.save")}
          </Button>
          <Button
            variant="secondary"
            isDisabled={saving}
            onPress={() => leaveOpenForms(() => router.push(back))}
          >
            {t("common.actions.cancel")}
          </Button>
        </div>
      </section>
      {editing ? (
        <LockRuleDialog
          module={module}
          fields={sorted}
          users={data.users}
          rule={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
          onSave={(rule) => {
            setRules(
              editing === "new"
                ? [...rules, { ...rule, key: Math.max(-1, ...rules.map(({ key }) => key)) + 1 }]
                : rules.map((other) => (other.key === editing.key ? { ...other, ...rule } : other)),
            );
            setEditing(null);
          }}
        />
      ) : null}
    </ModuleFrame>
  );
}

function LockRuleDialog({
  module,
  fields,
  users,
  rule,
  onSave,
  onClose,
}: {
  module: string;
  fields: readonly FieldDefinition[];
  users: readonly ValueUser[];
  rule: RuleDraft | undefined;
  onSave: (rule: { name: string; criteria: Criteria }) => void;
  onClose: () => void;
}) {
  const text = useText();
  const { timeZone } = useFormat();
  const t = useUiTranslations();
  const [name, setName] = useState(rule?.name ?? "");
  const [draft, setDraft] = useState<CriteriaDraft | null>(() =>
    rule
      ? draftFromCriteria(rule.criteria, timeZone)
      : { ...EMPTY_CRITERIA, rows: [newRow(EMPTY_CRITERIA)] },
  );
  // A rule about the lock itself would never settle; the server refuses it too.
  const usable = fields.filter(
    (field) => field.apiName !== LOCK_FIELD && comparatorsFor(field).length > 0,
  );
  const criteria = draft
    ? isDraftComplete(draft, usable)
      ? criteriaFromDraft(draft)
      : null
    : rule?.criteria;
  return (
    <RuleDialog
      title={text(rule ? "editRule" : "newRule")}
      busy={false}
      complete={Boolean(name.trim() && criteria)}
      alert={null}
      onClose={onClose}
      onSave={() => {
        if (criteria) onSave({ name: name.trim(), criteria });
      }}
    >
      <label className="flex flex-col gap-1 text-sm text-text-muted">
        <span>{text("ruleName")}</span>
        <input
          className={controlClass}
          maxLength={MAX_LOCK_NAME}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <fieldset className="space-y-3">
        <legend className="text-sm text-text-muted">{text("ruleWhen")}</legend>
        {draft ? (
          <CriteriaEditor
            module={module}
            fields={usable}
            users={users}
            draft={draft}
            onChange={setDraft}
            maxRows={MAX_CONDITIONS}
          />
        ) : (
          <p className="text-sm text-text">{t("settings.rules.nested")}</p>
        )}
      </fieldset>
    </RuleDialog>
  );
}

"use client";

import type { LayoutRuleDefinition } from "@crm/core/customization";
import { formatDateTime } from "@crm/core/format";
import { type Criteria, isCalculated } from "@crm/core/records";
import { criteriaFields, renameCriteria } from "@crm/core/records/validation-rules";
import { type ReactNode, useState } from "react";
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
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { ModuleFrame } from "./module-frame";
import {
  DeleteRule,
  FieldChoice,
  RuleActions,
  RuleDialog,
  type RulesPageData,
  RuleTable,
  useRuleCommands,
  useRuleFields,
  useRuleText,
} from "./rule-parts";

const MAX_CONDITIONS = 25;
const MAX_CRITERIA = 5;
const MAX_NAME = 100;
const MAX_DESCRIPTION = 250;
/** Types that cannot decide a layout, as in the reference. */
const NO_PRIMARY_TYPES = ["ownerlookup", "autonumber", "lookup", "textarea", "fileupload"];

export interface LayoutRulesPageData extends RulesPageData {
  rules: readonly LayoutRuleDefinition[];
  sections: readonly { id: string; label: string; fields: readonly string[] }[];
}

export function LayoutRulesScreen({
  orgSlug,
  module,
  data,
}: {
  orgSlug: string;
  module: string;
  data: LayoutRulesPageData;
}) {
  const text = useRuleText();
  const format = useFormat();
  const { label } = useRuleFields(module, data);
  const { send, busy, alert, clear } = useRuleCommands(
    orgSlug,
    module,
    "layoutRules",
    data.revision,
  );
  const [editing, setEditing] = useState<LayoutRuleDefinition | "new" | null>(null);
  const [deleting, setDeleting] = useState<LayoutRuleDefinition | null>(null);

  return (
    <ModuleFrame orgSlug={orgSlug} module={module} page="layout-rules">
      {editing || deleting ? null : alert}
      <RuleTable
        intro={text("layoutIntro")}
        createLabel={text("newLayout")}
        onCreate={() => {
          clear();
          setEditing("new");
        }}
        columns={[text("name"), text("primaryField"), text("lastModified"), text("status")]}
        empty={data.rules.length === 0}
      >
        {data.rules.map((rule) => (
          <tr key={rule.id} className="border-b border-border last:border-0">
            <td className="px-4 py-3">
              <span className="block font-semibold text-text">{rule.name}</span>
              <span className="block text-text-muted">{rule.description}</span>
            </td>
            <td className="px-4 py-3 text-text">{label(rule.primaryField)}</td>
            <td className="px-4 py-3 text-text">
              <span className="block">{data.names[rule.modifiedBy] ?? "—"}</span>
              <span className="block text-text-muted">
                {formatDateTime(rule.modifiedTime, format)}
              </span>
            </td>
            <td className="px-4 py-3">
              <Switch
                hideLabel
                label={text("activate", { name: rule.name })}
                isSelected={rule.active}
                isDisabled={busy}
                onChange={(active) =>
                  void send("PATCH", { type: "layoutRule.activate", ruleId: rule.id, active })
                }
              />
            </td>
            <td className="px-4 py-3">
              <RuleActions
                name={rule.name}
                busy={busy}
                onEdit={() => {
                  clear();
                  setEditing(rule);
                }}
                onDelete={() => {
                  clear();
                  setDeleting(rule);
                }}
              />
            </td>
          </tr>
        ))}
      </RuleTable>
      {editing ? (
        <LayoutRuleDialog
          module={module}
          data={data}
          rule={editing === "new" ? undefined : editing}
          busy={busy}
          alert={alert}
          onSave={async (rule) => {
            const ruleId = editing === "new" ? undefined : editing.id;
            const saved = await send(ruleId ? "PATCH" : "POST", {
              type: "layoutRule.save",
              ...(ruleId ? { ruleId } : {}),
              rule,
            });
            if (saved) setEditing(null);
          }}
          onClose={() => {
            clear();
            setEditing(null);
          }}
        />
      ) : null}
      {deleting ? (
        <DeleteRule
          name={deleting.name}
          busy={busy}
          onClose={() => setDeleting(null)}
          onDelete={async () => {
            await send("DELETE", { type: "layoutRule.delete", ruleId: deleting.id });
            setDeleting(null);
          }}
        />
      ) : null}
    </ModuleFrame>
  );
}

type RuleInput = Pick<
  LayoutRuleDefinition,
  "name" | "description" | "primaryField" | "conditions" | "active"
>;

/** A condition while it is written; fields by API name. */
interface ConditionDraft {
  key: number;
  /** Null for conditions nested deeper than the editor shows, which come from the API. */
  draft: CriteriaDraft | null;
  stored?: Criteria;
  showFields: readonly string[];
  showSections: readonly string[];
  requireFields: readonly string[];
}

let nextKey = 1;
const emptyCondition = (primary?: { name: string; comparator: string }): ConditionDraft => ({
  key: nextKey++,
  draft: primary
    ? {
        ...EMPTY_CRITERIA,
        rows: [
          { ...newRow(EMPTY_CRITERIA), field: primary.name, comparator: primary.comparator },
        ] as CriteriaDraft["rows"],
      }
    : EMPTY_CRITERIA,
  showFields: [],
  showSections: [],
  requireFields: [],
});

const criteriaOf = (condition: ConditionDraft) =>
  condition.draft ? criteriaFromDraft(condition.draft) : condition.stored;

function LayoutRuleDialog({
  module,
  data,
  rule,
  busy,
  alert,
  onSave,
  onClose,
}: {
  module: string;
  data: LayoutRulesPageData;
  rule: LayoutRuleDefinition | undefined;
  busy: boolean;
  alert: ReactNode;
  onSave: (rule: RuleInput) => void;
  onClose: () => void;
}) {
  const text = useRuleText();
  const adapter = useMetadataDisplayAdapter();
  const { timeZone } = useFormat();
  const { label, fields, id } = useRuleFields(module, data);
  const [name, setName] = useState(rule?.name ?? "");
  const [description, setDescription] = useState(rule?.description ?? "");
  const [primaryField, setPrimaryField] = useState(rule?.primaryField ?? "");
  const usable = fields.filter(
    // The form cannot work a calculated field out, so no layout can follow it.
    (field) => comparatorsFor(field).length > 0 && !isCalculated(field),
  );
  const comparatorOf = (apiName: string) => {
    const field = usable.find((candidate) => candidate.apiName === apiName);
    return (field && comparatorsFor(field)[0]) ?? "equal";
  };
  const [conditions, setConditions] = useState<readonly ConditionDraft[]>(() =>
    rule
      ? rule.conditions.map((condition) => ({
          key: nextKey++,
          draft: draftFromCriteria(condition.criteria, timeZone),
          stored: condition.criteria,
          showFields: condition.showFields,
          showSections: condition.showSections,
          requireFields: condition.requireFields,
        }))
      : [emptyCondition()],
  );
  const change = (key: number, next: Partial<ConditionDraft>) =>
    setConditions((current) =>
      current.map((condition) => (condition.key === key ? { ...condition, ...next } : condition)),
    );

  const option = (field: { apiName: string }) => ({
    id: field.apiName,
    label: label(field.apiName),
  });
  const placed = new Set(data.sections.flatMap((section) => section.fields));
  const hideable = fields.filter(
    (field) => placed.has(field.apiName) && !field.required && field.apiName !== primaryField,
  );
  const enterable = usable.filter(
    // A checkbox always has a value.
    (field) =>
      field.dataType !== "boolean" && !field.readOnly && (field.views.create || field.views.edit),
  );
  const canHide = new Set(hideable.map((field) => field.apiName));
  const sections = data.sections.filter(
    (section) => section.fields.length > 0 && section.fields.every((field) => canHide.has(field)),
  );

  const complete =
    Boolean(name.trim() && primaryField) &&
    conditions.every((condition) => {
      const criteria = criteriaOf(condition);
      return (
        criteria &&
        (!condition.draft || isDraftComplete(condition.draft, usable)) &&
        criteriaFields(criteria).includes(primaryField) &&
        condition.showFields.length +
          condition.showSections.length +
          condition.requireFields.length >
          0
      );
    });

  function choosePrimary(next: string) {
    setPrimaryField(next);
    const start = { name: next, comparator: comparatorOf(next) };
    setConditions((current) =>
      current.map((condition) => ({
        ...condition,
        showFields: condition.showFields.filter((field) => field !== next),
        showSections: condition.showSections.filter(
          (section) => !data.sections.find((item) => item.id === section)?.fields.includes(next),
        ),
        ...(condition.draft?.rows.every((row) => !row.field || row.field === primaryField)
          ? { draft: emptyCondition(start).draft }
          : {}),
      })),
    );
  }

  function save() {
    const saved: LayoutRuleDefinition["conditions"][number][] = conditions.flatMap((condition) => {
      const criteria = criteriaOf(condition);
      return criteria
        ? [
            {
              criteria: renameCriteria(criteria, id),
              showFields: condition.showFields.map(id),
              showSections: condition.showSections,
              requireFields: condition.requireFields.map(id),
            },
          ]
        : [];
    });
    onSave({
      name: name.trim(),
      description: description.trim(),
      primaryField: id(primaryField),
      conditions: saved,
      active: rule?.active ?? true,
    });
  }

  return (
    <RuleDialog
      title={text(rule ? "editLayout" : "newLayout")}
      busy={busy}
      complete={complete}
      alert={alert}
      onClose={onClose}
      onSave={save}
    >
      <label className="flex flex-col gap-1 text-sm text-text-muted">
        <span>{text("name")}</span>
        <input
          className={controlClass}
          maxLength={MAX_NAME}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm text-text-muted">
        <span>{text("description")}</span>
        <input
          className={controlClass}
          maxLength={MAX_DESCRIPTION}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>
      <FieldChoice
        label={text("primaryField")}
        value={primaryField}
        options={usable.filter((field) => !NO_PRIMARY_TYPES.includes(field.dataType)).map(option)}
        onChange={choosePrimary}
      />
      {primaryField
        ? conditions.map((condition, index) => (
            <fieldset
              key={condition.key}
              className="space-y-3 rounded-lg border border-border p-4"
              aria-label={text("condition", { number: index + 1 })}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-text">
                  {text("condition", { number: index + 1 })}
                </span>
                {conditions.length > 1 ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={text("removeCondition", { number: index + 1 })}
                    onPress={() =>
                      setConditions((current) =>
                        current.filter((candidate) => candidate.key !== condition.key),
                      )
                    }
                  >
                    {text("remove")}
                  </Button>
                ) : null}
              </div>
              <p className="text-sm text-text-muted">{text("when")}</p>
              {condition.draft ? (
                <CriteriaEditor
                  module={module}
                  fields={usable}
                  users={data.users}
                  draft={condition.draft}
                  onChange={(draft) => change(condition.key, { draft })}
                  maxRows={MAX_CRITERIA}
                />
              ) : (
                <p className="text-sm text-text">{text("nested")}</p>
              )}
              <Choices
                title={text("showFields")}
                options={hideable.map(option)}
                chosen={condition.showFields}
                onChange={(showFields) => change(condition.key, { showFields })}
              />
              <Choices
                title={text("showSections")}
                options={sections.map((section) => ({
                  id: section.id,
                  label: adapter.getLayoutSectionLabel(module, section.label),
                }))}
                chosen={condition.showSections}
                onChange={(showSections) => change(condition.key, { showSections })}
              />
              <Choices
                title={text("requireFields")}
                options={enterable.map(option)}
                chosen={condition.requireFields}
                onChange={(requireFields) => change(condition.key, { requireFields })}
              />
            </fieldset>
          ))
        : null}
      {primaryField && conditions.length < MAX_CONDITIONS ? (
        <Button
          variant="secondary"
          onPress={() =>
            setConditions((current) => [
              ...current,
              emptyCondition({ name: primaryField, comparator: comparatorOf(primaryField) }),
            ])
          }
        >
          {text("addCondition")}
        </Button>
      ) : null}
      <p className="text-sm text-text-muted">{text("hiddenNote")}</p>
    </RuleDialog>
  );
}

/** One kind of action: what is chosen is said in the closed line, the list opens below it. */
function Choices({
  title,
  options,
  chosen,
  onChange,
}: {
  title: string;
  options: readonly { id: string; label: string }[];
  chosen: readonly string[];
  onChange: (chosen: readonly string[]) => void;
}) {
  const text = useRuleText();
  const names = options.filter((option) => chosen.includes(option.id)).map((item) => item.label);
  return (
    <details className="rounded-md border border-border px-3 py-2 text-sm">
      <summary className="cursor-pointer text-text">
        <span className="font-semibold">{title}</span>
        {": "}
        <span className="text-text-muted">{names.join(", ") || text("noneChosen")}</span>
      </summary>
      <div className="mt-2 grid max-h-48 grid-cols-2 gap-1 overflow-auto">
        {options.map((option) => (
          <label key={option.id} className="flex items-center gap-2 text-text">
            <input
              type="checkbox"
              checked={chosen.includes(option.id)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...chosen, option.id]
                    : chosen.filter((id) => id !== option.id),
                )
              }
            />
            {option.label}
          </label>
        ))}
      </div>
    </details>
  );
}

"use client";

import type { ValidationRuleDefinition } from "@crm/core/customization";
import { formatDateTime } from "@crm/core/format";
import type { RuleOccasion } from "@crm/core/records";
import { RULE_OCCASIONS, renameCriteria } from "@crm/core/records/validation-rules";
import { useState } from "react";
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
import { Switch } from "@/components/ui/switch";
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
const MAX_MESSAGE = 250;

export function ValidationRulesScreen({
  orgSlug,
  module,
  data,
}: {
  orgSlug: string;
  module: string;
  data: RulesPageData & { rules: readonly ValidationRuleDefinition[] };
}) {
  const text = useRuleText();
  const format = useFormat();
  const { label } = useRuleFields(module, data);
  const { send, busy, alert, clear } = useRuleCommands(
    orgSlug,
    module,
    "validationRules",
    data.revision,
  );
  const [editing, setEditing] = useState<ValidationRuleDefinition | "new" | null>(null);
  const [deleting, setDeleting] = useState<ValidationRuleDefinition | null>(null);

  return (
    <ModuleFrame orgSlug={orgSlug} module={module} page="validation-rules">
      {editing || deleting ? null : alert}
      <RuleTable
        intro={text("validationIntro")}
        createLabel={text("newValidation")}
        onCreate={() => {
          clear();
          setEditing("new");
        }}
        columns={[
          text("fieldName"),
          text("validateUsing"),
          text("executesOn"),
          text("lastModified"),
          text("status"),
        ]}
        empty={data.rules.length === 0}
      >
        {data.rules.map((rule) => {
          const name = label(rule.field);
          return (
            <tr key={rule.id} className="border-b border-border last:border-0">
              <td className="px-4 py-3">
                <span className="block font-semibold text-text">{name}</span>
                <span className="block text-text-muted">{rule.message}</span>
              </td>
              <td className="px-4 py-3 text-text">{text("criteria")}</td>
              <td className="px-4 py-3 text-text">{text(`occasions.${rule.executesOn}`)}</td>
              <td className="px-4 py-3 text-text">
                <span className="block">{data.names[rule.modifiedBy] ?? "—"}</span>
                <span className="block text-text-muted">
                  {formatDateTime(rule.modifiedTime, format)}
                </span>
              </td>
              <td className="px-4 py-3">
                <Switch
                  hideLabel
                  label={text("activate", { name })}
                  isSelected={rule.active}
                  isDisabled={busy}
                  onChange={(active) =>
                    void send("PATCH", {
                      type: "validationRule.activate",
                      ruleId: rule.id,
                      active,
                    })
                  }
                />
              </td>
              <td className="px-4 py-3">
                <RuleActions
                  name={name}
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
          );
        })}
      </RuleTable>
      {editing ? (
        <ValidationRuleDialog
          module={module}
          data={data}
          rule={editing === "new" ? undefined : editing}
          busy={busy}
          alert={alert}
          onSave={async (rule) => {
            const ruleId = editing === "new" ? undefined : editing.id;
            const saved = await send(ruleId ? "PATCH" : "POST", {
              type: "validationRule.save",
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
          name={label(deleting.field)}
          busy={busy}
          onClose={() => setDeleting(null)}
          onDelete={async () => {
            await send("DELETE", { type: "validationRule.delete", ruleId: deleting.id });
            setDeleting(null);
          }}
        />
      ) : null}
    </ModuleFrame>
  );
}

type RuleInput = Pick<
  ValidationRuleDefinition,
  "field" | "criteria" | "message" | "executesOn" | "active"
>;

function ValidationRuleDialog({
  module,
  data,
  rule,
  busy,
  alert,
  onSave,
  onClose,
}: {
  module: string;
  data: RulesPageData;
  rule: ValidationRuleDefinition | undefined;
  busy: boolean;
  alert: React.ReactNode;
  onSave: (rule: RuleInput) => void;
  onClose: () => void;
}) {
  const text = useRuleText();
  const { timeZone } = useFormat();
  const { label, fields, id } = useRuleFields(module, data);
  const [field, setField] = useState(rule?.field ?? "");
  const [draft, setDraft] = useState<CriteriaDraft | null>(() =>
    rule ? draftFromCriteria(rule.criteria, timeZone) : EMPTY_CRITERIA,
  );
  const [message, setMessage] = useState(rule?.message ?? "");
  const [executesOn, setExecutesOn] = useState<RuleOccasion>(rule?.executesOn ?? "create_edit");
  const usable = fields.filter((candidate) => comparatorsFor(candidate).length > 0);
  // Conditions nested deeper than the editor shows come from the API and stay as they are.
  const criteria = draft ? criteriaFromDraft(draft) : rule?.criteria;
  const complete =
    Boolean(field && message.trim() && criteria) && (!draft || isDraftComplete(draft, usable));

  function chooseField(next: string) {
    setField(next);
    const definition = usable.find((candidate) => candidate.apiName === next);
    // The condition usually starts with the field the rule is about.
    if (definition && draft?.rows.every((row) => !row.field))
      setDraft({
        ...EMPTY_CRITERIA,
        rows: [
          {
            ...newRow(EMPTY_CRITERIA),
            field: next,
            comparator: comparatorsFor(definition)[0] ?? "equal",
          },
        ],
      });
  }

  return (
    <RuleDialog
      title={text(rule ? "editValidation" : "newValidation")}
      busy={busy}
      complete={complete}
      alert={alert}
      onClose={onClose}
      onSave={() => {
        if (criteria)
          onSave({
            field: id(field),
            criteria: renameCriteria(criteria, id),
            message: message.trim(),
            executesOn,
            active: rule?.active ?? true,
          });
      }}
    >
      <FieldChoice
        label={text("messageField")}
        value={field}
        options={usable
          .filter(({ apiName, readOnly }) => !readOnly || apiName === rule?.field)
          .map(({ apiName }) => ({ id: apiName, label: label(apiName) }))}
        onChange={chooseField}
      />
      <fieldset className="space-y-3">
        <legend className="text-sm text-text-muted">{text("refuseWhen")}</legend>
        {draft ? (
          <CriteriaEditor
            module={module}
            fields={usable}
            users={data.users}
            draft={draft}
            onChange={setDraft}
            maxRows={MAX_CONDITIONS}
          />
        ) : (
          <p className="text-sm text-text">{text("nested")}</p>
        )}
      </fieldset>
      <label className="flex flex-col gap-1 text-sm text-text-muted">
        <span>{text("message")}</span>
        <textarea
          className={controlClass}
          rows={2}
          maxLength={MAX_MESSAGE}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm text-text-muted">
        <span>{text("executesOn")}</span>
        <select
          className={controlClass}
          value={executesOn}
          onChange={(event) => setExecutesOn(event.target.value as RuleOccasion)}
        >
          {RULE_OCCASIONS.map((occasion) => (
            <option key={occasion} value={occasion}>
              {text(`occasions.${occasion}`)}
            </option>
          ))}
        </select>
      </label>
    </RuleDialog>
  );
}

"use client";

import {
  CANVAS_LIMITS,
  type CanvasRule,
  type CanvasStyle,
  type EditorDefinition,
  isSealedRule,
} from "@crm/core/canvas/model";
import { useState } from "react";
import {
  criteriaFromDraft,
  draftFromCriteria,
  EMPTY_CRITERIA,
  isDraftComplete,
  newRow,
} from "@/components/records/criteria/criteria-draft";
import { CriteriaEditor } from "@/components/records/criteria/criteria-editor";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useUsers } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import type { ModuleFacts } from "../module-facts";
import { Check, Pick, TextBox } from "./controls";
import { StyleEditor } from "./inspector";
import { partLabel } from "./labels";
import type { EditorStore } from "./store";
import { newId, outline } from "./tree";

const freshRule = (definition: EditorDefinition, targets: readonly string[]): CanvasRule => ({
  id: newId(
    Object.fromEntries(
      definition.rules.map((rule) => [rule.id, { id: rule.id, type: "sealed" as const }]),
    ),
  ),
  name: "",
  active: true,
  criteria: { groupOperator: "and", group: [] },
  targets: [...targets],
  effect: { kind: "hide" },
});

/** The rules that show, hide or restyle parts by what a record holds. */
export function RulesPanel({
  store,
  facts,
  definition,
  openRule,
}: {
  store: EditorStore;
  facts: ModuleFacts;
  definition: EditorDefinition;
  openRule?: string;
}) {
  const t = useUiTranslations();
  const { selected } = store.snapshot();
  const [open, setOpen] = useState<CanvasRule | null>(() => {
    const rule = definition.rules.find((item) => item.id === openRule);
    return rule && !isSealedRule(rule) ? rule : null;
  });
  const { rules } = definition;
  const put = (rule: CanvasRule) =>
    store.setRules(
      rules.some((item) => item.id === rule.id)
        ? rules.map((item) => (item.id === rule.id ? rule : item))
        : [...rules, rule],
    );
  return (
    <div className="ce-list ce-rules">
      <p className="ce-hint">{t("canvas.rules.hint")}</p>
      <Button
        variant="secondary"
        size="sm"
        isDisabled={rules.length >= CANVAS_LIMITS.rules}
        onPress={() => setOpen(freshRule(definition, selected ? [selected] : []))}
      >
        {t("canvas.rules.add")}
      </Button>
      <ul>
        {rules.map((rule) => (
          <li key={rule.id}>
            {isSealedRule(rule) ? (
              <span className="ce-hint">{t("canvas.rules.sealed")}</span>
            ) : (
              <>
                <input
                  type="checkbox"
                  aria-label={t("canvas.rules.activeOf", { name: rule.name })}
                  checked={rule.active}
                  onChange={(event) => put({ ...rule, active: event.target.checked })}
                />
                <button type="button" onClick={() => setOpen(rule)}>
                  <strong>{rule.name}</strong>
                  <small>
                    {t(`canvas.rules.effects.${rule.effect.kind}`)} ·{" "}
                    {t("canvas.rules.partCount", { count: rule.targets.length })}
                  </small>
                </button>
              </>
            )}
            <button
              type="button"
              className="ce-icon"
              aria-label={t("canvas.rules.remove", { name: isSealedRule(rule) ? "" : rule.name })}
              onClick={() => store.setRules(rules.filter((item) => item.id !== rule.id))}
            >
              <Icons.close aria-hidden className="size-3" />
            </button>
          </li>
        ))}
      </ul>
      {open ? (
        <RuleDialog
          key={open.id}
          rule={open}
          facts={facts}
          definition={definition}
          onClose={() => setOpen(null)}
          onSave={(rule) => {
            put(rule);
            setOpen(null);
          }}
        />
      ) : null}
    </div>
  );
}

function RuleDialog({
  rule,
  facts,
  definition,
  onClose,
  onSave,
}: {
  rule: CanvasRule;
  facts: ModuleFacts;
  definition: EditorDefinition;
  onClose: () => void;
  onSave: (rule: CanvasRule) => void;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const users = useUsers();
  const { timeZone } = useFormat();
  const [name, setName] = useState(rule.name);
  const [active, setActive] = useState(rule.active);
  const [draft, setDraft] = useState(() =>
    "group" in rule.criteria && !rule.criteria.group.length
      ? { ...EMPTY_CRITERIA, rows: [newRow(EMPTY_CRITERIA)] }
      : (draftFromCriteria(rule.criteria, timeZone) ?? EMPTY_CRITERIA),
  );
  const [targets, setTargets] = useState<ReadonlySet<string>>(new Set(rule.targets));
  const [kind, setKind] = useState(rule.effect.kind);
  const [style, setStyle] = useState<CanvasStyle>(
    rule.effect.kind === "style" ? rule.effect.style : {},
  );
  const [tried, setTried] = useState(false);
  const criteria = isDraftComplete(draft, facts.fields) ? criteriaFromDraft(draft) : null;
  const problem = !name.trim()
    ? t("canvas.rules.needsName")
    : !criteria
      ? t("canvas.rules.needsCondition")
      : !targets.size
        ? t("canvas.rules.needsParts")
        : kind === "style" && !Object.keys(style).length
          ? t("canvas.rules.needsStyle")
          : null;
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(isOpen) => !isOpen && onClose()}
      aria-labelledby="canvas-rule-title"
      panelStyle={{ width: "min(760px, 94vw)" }}
    >
      <div className="ce-dialog canvas-editor-form">
        <h2 id="canvas-rule-title">{t("canvas.rules.title")}</h2>
        <TextBox label={t("canvas.rules.name")} value={name} maxLength={80} onChange={setName} />
        <fieldset>
          <legend>{t("canvas.rules.when")}</legend>
          <CriteriaEditor
            module={facts.module}
            fields={facts.fields}
            users={(users.data ?? []).map((user) => ({ id: user.userId, name: user.name }))}
            draft={draft}
            onChange={setDraft}
            maxRows={25}
          />
        </fieldset>
        <Pick
          label={t("canvas.rules.then")}
          value={kind}
          options={(["show", "hide", "style"] as const).map((id) => ({
            id,
            label: t(`canvas.rules.effects.${id}`),
          }))}
          onChange={setKind}
        />
        <p className="ce-hint">{t(`canvas.rules.explain.${kind}`)}</p>
        <fieldset>
          <legend>{t("canvas.rules.parts")}</legend>
          <div className="ce-targets">
            {outline(definition).map(({ part, depth }) =>
              part.type === "sealed" ? null : (
                <label key={part.id} style={{ paddingInlineStart: (depth - 1) * 16 }}>
                  <input
                    type="checkbox"
                    checked={targets.has(part.id)}
                    onChange={(event) => {
                      const next = new Set(targets);
                      if (event.target.checked) next.add(part.id);
                      else next.delete(part.id);
                      setTargets(next);
                    }}
                  />
                  {partLabel(part, facts, t, language)}
                </label>
              ),
            )}
          </div>
        </fieldset>
        {kind === "style" ? (
          <fieldset className="ce-rule-style">
            <legend>{t("canvas.editor.style")}</legend>
            <StyleEditor style={style} size={false} onChange={(next) => setStyle(next ?? {})} />
          </fieldset>
        ) : null}
        <Check label={t("canvas.rules.active")} checked={active} onChange={setActive} />
        {tried && problem ? (
          <p role="alert" className="text-md text-danger">
            {problem}
          </p>
        ) : null}
        <div className="ce-dialog-end">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button
            onPress={() => {
              setTried(true);
              if (problem || !criteria) return;
              onSave({
                id: rule.id,
                name: name.trim(),
                active,
                criteria,
                targets: [...targets],
                effect: kind === "style" ? { kind, style } : { kind },
              });
            }}
          >
            {t("canvas.rules.apply")}
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}

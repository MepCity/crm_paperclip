"use client";

import type { RuleAction } from "@crm/core/automation/model";
import type { RuleCriteria } from "@crm/core/automation/pattern";
import {
  BUTTON_COLORS,
  WIZARD_ACTIONS,
  WIZARD_LIMITS,
  type WizardButton,
  type WizardScreen,
  wizardFunctionSchema,
} from "@crm/core/wizards/model";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { ActionList } from "@/modules/automation-rules/action-editor";
import { CriteriaRows, withRow } from "@/modules/automation-rules/condition-editor";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import {
  type ActionDraft,
  type ConditionDraft,
  conditionCriteria,
  conditionDraft,
  newKey,
} from "@/modules/automation-rules/draft";
import { ButtonFunction } from "@/modules/custom-actions/button-function";
import { NotYet, ProfileAccess } from "./controls";
import type { WizardChoices } from "./types";

const EXAMPLE = { example: "$" + "{Last_Name}" };
const COLORS = Object.entries(BUTTON_COLORS) as [keyof typeof BUTTON_COLORS, string][];

/** Condition rows that keep what is half entered while the definition around them changes. */
export function Conditions({
  choices,
  known,
  criteria,
  onChange,
}: {
  choices: WizardChoices;
  /** Fields that are answered by then. */
  known: ReadonlySet<string>;
  criteria: RuleCriteria | null;
  onChange: (criteria: RuleCriteria) => void;
}) {
  const [draft, setDraft] = useState<ConditionDraft>(() => {
    const first = conditionDraft(criteria);
    return first.rows.length ? first : withRow(first);
  });
  return (
    <CriteriaRows
      choices={{
        module: choices.module,
        users: choices.users,
        fields: choices.fields.filter(({ apiName }) => known.has(apiName)),
      }}
      draft={draft}
      onChange={(next) => {
        setDraft(next);
        const read = conditionCriteria({ ...next, all: false });
        if (read) onChange(read);
      }}
    />
  );
}

/** Everything about one button of a screen: target, looks, who sees it and what follows. */
export function ButtonPanel({
  button,
  screen,
  screens,
  known,
  choices,
  onChange,
  onRemove,
}: {
  button: WizardButton;
  screen: WizardScreen;
  screens: readonly WizardScreen[];
  known: ReadonlySet<string>;
  choices: WizardChoices;
  onChange: (button: WizardButton) => void;
  onRemove: () => void;
}) {
  const t = useUiTranslations();
  const [actions, setActions] = useState<ActionDraft[]>(() =>
    button.actions.map((action) => ({ key: newKey(), action: action as RuleAction })),
  );
  const { visibility, style, functionCall } = button;
  const custom = button.customActions ?? [];
  const functionData = {
    functions: choices.functions ?? null,
    fields: choices.fields
      .filter(({ apiName, masked }) => known.has(apiName) && !masked)
      .map((field) => ({ ...field, custom: Boolean(field.custom) })),
  };
  const updateCustom = (customActions: WizardButton["customActions"]) =>
    onChange({ ...button, customActions });
  const named = (color: string) => COLORS.some(([, value]) => value === color);
  return (
    <div className="space-y-5">
      <Labeled label={t("wizards.buttonName")}>
        <input
          className={controlClass}
          maxLength={50}
          value={button.name}
          onChange={(event) => onChange({ ...button, name: event.target.value })}
        />
      </Labeled>
      {functionCall ? (
        <ButtonFunction
          module={choices.module}
          place="edit"
          data={functionData}
          call={functionCall}
          onChange={(next) =>
            onChange({ ...button, functionCall: wizardFunctionSchema.parse(next) })
          }
        />
      ) : (
        <>
          <Choice
            label={t("wizards.linkScreen")}
            value={button.link ?? ""}
            options={[
              { id: "", label: t("wizards.nowhere") },
              ...screens
                .filter(({ id }) => id !== screen.id)
                .map(({ id, name }) => ({ id, label: name })),
            ]}
            onChange={(link) =>
              onChange({ ...button, link: link || null, save: link ? false : button.save })
            }
          />
          <label className="flex items-center gap-2 text-md text-text">
            <input
              type="checkbox"
              checked={button.save}
              onChange={(event) =>
                onChange({
                  ...button,
                  save: event.target.checked,
                  link: event.target.checked ? null : button.link,
                })
              }
            />
            {t("wizards.useToSave")}
          </label>
        </>
      )}
      {button.save && (
        <>
          <Choice
            label={t("wizards.summary")}
            value={button.summary}
            options={(["never", "create", "edit", "always"] as const).map((id) => ({
              id,
              label: t(`wizards.summaryModes.${id}`),
            }))}
            onChange={(summary) => onChange({ ...button, summary })}
          />
          <div className="space-y-1">
            <Labeled label={t("wizards.message")}>
              <textarea
                className={controlClass}
                rows={2}
                maxLength={1000}
                value={button.message}
                onChange={(event) => onChange({ ...button, message: event.target.value })}
              />
            </Labeled>
            <p className="text-sm text-text-muted">{t("wizards.messageHint", EXAMPLE)}</p>
          </div>
        </>
      )}
      <section aria-label={t("wizards.visibility")} className="space-y-3">
        <h4 className="font-semibold text-md text-text">{t("wizards.visibility")}</h4>
        <ProfileAccess
          legend={t("wizards.visibleTo")}
          profiles={choices.profiles}
          value={visibility.profiles}
          onChange={(profiles) => onChange({ ...button, visibility: { ...visibility, profiles } })}
        />
        <Choice
          label={t("wizards.showMode")}
          value={visibility.mode}
          options={(["show", "hide", "disable"] as const).map((id) => ({
            id,
            label: t(`wizards.showModes.${id}`),
          }))}
          onChange={(mode) =>
            onChange({
              ...button,
              visibility: {
                ...visibility,
                mode,
                criteria: mode === "show" ? null : visibility.criteria,
              },
            })
          }
        />
        {visibility.mode !== "show" && (
          <Conditions
            choices={choices}
            known={known}
            criteria={visibility.criteria as RuleCriteria | null}
            onChange={(criteria) =>
              onChange({
                ...button,
                visibility: {
                  ...visibility,
                  criteria: criteria as WizardButton["visibility"]["criteria"],
                },
              })
            }
          />
        )}
      </section>
      <section aria-label={t("wizards.style")} className="space-y-3">
        <h4 className="font-semibold text-md text-text">{t("wizards.style")}</h4>
        <Choice
          label={t("wizards.shape")}
          value={style.shape}
          options={(["normal", "curved", "round"] as const).map((id) => ({
            id,
            label: t(`wizards.shapes.${id}`),
          }))}
          onChange={(shape) => onChange({ ...button, style: { ...style, shape } })}
        />
        <Choice
          label={t("wizards.color")}
          value={named(style.color) ? style.color : "custom"}
          options={[
            ...COLORS.map(([name, id]) => ({
              id: id as string,
              label: t(`wizards.colors.${name}`),
            })),
            { id: "custom", label: t("wizards.customColor") },
          ]}
          onChange={(color) =>
            onChange({
              ...button,
              style: { ...style, color: color === "custom" ? "#4b3fa8" : color },
            })
          }
        />
        {!named(style.color) && (
          <Labeled label={t("wizards.customColor")}>
            <input
              type="color"
              value={style.color}
              onChange={(event) =>
                onChange({ ...button, style: { ...style, color: event.target.value } })
              }
            />
          </Labeled>
        )}
      </section>
      {!functionCall &&
        (button.save || actions.length > 0 ? (
          <ActionList
            label={t("wizards.afterSave")}
            actions={actions}
            // Only mail and webhooks are offered; those choices need nothing more.
            choices={{ ...choices, functions: undefined, assignmentRules: [], taskFields: [] }}
            deleting={false}
            only={WIZARD_ACTIONS}
            onChange={(next) => {
              setActions(next);
              onChange({
                ...button,
                actions: next.map(({ action }) => action) as WizardButton["actions"],
              });
            }}
          />
        ) : (
          <NotYet label={t("wizards.afterSave")} note={t("wizards.linkActionsNote")} />
        ))}
      {button.save && (choices.functions || custom.length > 0) && (
        <fieldset className="space-y-3">
          <legend className="font-semibold text-md text-text">{t("wizards.customActions")}</legend>
          {custom.map((call, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: these rows are kept in insertion order
            <div key={index} className="space-y-2">
              <ButtonFunction
                module={choices.module}
                place="edit"
                data={functionData}
                call={call}
                onChange={(next) =>
                  updateCustom(custom.with(index, wizardFunctionSchema.parse(next)))
                }
              />
              {choices.functions && (
                <Button
                  variant="ghost"
                  size="sm"
                  onPress={() => updateCustom(custom.toSpliced(index, 1))}
                >
                  {t("wizards.removeAction")}
                </Button>
              )}
            </div>
          ))}
          {Boolean(choices.functions?.length) && (
            <Button
              variant="secondary"
              size="sm"
              isDisabled={custom.length + actions.length >= WIZARD_LIMITS.functions}
              onPress={() => updateCustom([...custom, { functionId: null, functionArguments: [] }])}
            >
              {t("wizards.addCustomAction")}
            </Button>
          )}
        </fieldset>
      )}
      <Button variant="danger" size="sm" onPress={onRemove}>
        {t("wizards.removeButton")}
      </Button>
    </div>
  );
}

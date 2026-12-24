"use client";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup } from "@/components/ui/radio-group";
import { Select, SelectItem } from "@/components/ui/select";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import type { ImportMode, ImportPreview } from "./types";

const NO_RULE = "none";
const NO_CHECK = "$none";

export interface RecordHandlingStepProps {
  moduleLabel: string;
  preview: ImportPreview;
  mode: ImportMode;
  matchField: string;
  /** What makes a new row a repeated one; null when nothing is looked for. */
  skipField: string | null;
  automation: boolean;
  ignoreEmptyOnUpdate: boolean;
  onModeChange(mode: ImportMode): void;
  onMatchFieldChange(field: string): void;
  onSkipFieldChange(field: string | null): void;
  onAutomationChange(value: boolean): void;
  onIgnoreEmptyChange(value: boolean): void;
  assignmentRuleId?: string;
  onAssignmentRuleChange?(id: string | undefined): void;
}

export function RecordHandlingStep(props: RecordHandlingStepProps) {
  const { moduleLabel, preview, mode, matchField, ignoreEmptyOnUpdate } = props;
  const t = useUiTranslations();
  const language = useUiLanguage();
  const noun = moduleLabel.toLocaleLowerCase(language === "tr" ? "tr-TR" : "en-US");
  return (
    <div className="flex flex-col gap-6">
      <RadioGroup
        name="import-mode"
        label={t("records.transfer.handlingQuestion")}
        value={mode}
        onChange={(value) => props.onModeChange(value as ImportMode)}
        options={[
          { value: "add", label: t("records.transfer.handlingAdd", { module: noun }) },
          { value: "update", label: t("records.transfer.handlingUpdate", { module: noun }) },
          { value: "both", label: t("records.transfer.handlingBoth") },
        ]}
      />
      {mode !== "add" ? (
        <>
          <Select
            label={t("records.transfer.findBy")}
            items={preview.matchFields.map((f) => ({ id: f.field, name: f.label }))}
            selectedKey={matchField}
            onSelectionChange={(key) => props.onMatchFieldChange(String(key))}
          >
            {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
          </Select>
          <Checkbox
            label={t("records.transfer.ignoreEmpty")}
            isSelected={ignoreEmptyOnUpdate}
            onChange={props.onIgnoreEmptyChange}
          />
        </>
      ) : (
        <Select
          label={t("records.transfer.skipBy")}
          items={[
            ...preview.matchFields.map((f) => ({ id: f.field, name: f.label })),
            { id: NO_CHECK, name: t("records.transfer.skipNone") },
          ]}
          selectedKey={props.skipField ?? NO_CHECK}
          onSelectionChange={(key) =>
            props.onSkipFieldChange(key === NO_CHECK ? null : String(key))
          }
        >
          {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
        </Select>
      )}
      {mode !== "update" && preview.assignmentRules?.length ? (
        <Select
          label={t("automation.importLabel")}
          items={[{ id: NO_RULE, name: t("automation.importNone") }, ...preview.assignmentRules]}
          selectedKey={props.assignmentRuleId ?? NO_RULE}
          onSelectionChange={(key) =>
            props.onAssignmentRuleChange?.(key === NO_RULE ? undefined : String(key))
          }
        >
          {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
        </Select>
      ) : null}
      <Checkbox
        label={t("records.transfer.automation")}
        isSelected={props.automation}
        onChange={props.onAutomationChange}
      />
    </div>
  );
}

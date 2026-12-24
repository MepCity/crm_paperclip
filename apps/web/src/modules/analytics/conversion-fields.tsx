"use client";

import {
  type DashboardConversion,
  type DashboardConversionLink,
  type DashboardConversionStage,
  MAX_CONVERSION_STAGES,
} from "@crm/core/dashboards/types";
import type { ReportRelationOption } from "@crm/core/definitions/report-relations";
import type { Criteria } from "@crm/core/records";
import { compareText } from "@crm/core/text";
import { useEffect, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { FormRow } from "./chart-fields";
import { CriteriaPart, isUsableCriteria, type PartProps, useModuleFields } from "./form-parts";
import type { DashboardActions } from "./port";

const MAX_LINKS = 3;
export const newConversion = (): DashboardConversion => ({
  first: "",
  stages: [{ name: "", path: [], criteria: null }],
});
/** Every stage has a name of its own and leads somewhere. */
export const isConversionReady = ({ first, stages }: DashboardConversion) =>
  first.trim() !== "" && stages.every(({ name, path }) => name.trim() !== "" && path.length > 0);

const linkOf = ({ type, module, link }: ReportRelationOption): DashboardConversionLink => ({
  module,
  field: link,
  direction: type === "parent" ? "to" : "from",
});
const linkKey = ({ direction, module, field }: DashboardConversionLink) =>
  `${direction} ${module} ${field}`;

/** The modules one step further on, by the lookups between them. */
function LinkChoice({
  from,
  value,
  label,
  actions,
  onChange,
}: {
  from: string;
  value: DashboardConversionLink | undefined;
  label: string;
  actions: Pick<DashboardActions, "links">;
  onChange(link: DashboardConversionLink | null): void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [loaded, setLoaded] = useState<{
    from: string;
    options: readonly ReportRelationOption[];
  } | null>(null);
  const { links } = actions;
  useEffect(() => {
    let active = true;
    links(from)
      .then((result) => active && setLoaded({ from, options: result.ok ? result.value : [] }))
      .catch(() => active && setLoaded({ from, options: [] }));
    return () => {
      active = false;
    };
  }, [from, links]);
  const options = (loaded?.from === from ? loaded.options : [])
    .filter(({ type }) => type !== "subform")
    .map((option) => ({
      link: linkOf(option),
      // Two lookups may lead to the same module, so the field is named as well.
      text: `${display.getModulePlural(option.module)} (${display.getFieldLabel(
        option.type === "parent" ? from : option.module,
        option.linkField,
      )})`,
    }))
    .sort((a, b) => compareText(a.text, b.text));
  return (
    <select
      className={controlClass}
      aria-label={label}
      disabled={loaded?.from !== from}
      value={value ? linkKey(value) : ""}
      onChange={(event) =>
        onChange(options.find(({ link }) => linkKey(link) === event.target.value)?.link ?? null)
      }
    >
      <option value="">{t("dashboards.conversion.chooseModule")}</option>
      {options.map(({ link, text }) => (
        <option key={linkKey(link)} value={linkKey(link)}>
          {text}
        </option>
      ))}
    </select>
  );
}

function StageFields({
  base,
  stage,
  count,
  actions,
  onChange,
  onIncomplete,
  onRemove,
}: {
  base: string;
  stage: DashboardConversionStage;
  /** Its place, counted from one. */
  count: number;
  actions: Pick<DashboardActions, "fields" | "links">;
  onChange(stage: DashboardConversionStage): void;
  onIncomplete(incomplete: boolean): void;
  onRemove: (() => void) | null;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  const { path } = stage;
  const last = path.at(-1)?.module ?? "";
  const { fields, users } = useModuleFields(actions, last);
  const title = t("dashboards.conversion.stage", { count });
  const setLink = (at: number, link: DashboardConversionLink | null) => {
    onIncomplete(false);
    onChange({
      ...stage,
      path: [...path.slice(0, at), ...(link ? [link] : [])],
      criteria: null,
    });
  };
  const steps = path.length < MAX_LINKS ? [...path, undefined] : path;
  return (
    <fieldset className="space-y-3 rounded border border-border p-4">
      <legend className="px-1 font-semibold">{title}</legend>
      <FormRow label={t("dashboards.conversion.stageName", { count })}>
        <div className="w-full">
          <TextField
            label={t("dashboards.conversion.stageName", { count })}
            hideLabel
            maxLength={255}
            value={stage.name}
            onChange={(name) => onChange({ ...stage, name })}
          />
        </div>
      </FormRow>
      <FormRow label={t("dashboards.form.stageOf")}>
        <span>{display.getModulePlural(base)}</span>
      </FormRow>
      {steps.map((link, index) => (
        <FormRow
          // biome-ignore lint/suspicious/noArrayIndexKey: a step is its place in the chain.
          key={index}
          label={t(
            index === 0 ? "dashboards.conversion.convertedTo" : "dashboards.conversion.including",
          )}
        >
          <LinkChoice
            from={path[index - 1]?.module ?? base}
            value={link}
            label={`${title}: ${t(
              index === 0 ? "dashboards.conversion.convertedTo" : "dashboards.conversion.including",
            )}${index > 1 ? ` ${index}` : ""}`}
            actions={actions}
            onChange={(next) => setLink(index, next)}
          />
        </FormRow>
      ))}
      <p className="text-sm text-text-muted">
        {t("dashboards.conversion.hint", { count: count - 1 })}
      </p>
      {last && fields.length > 0 && (
        <CriteriaPart
          key={last + path.length}
          name={title}
          module={last}
          fields={fields}
          users={users}
          criteria={stage.criteria}
          onChange={(criteria: Criteria | null, ready) => {
            onIncomplete(!ready || !isUsableCriteria(criteria, fields, format.timeZone));
            if (ready) onChange({ ...stage, criteria });
          }}
        />
      )}
      {onRemove && (
        <Button variant="ghost" size="compact" onPress={onRemove}>
          {t("dashboards.conversion.removeStage", { count })}
        </Button>
      )}
    </fieldset>
  );
}

/** The stages of a funnel over several modules. */
export function ConversionFields({
  draft,
  actions,
  children,
  onChange,
  onIncomplete,
}: Pick<PartProps, "draft" | "onChange" | "onIncomplete"> & {
  actions: Pick<DashboardActions, "fields" | "links">;
  /** Period and conditions of the first stage. */
  children: React.ReactNode;
}) {
  const t = useUiTranslations();
  /** Stages have no name of their own to tell them apart while somebody removes one. */
  const [keys, setKeys] = useState(() => (draft.conversion?.stages ?? []).map((_, at) => at));
  const { conversion, module } = draft;
  if (!conversion) return null;
  const { first, stages } = conversion;
  const setStages = (next: readonly DashboardConversionStage[]) =>
    onChange({ conversion: { first, stages: next } });
  const name = t("dashboards.conversion.stageName", { count: 1 });
  return (
    <>
      <fieldset className="space-y-3 rounded border border-border p-4">
        <legend className="px-1 font-semibold">
          {t("dashboards.conversion.stage", { count: 1 })}
        </legend>
        <FormRow label={name}>
          <div className="w-full">
            <TextField
              label={name}
              hideLabel
              maxLength={255}
              value={first}
              onChange={(value) => onChange({ conversion: { first: value, stages } })}
            />
          </div>
        </FormRow>
        {children}
      </fieldset>
      {module &&
        stages.map((stage, index) => (
          <StageFields
            key={keys[index]}
            base={module}
            stage={stage}
            count={index + 2}
            actions={actions}
            onChange={(next) => setStages(stages.map((item, at) => (at === index ? next : item)))}
            onIncomplete={(incomplete) => onIncomplete(`stage ${keys[index]}`, incomplete)}
            onRemove={
              stages.length > 1
                ? () => {
                    onIncomplete(`stage ${keys[index]}`, false);
                    setKeys(keys.filter((_, at) => at !== index));
                    setStages(stages.filter((_, at) => at !== index));
                  }
                : null
            }
          />
        ))}
      {module && stages.length < MAX_CONVERSION_STAGES - 1 && (
        <Button
          variant="ghost"
          size="compact"
          onPress={() => {
            setKeys([...keys, Math.max(...keys) + 1]);
            setStages([...stages, { name: "", path: [], criteria: null }]);
          }}
        >
          + {t("dashboards.conversion.addStage")}
        </Button>
      )}
    </>
  );
}

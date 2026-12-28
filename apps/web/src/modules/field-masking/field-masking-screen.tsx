"use client";

import type { MaskableField, MaskableModule } from "@crm/core/masking";
import {
  type ExitRule,
  exitRules,
  MASK_EXITS,
  MASKING_LIMITS,
  type MaskExit,
  type MaskingInput,
  type MaskingSettings,
  type MaskRule,
  type MaskStyle,
  maskValue,
  stylesOf,
} from "@crm/core/masking/model";
import type { FieldDefinition } from "@crm/core/records";
import { compareText } from "@crm/core/text";
import { useId, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { MultiSelect } from "@/components/ui/multi-select";
import { StatusSwitch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { accessName } from "@/i18n/access-names";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { ModuleSubtabIntro } from "@/modules/settings-modules/module-subtab-intro";
import { ModuleTabs } from "@/modules/settings-modules/module-tabs";
import { type MaskingAnswer, type MaskingProblem, saveFieldMasking } from "./actions";

type Rules = Readonly<Record<string, MaskRule>>;

const SAMPLES: Readonly<Record<string, string>> = {
  text: "Example text",
  email: "person@example.com",
  phone: "+90 555 000 00 00",
};
const START_COUNT = 6;
/** Copies of a value that a mask does not reach; they are named so that nobody is surprised. */
const OPEN_ENDS = ["automation", "mail", "files", "unique", "criteria", "subforms"] as const;

const ruleOf = ({ style, count, profiles }: MaskRule): MaskRule => ({ style, count, profiles });
const inputOf = ({ enabled, fields, exits, templates }: MaskingSettings): MaskingInput => ({
  enabled,
  exits,
  templates,
  fields: Object.fromEntries(
    Object.entries(fields).map(([module, rules]) => [
      module,
      Object.fromEntries(Object.entries(rules).map(([name, rule]) => [name, ruleOf(rule)])),
    ]),
  ),
});

/** Which fields carry a mask, who may lift it, and what leaves the application in its place. */
export function FieldMaskingScreen({
  orgSlug,
  initial,
  modules,
  profiles,
}: {
  orgSlug: string;
  initial: MaskingSettings;
  modules: readonly MaskableModule[];
  profiles: readonly { id: string; name: string }[];
}) {
  const t = useUiTranslations();
  const text = (key: string, values?: MessageValues) =>
    t(`settings.fieldMasking.${key}` as MessageKey, values);
  const display = useMetadataDisplayAdapter();
  const [stored, setStored] = useState(initial);
  const [draft, setDraft] = useState(() => inputOf(initial));
  const [module, setModule] = useState(
    () =>
      modules.find((entry) => Object.keys(initial.fields[entry.module] ?? {}).length)?.module ??
      modules.find((entry) => entry.module === "Leads")?.module ??
      modules[0]?.module ??
      "",
  );
  const [pending, setPending] = useState(false);
  const [answer, setAnswer] = useState<MaskingAnswer | null>(null);
  const changed = JSON.stringify(draft) !== JSON.stringify(inputOf(stored));
  const byModule = new Map(modules.map((entry) => [entry.module, entry]));
  const chosen = byModule.get(module);
  const rules: Rules = draft.fields[module] ?? {};
  const moduleOptions = modules
    .map((entry) => ({
      name: entry.module,
      shown: display.getModulePlural(entry.module),
      count: Object.keys(draft.fields[entry.module] ?? {}).length,
    }))
    .sort((a, b) => compareText(a.shown, b.shown));
  const profileOptions = profiles.map(({ id, name }) => ({ id, label: accessName(name, t) }));
  const moduleName = (name: string) => display.getModulePlural(name);
  const fieldName = (owner: string, name: string) => {
    const field =
      byModule.get(owner)?.fields.find(({ apiName }) => apiName === name) ??
      // The target of a conversion may be a field that cannot be masked.
      modules.flatMap(({ copies }) => copies).find((c) => c.module === owner && c.to === name);
    return display.getFieldLabel(owner, {
      label: name,
      ...field,
      apiName: name,
    } as unknown as FieldDefinition);
  };
  /** The sentence of a refusal with the names of modules and fields that people read. */
  const problemText = (owner: string, { text: sentence, key, values }: MaskingProblem) => {
    const field = String(values?.field ?? "");
    if ((key === "maskingCopy" || key === "maskingCopyRegistration") && values)
      return t(`serverErrors.messages.${key}`, {
        module: moduleName(String(values.module)),
        field: fieldName(String(values.module), field),
      });
    if (key === "maskingRule" && field)
      return t("serverErrors.messages.maskingRule", {
        uses: display.getFieldLabel(owner, {
          apiName: field,
          label: String(values?.uses),
          custom: values?.custom === 1,
        }),
      });
    return sentence;
  };

  const change = (next: Partial<MaskingInput>) => {
    setDraft((before) => ({ ...before, ...next }));
    setAnswer(null);
  };
  const changeRules = (next: Rules) => {
    const { [module]: _, ...others } = draft.fields;
    change({ fields: Object.keys(next).length ? { ...others, [module]: next } : others });
  };
  /** Fields a conversion copies this one to that are not masked for the same people. */
  const openCopies = (name: string, rule: MaskRule) =>
    (chosen?.copies ?? []).filter(({ from, module: other, to }) => {
      const own = draft.fields[other]?.[to];
      const seen = new Set(rule.profiles);
      return from === name && !own?.profiles.every((id) => seen.has(id));
    });
  const maskCopies = (name: string, rule: MaskRule) => {
    const fields: Record<string, Rules> = { ...draft.fields };
    for (const { module: other, to } of openCopies(name, rule)) {
      const type = byModule.get(other)?.fields.find(({ apiName }) => apiName === to)?.type;
      const fits = type && stylesOf(type).includes(rule.style);
      fields[other] = {
        ...fields[other],
        [to]: fits ? rule : { ...rule, style: "full", count: null },
      };
    }
    change({ fields });
  };
  const save = async () => {
    setPending(true);
    const outcome = await saveFieldMasking(orgSlug, draft, stored.revision).catch(
      (): MaskingAnswer => ({ ok: false, message: null, fields: {} }),
    );
    setPending(false);
    setAnswer(outcome);
    if (!outcome.ok) return;
    setStored(outcome.settings);
    setDraft(inputOf(outcome.settings));
  };

  const free = (chosen?.fields ?? [])
    .filter(({ apiName }) => !Object.hasOwn(rules, apiName))
    .map((field) => ({ ...field, shown: fieldName(module, field.apiName) }))
    .sort((a, b) => compareText(a.shown, b.shown));
  const full = Object.keys(rules).length >= MASKING_LIMITS.fieldsPerModule;
  const problems = answer?.ok === false ? answer : null;

  return (
    <section
      aria-label={text("title")}
      className="field-masking-settings flex min-h-0 flex-1 flex-col [&>:is(nav,header)]:shrink-0 [--size-switch-width:var(--size-masking-switch-width)] [--size-switch-height:var(--size-masking-switch-height)]"
    >
      <ModuleTabs orgSlug={orgSlug} current="field-masking" />
      <ModuleSubtabIntro
        title={text("title")}
        description={text("intro")}
        action={
          <StatusSwitch
            aria-label={text("title")}
            isSelected={draft.enabled}
            onClick={() => change({ enabled: !draft.enabled })}
          />
        }
      />
      {draft.enabled && (
        <div className="min-h-0 flex-1 space-y-6 pb-(--space-module-subtab-controls) md:overflow-y-auto">
          <div className="space-y-3">
            <h3 className="font-semibold text-text">{text("fields")}</h3>
            <div className="flex flex-wrap items-end gap-4">
              <label className="block text-sm text-text">
                {text("module")}
                <select
                  aria-label={text("module")}
                  className={`mt-1 block w-64 ${controlClass}`}
                  value={module}
                  onChange={(event) => setModule(event.target.value)}
                >
                  {moduleOptions.map(({ name, shown, count }) => (
                    <option key={name} value={name}>
                      {count ? `${shown} (${count})` : shown}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm text-text">
                {text("add")}
                <select
                  aria-label={text("add")}
                  className={`mt-1 block w-64 ${controlClass}`}
                  value=""
                  disabled={full}
                  onChange={(event) =>
                    changeRules({
                      ...rules,
                      [event.target.value]: { style: "full", count: null, profiles: [] },
                    })
                  }
                >
                  <option value="">{text("choose")}</option>
                  {free.map((field) => (
                    <option key={field.apiName} value={field.apiName}>
                      {field.shown}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="text-sm text-text-muted">
              {text("limit", { max: MASKING_LIMITS.fieldsPerModule })}
            </p>
            <Table>
              <TableHeader>
                <TableRow>
                  {["field", "mask", "example", "profiles", "actions"].map((column) => (
                    <TableHead key={column}>{text(column)}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody columnCount={5} emptyMessage={text("empty")}>
                {Object.entries(rules).map(([name, rule]) => (
                  <MaskRow
                    key={`${module}.${name}`}
                    label={fieldName(module, name)}
                    field={chosen?.fields.find(({ apiName }) => apiName === name)}
                    rule={rule}
                    profiles={profileOptions}
                    approved={module === "Deal_Registrations"}
                    copies={(chosen?.copies ?? [])
                      .filter(({ from }) => from === name)
                      .map(
                        (copy) => `${moduleName(copy.module)}: ${fieldName(copy.module, copy.to)}`,
                      )}
                    onMaskCopies={
                      openCopies(name, rule).length ? () => maskCopies(name, rule) : null
                    }
                    problems={(problems?.fields[`${module}.${name}`] ?? []).map((problem) =>
                      problemText(module, problem),
                    )}
                    onChange={(next) => changeRules({ ...rules, [name]: next })}
                    onRemove={() => {
                      const { [name]: _, ...others } = rules;
                      changeRules(others);
                    }}
                  />
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="space-y-3">
            <h3 className="font-semibold text-text">{text("exits")}</h3>
            <p className="max-w-3xl text-sm text-text-muted">{text("exitsIntro")}</p>
            <div className="grid gap-4 lg:grid-cols-3">
              {MASK_EXITS.map((exit) => (
                <ExitChoice
                  key={exit}
                  exit={exit}
                  value={draft.exits[exit]}
                  onChange={(rule) =>
                    change({ exits: { ...draft.exits, [exit]: rule } as MaskingInput["exits"] })
                  }
                />
              ))}
            </div>
            <Checkbox
              label={text("templates")}
              isSelected={draft.templates}
              onChange={(templates) => change({ templates })}
            />
            <p className="max-w-3xl text-sm text-text-muted">{text("templatesHint")}</p>
          </div>

          <div className="space-y-2 rounded-md border border-border p-4">
            <h3 className="font-semibold text-text">{text("openEnds.title")}</h3>
            <ul className="max-w-3xl list-disc space-y-1 ps-5 text-sm text-text-muted">
              {OPEN_ENDS.map((end) => (
                <li key={end}>{text(`openEnds.${end}`)}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <footer className="-mx-(--size-settings-content-inset) mt-auto -mb-(--size-settings-page-inset) shrink-0 space-y-3 border-t border-border bg-surface px-(--size-settings-content-inset) py-4">
        {problems ? (
          <div role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
            {Object.keys(problems.fields).length
              ? Object.entries(problems.fields).map(([place, lines]) => {
                  const [owner = "", ...rest] = place.split(".");
                  const field = rest.join(".");
                  return (
                    <p key={place}>
                      {moduleName(owner)}
                      {field ? `, ${fieldName(owner, field)}` : ""}:{" "}
                      {lines.map((line) => problemText(owner, line)).join(" ")}
                    </p>
                  );
                })
              : (problems.message ?? t("common.error"))}
          </div>
        ) : null}
        {answer?.ok && !changed ? (
          <p role="status" className="text-sm text-success">
            {text("saved")}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Button isDisabled={!changed} isPending={pending} onPress={() => void save()}>
            {t("common.actions.save")}
          </Button>
          <Button
            variant="secondary"
            isDisabled={!changed || pending}
            onPress={() => {
              setDraft(inputOf(stored));
              setAnswer(null);
            }}
          >
            {text("undo")}
          </Button>
        </div>
      </footer>
    </section>
  );
}

function MaskRow({
  label,
  field,
  rule,
  profiles,
  approved,
  copies,
  onMaskCopies,
  problems,
  onChange,
  onRemove,
}: {
  label: string;
  field: MaskableField | undefined;
  rule: MaskRule;
  profiles: readonly { id: string; label: string }[];
  /** Copied when a registration is approved and not by a conversion. */
  approved: boolean;
  copies: readonly string[];
  /** Null when the copies are masked for the same people already. */
  onMaskCopies: (() => void) | null;
  problems: readonly string[];
  onChange: (rule: MaskRule) => void;
  onRemove: () => void;
}) {
  const t = useUiTranslations();
  const text = (key: string, values?: MessageValues) =>
    t(`settings.fieldMasking.${key}` as MessageKey, values);
  const type = field?.type ?? "text";
  const styles = stylesOf(type);
  const counted = rule.style === "first" || rule.style === "last";
  const changeStyle = (style: MaskStyle) =>
    onChange({
      ...rule,
      style,
      count: style === "first" || style === "last" ? (rule.count ?? START_COUNT) : null,
    });
  return (
    <TableRow>
      <TableCell>
        {label}
        {copies.length ? (
          <span className="block text-sm text-text-muted">
            {text(approved ? "copiesRegistration" : "copies", { fields: copies.join(", ") })}
            {onMaskCopies ? (
              <Button
                variant="ghost"
                size="sm"
                aria-label={text("maskCopiesOf", { field: label })}
                onPress={onMaskCopies}
              >
                {text("maskCopies")}
              </Button>
            ) : null}
          </span>
        ) : null}
        {problems.map((problem) => (
          <span key={problem} className="block text-sm text-danger">
            {problem}
          </span>
        ))}
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-2">
          <select
            aria-label={text("maskOf", { field: label })}
            className={controlClass}
            value={rule.style}
            onChange={(event) => changeStyle(event.target.value as MaskStyle)}
          >
            {styles.map((style) => (
              <option key={style} value={style}>
                {text(`styles.${style}`)}
              </option>
            ))}
          </select>
          {counted ? (
            <input
              type="number"
              min={3}
              max={MASKING_LIMITS.characters}
              aria-label={text("countOf", { field: label })}
              className={`w-20 ${controlClass}`}
              value={rule.count ?? ""}
              onChange={(event) =>
                onChange({
                  ...rule,
                  count: event.target.value === "" ? null : Math.trunc(Number(event.target.value)),
                })
              }
            />
          ) : null}
        </div>
      </TableCell>
      <TableCell>
        <code>
          {String(
            maskValue({ type, style: rule.style, count: rule.count }, SAMPLES[type] ?? "0") ?? "",
          )}
        </code>
      </TableCell>
      <TableCell>
        <MultiSelect
          label={text("profilesOf", { field: label })}
          placeholder={text("nobody")}
          options={profiles}
          value={rule.profiles}
          onChange={(chosen) => onChange({ ...rule, profiles: chosen })}
        />
      </TableCell>
      <TableCell>
        <Button
          variant="ghost"
          size="sm"
          aria-label={text("removeOf", { field: label })}
          onPress={onRemove}
        >
          {text("remove")}
        </Button>
      </TableCell>
    </TableRow>
  );
}

function ExitChoice({
  exit,
  value,
  onChange,
}: {
  exit: MaskExit;
  value: ExitRule;
  onChange: (rule: ExitRule) => void;
}) {
  const t = useUiTranslations();
  const text = (key: string) => t(`settings.fieldMasking.${key}` as MessageKey);
  const hint = useId();
  return (
    <div>
      <label className="block text-sm font-semibold text-text">
        {text(`exit.${exit}`)}
        <select
          aria-label={text(`exit.${exit}`)}
          className={`mt-1 block w-full ${controlClass}`}
          value={value}
          aria-describedby={hint}
          onChange={(event) => onChange(event.target.value as ExitRule)}
        >
          {exitRules(exit).map((rule) => (
            <option key={rule} value={rule}>
              {text(`rules.${rule}`)}
            </option>
          ))}
        </select>
      </label>
      <p
        id={hint}
        className={`mt-1 text-sm ${value === "unmasked" ? "text-danger" : "text-text-muted"}`}
      >
        {text(`ruleHints.${value}`)}
      </p>
    </div>
  );
}

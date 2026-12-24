"use client";

import { formatPercent, zonedDay } from "@crm/core/format";
import {
  AB_MAX_VARIANTS,
  AB_MAX_VISITORS,
  AB_UNITS,
  type AbChange,
  type AbDesign,
  type AbEnding,
  type AbTestView,
  abChanges,
  abFixedField,
  revertAbChange,
  type SaveAbTest,
} from "@crm/core/webforms/ab-model";
import { useCallback, useEffect, useId, useState } from "react";
import { useChanged, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DatePicker } from "@/components/ui/date-picker";
import { Icons } from "@/components/ui/icon";
import { NumberField } from "@/components/ui/number-field";
import { RadioGroup } from "@/components/ui/radio-group";
import { Select, SelectItem } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { messageOr } from "@/lib/api/client/message-or";
import { useFormat } from "@/lib/format-context";
import { AbPreview, AbProblem, AbStatusBadge } from "./ab-test-parts";
import { runAbAction, saveAbTest } from "./ab-tests-api";
import { fetchEligibleFields } from "./api";
import type { EligibleField, WebformField, WebformModule } from "./types";
import { WebformStyleFields } from "./webform-style-fields";

type Variant = SaveAbTest["variants"][number];

function draftOf(test: AbTestView): SaveAbTest {
  const { name, samplePercent, startOn, ending, autoLaunch, minConversion, notify } = test;
  return {
    name,
    samplePercent,
    startOn,
    ending,
    autoLaunch,
    minConversion,
    notify,
    originalShare: test.variants.find((one) => one.position === 0)?.share ?? 0,
    variants: test.variants
      .filter((one) => one.position > 0)
      .map(({ name, share, fields, buttonLabel, style }) => ({
        name,
        share,
        fields,
        buttonLabel,
        style,
      })),
  };
}

/** Whole shares that add up to 100; the original gets what is left over. */
function evenly(draft: SaveAbTest): SaveAbTest {
  const share = Math.floor(100 / (draft.variants.length + 1));
  return {
    ...draft,
    originalShare: 100 - share * draft.variants.length,
    variants: draft.variants.map((variant) => ({ ...variant, share })),
  };
}

const whole = (value: number, least: number) => (Number.isFinite(value) ? value : least);

/** The draft of a test: when it runs, who takes part, and what the variants look like. */
export function AbTestEditor({
  orgSlug,
  test,
  onChange,
  onDelete,
}: {
  orgSlug: string;
  test: AbTestView;
  onChange: (test: AbTestView) => void;
  onDelete: () => Promise<void>;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const [draft, setDraft] = useState(() => draftOf(test));
  const [open, setOpen] = useState(0);
  const [eligible, setEligible] = useState<EligibleField[]>([]);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState<"start" | "delete">();
  const [shown, setShown] = useState<{ name: string; design: AbDesign }>();
  const [changed, keep] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);

  useEffect(() => {
    fetchEligibleFields(orgSlug, test.formModule as WebformModule)
      .then(setEligible)
      .catch((cause) => setError(messageOr(cause, t("modules.webforms.abTests.loadFailed"))));
  }, [orgSlug, test.formModule, t]);

  const set = (part: Partial<SaveAbTest>) => {
    setNotice(undefined);
    setDraft((now) => ({ ...now, ...part }));
  };
  const original = test.variants.find((one) => one.position === 0);
  const variant = draft.variants[open];
  const setVariant = useCallback(
    (part: Partial<Variant>) => {
      setNotice(undefined);
      setDraft((now) => ({
        ...now,
        variants: now.variants.map((one, index) => (index === open ? { ...one, ...part } : one)),
      }));
    },
    [open],
  );
  const setVariants = (variants: Variant[], next: number) => {
    set(evenly({ ...draft, variants }));
    setOpen(next);
  };
  const freeName = (numbered: (number: number) => string) => {
    let number = draft.variants.length + 1;
    while (draft.variants.some((one) => one.name === numbered(number))) number += 1;
    return numbered(number);
  };
  const add = (from: AbDesign) => {
    const { fields, buttonLabel, style } = from;
    const name = freeName((number) => t("modules.webforms.abTests.variantName", { number }));
    setVariants(
      [...draft.variants, { name, share: 0, fields, buttonLabel, style }],
      draft.variants.length,
    );
  };

  const work = async (doing: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await doing();
    } catch (cause) {
      setAsked(undefined);
      setError(messageOr(cause, t("modules.webforms.abTests.actionFailed")));
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    const saved = await saveAbTest(orgSlug, test.id, draft);
    const next = draftOf(saved);
    setDraft(next);
    keep(next);
    return saved;
  };
  const total = draft.variants.reduce((sum, one) => sum + one.share, draft.originalShare);
  const { ending } = draft;
  const planned = draft.startOn !== null && draft.startOn > zonedDay(new Date(), format.timeZone);

  return (
    <>
      {unsaved.dialog}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold text-text">{test.name}</h1>
        <AbStatusBadge status={test.status} />
        <span className="text-sm text-text-muted">
          {t("modules.webforms.abTests.ofForm", { form: test.formName })}
        </span>
        <div className="ml-auto flex gap-2">
          <Button variant="ghost" onPress={() => setAsked("delete")}>
            {t("common.actions.delete")}
          </Button>
          <Button
            variant="secondary"
            isDisabled={busy || !changed}
            onPress={() =>
              work(async () => {
                onChange(await save());
                setNotice(t("modules.webforms.abTests.saved"));
              })
            }
          >
            {t("common.actions.save")}
          </Button>
          <Button variant="primary" isDisabled={busy} onPress={() => setAsked("start")}>
            {t(planned ? "modules.webforms.abTests.schedule" : "modules.webforms.abTests.start")}
          </Button>
        </div>
      </div>
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      <AbProblem test={test} />
      <p className="text-sm text-text-muted">{t("modules.webforms.abTests.embedOnly")}</p>

      <section className="flex flex-col gap-4 border-t border-border pt-4">
        <h2 className="text-lg font-semibold text-text">{t("modules.webforms.abTests.setup")}</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <TextField
            label={t("modules.webforms.abTests.name")}
            value={draft.name}
            onChange={(name) => set({ name })}
            maxLength={120}
            isRequired
          />
          <NumberField
            label={t("modules.webforms.abTests.samplePercent")}
            description={t("modules.webforms.abTests.sampleText")}
            value={draft.samplePercent}
            onChange={(value) => set({ samplePercent: whole(value, 1) })}
            minValue={1}
            maxValue={100}
          />
          <DatePicker
            label={t("modules.webforms.abTests.firstDay")}
            description={t("modules.webforms.abTests.firstDayText")}
            value={draft.startOn}
            onChange={(startOn) => set({ startOn })}
          />
          <div className="flex flex-col gap-3">
            <RadioGroup
              label={t("modules.webforms.abTests.end")}
              orientation="horizontal"
              value={ending.kind}
              onChange={(kind) =>
                set({
                  ending:
                    kind === "date"
                      ? { kind, on: zonedDay(Date.now() + 30 * 86_400_000, format.timeZone) }
                      : kind === "visitors"
                        ? { kind, count: 1000 }
                        : { kind: "duration", count: 1, unit: "month" },
                })
              }
              options={(["duration", "date", "visitors"] as const).map((value) => ({
                value,
                label: t(`modules.webforms.abTests.endKinds.${value}`),
              }))}
            />
            <Ending value={ending} onChange={(next) => set({ ending: next })} />
            <p className="text-sm text-text-muted">{t("modules.webforms.abTests.longest")}</p>
          </div>
        </div>
        <Checkbox
          label={t("modules.webforms.abTests.autoLaunch")}
          isSelected={draft.autoLaunch}
          onChange={(autoLaunch) => set({ autoLaunch, minConversion: null })}
        />
        {draft.autoLaunch ? (
          <div className="flex flex-wrap items-end gap-4 pl-6">
            <Checkbox
              label={t("modules.webforms.abTests.minConversion")}
              isSelected={draft.minConversion !== null}
              onChange={(on) => set({ minConversion: on ? 10 : null })}
            />
            {draft.minConversion !== null ? (
              <NumberField
                label={t("modules.webforms.abTests.minConversionRate")}
                value={draft.minConversion}
                onChange={(value) => set({ minConversion: whole(value, 1) })}
                minValue={1}
                maxValue={100}
              />
            ) : null}
          </div>
        ) : null}
        <Checkbox
          label={t("modules.webforms.abTests.notify")}
          isSelected={draft.notify}
          onChange={(notify) => set({ notify })}
        />
      </section>

      <section className="flex flex-col gap-4 border-t border-border pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-lg font-semibold text-text">
            {t("modules.webforms.abTests.variantsAndShares")}
          </h2>
          <Button variant="ghost" size="sm" onPress={() => set(evenly(draft))}>
            {t("modules.webforms.abTests.splitEvenly")}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            isDisabled={!original || draft.variants.length >= AB_MAX_VARIANTS}
            onPress={() => original && add(original)}
          >
            {t("modules.webforms.abTests.addVariant")}
          </Button>
        </div>
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
          <li className="flex flex-wrap items-center gap-3 px-4 py-2">
            <span className="mr-auto text-sm font-semibold text-text">
              {t("modules.webforms.abTests.original")}
            </span>
            {original ? (
              <PreviewButton
                name={t("modules.webforms.abTests.original")}
                onPress={() =>
                  setShown({ name: t("modules.webforms.abTests.original"), design: original })
                }
              />
            ) : null}
            <Share
              name={t("modules.webforms.abTests.original")}
              value={draft.originalShare}
              onChange={(originalShare) => set({ originalShare })}
            />
          </li>
          {draft.variants.map((one, index) => (
            <li
              // Position is the identity of a variant in a draft.
              // biome-ignore lint/suspicious/noArrayIndexKey: names may be equal while typing
              key={index}
              className={`flex flex-wrap items-center gap-3 px-4 py-2 ${index === open ? "bg-surface-hover" : ""}`}
            >
              <button
                type="button"
                aria-pressed={index === open}
                onClick={() => setOpen(index)}
                className="mr-auto text-left text-sm font-semibold text-primary"
              >
                {one.name || t("modules.webforms.abTests.variantName", { number: index + 1 })}
              </button>
              <PreviewButton
                name={one.name}
                onPress={() => setShown({ name: one.name, design: one })}
              />
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("modules.webforms.abTests.cloneOf", { name: one.name })}
                isDisabled={draft.variants.length >= AB_MAX_VARIANTS}
                onPress={() => add(one)}
              >
                {t("modules.webforms.abTests.clone")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("modules.webforms.abTests.deleteNamed", { name: one.name })}
                onPress={() =>
                  setVariants(
                    draft.variants.filter((_, at) => at !== index),
                    Math.max(
                      0,
                      index < open ? open - 1 : Math.min(open, draft.variants.length - 2),
                    ),
                  )
                }
              >
                {t("common.actions.delete")}
              </Button>
              <Share
                name={one.name}
                value={one.share}
                onChange={(share) =>
                  set({
                    variants: draft.variants.map((two, at) =>
                      at === index ? { ...two, share } : two,
                    ),
                  })
                }
              />
            </li>
          ))}
        </ul>
        <p className={`text-sm ${total === 100 ? "text-text-muted" : "text-danger"}`}>
          {t("modules.webforms.abTests.total", {
            total: formatPercent(total / 100, format),
            all: formatPercent(1, format),
          })}
        </p>
        {variant && original ? (
          <VariantEditor
            key={open}
            module={test.formModule}
            original={original}
            variant={variant}
            eligible={eligible}
            onChange={setVariant}
          />
        ) : null}
      </section>

      {asked === "start" ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(isOpen) => !isOpen && setAsked(undefined)}
          title={t("modules.webforms.abTests.ask.start.title")}
          message={t("modules.webforms.abTests.ask.start.text")}
          confirmLabel={t(
            planned ? "modules.webforms.abTests.schedule" : "modules.webforms.abTests.start",
          )}
          cancelLabel={t("common.actions.cancel")}
          busy={busy}
          onConfirm={() =>
            work(async () => {
              if (changed) await save();
              const next = await runAbAction(orgSlug, test.id, "start");
              await unsaved.settle();
              onChange(next);
            })
          }
        />
      ) : null}
      {asked === "delete" ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(isOpen) => !isOpen && setAsked(undefined)}
          tone="danger"
          title={t("modules.webforms.abTests.deleteTitle")}
          message={t("modules.webforms.abTests.deleteMessage", { name: test.name })}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          busy={busy}
          onConfirm={() =>
            work(async () => {
              await unsaved.settle();
              await onDelete();
            })
          }
        />
      ) : null}
      {shown ? (
        <AbPreview
          orgSlug={orgSlug}
          testId={test.id}
          name={shown.name}
          design={shown.design}
          onClose={() => setShown(undefined)}
        />
      ) : null}
    </>
  );
}

function PreviewButton({ name, onPress }: { name: string; onPress: () => void }) {
  const t = useUiTranslations();
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={t("modules.webforms.abTests.previewOf", { name })}
      onPress={onPress}
    >
      {t("modules.webforms.abTests.preview")}
    </Button>
  );
}

function Share({
  name,
  value,
  onChange,
}: {
  name: string;
  value: number;
  onChange: (value: number) => void;
}) {
  const t = useUiTranslations();
  return (
    <div className="flex w-28 items-center gap-1 text-sm text-text-muted">
      <NumberField
        label={t("modules.webforms.abTests.shareOf", { name })}
        hideLabel
        value={value}
        onChange={(next) => onChange(whole(next, 0))}
        minValue={0}
        maxValue={100}
      />
      %
    </div>
  );
}

function Ending({ value, onChange }: { value: AbEnding; onChange: (value: AbEnding) => void }) {
  const t = useUiTranslations();
  if (value.kind === "date")
    return (
      <DatePicker
        label={t("modules.webforms.abTests.lastDay")}
        value={value.on}
        onChange={(on) => on && onChange({ ...value, on })}
      />
    );
  if (value.kind === "visitors")
    return (
      <NumberField
        label={t("modules.webforms.abTests.visitors")}
        value={value.count}
        onChange={(count) => onChange({ ...value, count: whole(count, 1) })}
        minValue={1}
        maxValue={AB_MAX_VISITORS}
      />
    );
  return (
    <div className="flex items-end gap-2">
      <NumberField
        label={t("modules.webforms.abTests.duration")}
        value={value.count}
        onChange={(count) => onChange({ ...value, count: whole(count, 1) })}
        minValue={1}
        maxValue={100}
      />
      <Select
        label={t("modules.webforms.abTests.unit")}
        items={AB_UNITS.map((id) => ({ id }))}
        selectedKey={value.unit}
        onSelectionChange={(unit) =>
          onChange({ ...value, unit: unit as (typeof AB_UNITS)[number] })
        }
      >
        {(item) => (
          <SelectItem id={item.id}>{t(`modules.webforms.abTests.units.${item.id}`)}</SelectItem>
        )}
      </Select>
    </div>
  );
}

function VariantEditor({
  module,
  original,
  variant,
  eligible,
  onChange,
}: {
  module: string;
  original: AbDesign;
  variant: Variant;
  eligible: readonly EligibleField[];
  onChange: (part: Partial<Variant>) => void;
}) {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const id = useId();
  const labelOf = (apiName: string, label: string) =>
    adapter.getFieldLabel(module, { apiName, label });
  const known = new Map(eligible.map((field) => [field.apiName, field]));
  const inForm = new Map(original.fields.map((field) => [field.fieldApiName, field]));
  const { fields } = variant;
  const change = (name: string, part: Partial<WebformField>) =>
    onChange({
      fields: fields.map((field) => (field.fieldApiName === name ? { ...field, ...part } : field)),
    });
  const move = (index: number, by: number) => {
    const next = [...fields];
    const [field] = next.splice(index, 1);
    if (field) next.splice(index + by, 0, field);
    onChange({ fields: next });
  };
  const free = eligible.filter(
    (field) => !fields.some((one) => one.fieldApiName === field.apiName),
  );
  const changes = abChanges(original, variant);

  return (
    <div className="flex flex-col gap-4 rounded-md border border-border p-4">
      <TextField
        label={t("modules.webforms.abTests.variantLabel")}
        value={variant.name}
        onChange={(name) => onChange({ name })}
        maxLength={80}
        isRequired
      />
      <h3 className="text-md font-semibold text-text">{t("modules.webforms.abTests.fields")}</h3>
      <ul className="flex flex-col gap-2">
        {fields.map((field, index) => {
          const name = field.fieldApiName;
          const stock = labelOf(name, known.get(name)?.label ?? field.label);
          const own = inForm.get(name);
          const fixed = own !== undefined && abFixedField(own, known.get(name)?.dataType);
          const mandatory = Boolean(known.get(name)?.required);
          return (
            <li key={name} className="flex flex-col gap-2 rounded-md border border-border p-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="mr-auto text-sm font-semibold text-text">{stock}</span>
                <Button
                  variant="icon"
                  size="compact"
                  aria-label={t("modules.webforms.abTests.moveUp", { name: stock })}
                  isDisabled={index === 0}
                  onPress={() => move(index, -1)}
                >
                  <Icons.chevronUp className="size-4" aria-hidden />
                </Button>
                <Button
                  variant="icon"
                  size="compact"
                  aria-label={t("modules.webforms.abTests.moveDown", { name: stock })}
                  isDisabled={index === fields.length - 1}
                  onPress={() => move(index, 1)}
                >
                  <Icons.chevronDown className="size-4" aria-hidden />
                </Button>
                {fixed || mandatory ? null : (
                  <Button
                    variant="icon"
                    size="compact"
                    aria-label={t("modules.webforms.abTests.removeField", { name: stock })}
                    onPress={() =>
                      onChange({ fields: fields.filter((one) => one.fieldApiName !== name) })
                    }
                  >
                    <Icons.close className="size-4" aria-hidden />
                  </Button>
                )}
              </div>
              {fixed ? (
                <p className="text-sm text-text-muted">
                  {t(
                    field.hidden
                      ? "modules.webforms.abTests.hiddenKept"
                      : "modules.webforms.abTests.consentKept",
                  )}
                </p>
              ) : null}
              {field.hidden ? null : (
                <div className="flex flex-wrap items-end gap-4">
                  <TextField
                    label={t("modules.webforms.abTests.label")}
                    value={labelOf(name, field.label)}
                    onChange={(label) => change(name, { label })}
                    maxLength={120}
                    isDisabled={fixed}
                  />
                  <TextField
                    label={t("modules.webforms.builder.helpText")}
                    value={field.helpText ?? ""}
                    onChange={(helpText) => change(name, { helpText })}
                    maxLength={1000}
                    isDisabled={fixed}
                  />
                  <Checkbox
                    label={t("modules.webforms.abTests.required")}
                    isSelected={field.required}
                    isDisabled={fixed || mandatory}
                    onChange={(required) => change(name, { required })}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {free.length ? (
        <div className="w-72">
          <Select
            // A new one after each choice, so that it is empty again.
            key={fields.length}
            label={t("modules.webforms.abTests.addField")}
            placeholder={t("modules.webforms.abTests.chooseField")}
            items={free}
            onSelectionChange={(key) => {
              const field = known.get(String(key));
              if (!field) return;
              onChange({
                fields: [
                  ...fields,
                  // The form's own field comes back as it was.
                  inForm.get(field.apiName) ?? {
                    fieldApiName: field.apiName,
                    label: labelOf(field.apiName, field.label),
                    required: field.required,
                    hidden: false,
                    defaultValue: "",
                    helpText: "",
                  },
                ],
              });
            }}
          >
            {(item) => (
              <SelectItem id={item.apiName}>{labelOf(item.apiName, item.label)}</SelectItem>
            )}
          </Select>
        </div>
      ) : null}
      <h3 className="text-md font-semibold text-text">{t("modules.webforms.abTests.look")}</h3>
      <TextField
        label={t("modules.webforms.builder.buttonLabel")}
        value={variant.buttonLabel}
        onChange={(buttonLabel) => onChange({ buttonLabel })}
        maxLength={80}
        isRequired
      />
      <WebformStyleFields value={variant.style} onChange={(style) => onChange({ style })} />

      <h3 id={id} className="text-md font-semibold text-text">
        {t("modules.webforms.abTests.changes")}
      </h3>
      {changes.length ? (
        <ul aria-labelledby={id} className="flex flex-col gap-1">
          {changes.map((one) => (
            <li
              key={JSON.stringify(one)}
              className="flex items-center justify-between gap-3 text-sm"
            >
              <span>{changeText(t, one, labelOf)}</span>
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("modules.webforms.abTests.revertOf", {
                  change: changeText(t, one, labelOf),
                })}
                onPress={() => {
                  const {
                    fields: next,
                    buttonLabel,
                    style,
                  } = revertAbChange(original, variant, one);
                  onChange({ fields: next, buttonLabel, style });
                }}
              >
                {t("modules.webforms.abTests.revert")}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-text-muted">{t("modules.webforms.abTests.noChanges")}</p>
      )}
    </div>
  );
}

function changeText(
  t: ReturnType<typeof useUiTranslations>,
  change: AbChange,
  labelOf: (apiName: string, label: string) => string,
): string {
  switch (change.kind) {
    case "order":
      return t("modules.webforms.abTests.change.order");
    case "buttonLabel":
      return t("modules.webforms.abTests.change.buttonLabel", { to: change.to });
    case "style":
      return t(`modules.webforms.abTests.change.${change.part}`);
    case "required":
      return t(
        change.to
          ? "modules.webforms.abTests.change.required"
          : "modules.webforms.abTests.change.optional",
        { field: labelOf(change.field, change.label) },
      );
    default:
      return t(`modules.webforms.abTests.change.${change.kind}`, {
        field: labelOf(change.field, change.label),
        ...("to" in change ? { to: String(change.to) } : {}),
      });
  }
}

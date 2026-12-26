"use client";

import {
  type FieldDefinition,
  type FieldValue,
  orderedFormulas,
  shownRows,
  subformColumns,
  withFormulas,
} from "@crm/core/records";
import {
  type WizardButton,
  type WizardItem,
  type WizardScreen,
  wizardSegments,
} from "@crm/core/wizards/model";
import type { ReactNode } from "react";
import { FieldValueView } from "@/components/records/detail/field-value";
import { FormGrid } from "@/components/records/form/form-grid";
import { normalizeFormValue } from "@/components/records/form/form-model";
import type { FormRowColumn } from "@/components/records/form/form-row";
import { FormSection } from "@/components/records/form/form-section";
import { SubformTable } from "@/components/records/subform/subform-table";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { controlClass } from "@/modules/automation-rules/controls";
import type { WizardUse } from "@/server/wizard-use";
import { buttonStyle } from "./draft";
import type { WizardForm } from "./use-wizard-form";

type Values = Readonly<Record<string, FieldValue | undefined>>;

/** Chooses between the standard form and the wizards that are offered. */
export function WizardChoice({
  use,
  disabled,
  onChoose,
}: {
  use: WizardUse | undefined;
  disabled: boolean;
  onChoose: (choice: string) => void;
}) {
  const t = useUiTranslations();
  if (!use?.offered.length) return null;
  return (
    <select
      aria-label={t("wizards.use.form")}
      className={controlClass}
      disabled={disabled}
      value={use.wizard?.id ?? "standard"}
      onChange={(event) => onChoose(event.target.value)}
    >
      <option value="standard">{t("wizards.standardForm")}</option>
      {use.offered.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  );
}

/** Why the page shows something else than what was asked for. */
export function WizardNotice({ use }: { use: WizardUse | undefined }) {
  const t = useUiTranslations();
  return (
    <>
      {use?.trouble && <Alert variant="warning">{t(`wizards.use.trouble.${use.trouble}`)}</Alert>}
      {use && use.gone.length > 0 && (
        <Alert variant="warning">
          {t("wizards.use.goneFields", {
            fields: use.gone.map((name) => name.replaceAll("_", " ")).join(", "),
          })}
        </Alert>
      )}
    </>
  );
}

/** The steps, with the one that is open. Earlier steps are links back. */
export function WizardProgress({
  use,
  form,
  disabled,
  onOpen,
}: {
  use: WizardUse;
  form: WizardForm;
  disabled: boolean;
  onOpen: (screenId: string) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  // Steps named after a built-in section are translated like the section itself.
  const segments = (use.wizard ? wizardSegments(use.wizard.definition) : []).map((segment) => ({
    ...segment,
    title: display.getLayoutSectionLabel("", segment.title),
  }));
  const active = segments.findIndex(({ screens }) => screens.includes(form.screen.id));
  if (segments.length < 2) return null;
  return (
    <nav aria-label={t("wizards.use.steps")} className="pt-4">
      <ol className="flex flex-wrap gap-x-2 gap-y-3">
        {segments.map(({ title, screens }, index) => {
          const name = t("wizards.use.stepOf", {
            number: index + 1,
            count: segments.length,
            title,
          });
          const look = `flex w-full items-center gap-2 border-t-4 pt-2 text-left text-md ${
            index <= active ? "border-primary text-text" : "border-border text-text-muted"
          } ${index === active ? "font-semibold" : ""}`;
          return (
            <li key={screens[0]} className="min-w-32 grow basis-0">
              {index < active ? (
                <button
                  type="button"
                  aria-label={name}
                  disabled={disabled}
                  className={`${look} outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-focus-ring`}
                  onClick={() => onOpen(screens[0] ?? "")}
                >
                  <span aria-hidden="true">✓</span>
                  {title}
                </button>
              ) : (
                <span
                  aria-current={index === active ? "step" : undefined}
                  aria-label={name}
                  role="img"
                  className={look}
                >
                  <span aria-hidden="true">{index + 1}</span>
                  {title}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Fields that need the whole width stand alone; the others share rows. */
function runs(items: readonly WizardItem[], wide: (item: WizardItem) => boolean) {
  const list: { wide: boolean; items: WizardItem[] }[] = [];
  for (const item of items) {
    const last = list.at(-1);
    if (wide(item) || !last || last.wide) list.push({ wide: wide(item), items: [item] });
    else last.items.push(item);
  }
  return list;
}

/** The sections of one screen, drawn with the rows of the ordinary form. */
export function WizardScreenBody({
  screen,
  form,
  isWide,
  row,
  element,
}: {
  screen: WizardScreen;
  form: WizardForm;
  isWide: (field: string) => boolean;
  /** Null for a field that is hidden or that this person does not have. */
  row: (field: string, column: FormRowColumn) => ReactNode;
  element?: (item: Extract<WizardItem, { kind: "widget" | "query" }>) => ReactNode;
}) {
  const { state } = form;
  const display = useMetadataDisplayAdapter();
  const draw = (item: WizardItem, column: FormRowColumn) =>
    item.kind === "text" ? (
      <p key={item.id} className="whitespace-pre-line py-2 text-md text-text">
        {item.text}
      </p>
    ) : item.kind === "field" ? (
      row(item.field, column)
    ) : (
      <div key={item.id}>{element?.(item)}</div>
    );
  return screen.sections.map((section) => {
    if (state.hiddenSections.has(section.id)) return null;
    const items = section.items.filter((item) => {
      if (item.kind === "text") return !state.hiddenTexts.has(item.id);
      if (item.kind === "field")
        return !state.hidden.has(item.field) && row(item.field, "full") !== null;
      return item.kind !== "widget" || !state.hiddenWidgets.has(item.id);
    });
    if (!items.length) return null;
    const single = section.columns === 1;
    return (
      <FormSection
        key={section.id}
        title={display.getLayoutSectionLabel("", section.title)}
        layout={single ? "single" : "two-column"}
      >
        {single
          ? items.map((item) => draw(item, "full"))
          : runs(items, (item) => item.kind !== "field" || isWide(item.field)).map((run) => {
              const key = run.items[0]?.id;
              if (run.wide)
                return <div key={key}>{run.items.map((item) => draw(item, "full"))}</div>;
              const side = (list: readonly WizardItem[], rest: number) =>
                list.filter((_, index) => index % 2 === rest);
              if (screen.tabOrder === "down")
                return (
                  <FormGrid
                    key={key}
                    left={side(run.items, 0).map((item) => draw(item, "left"))}
                    right={side(run.items, 1).map((item) => draw(item, "right"))}
                  />
                );
              // Row by row in the document, so that Tab walks from left to right.
              return (
                <div key={key} className="flex flex-col gap-5">
                  {side(run.items, 0).map((item, index) => {
                    const right = side(run.items, 1)[index];
                    return (
                      <FormGrid
                        key={item.id}
                        left={draw(item, "left")}
                        right={right && draw(right, "right")}
                      />
                    );
                  })}
                </div>
              );
            })}
      </FormSection>
    );
  });
}

/** The rows as the record page will show them: without empty ones and with what columns work out. */
function summaryRows(field: FieldDefinition, value: FieldValue, timeZone: string): FieldValue {
  const formulas = orderedFormulas(subformColumns(field), "", () => {});
  const at = { now: Date.now(), timeZone };
  return shownRows(field, normalizeFormValue(field, value)).map((row) =>
    withFormulas(row, formulas, at),
  ) as FieldValue;
}

/** Everything that was entered, screen by screen, before it is saved. */
export function WizardSummary({
  form,
  button,
  values,
  fields,
  ownerNames,
  label,
  isWide,
  onEdit,
}: {
  form: WizardForm;
  button: WizardButton;
  values: Values;
  fields: ReadonlyMap<string, FieldDefinition>;
  ownerNames: Readonly<Record<string, string>>;
  label: (field: FieldDefinition) => string;
  isWide: (field: string) => boolean;
  onEdit: (screenId: string) => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const way = form.wayOf(button);
  return (
    <div className="space-y-6 pt-6">
      <h2 className="font-semibold text-lg text-text">{t("wizards.use.summary")}</h2>
      {form.path.slice(0, form.index + 1).map((screen) =>
        screen.sections
          .filter(({ id }) => !form.state.hiddenSections.has(id))
          .map((section) => {
            const shown = section.items
              .flatMap((item) => (item.kind === "field" ? [item.field] : []))
              .flatMap((name) => [name, ...form.companionsOf(name)])
              .flatMap((name) => fields.get(name) ?? [])
              .filter(
                ({ apiName }) =>
                  way.has(apiName) &&
                  !form.state.hidden.has(apiName) &&
                  // The parts of an address say it all, and product lines have their totals.
                  (!isWide(apiName) || fields.get(apiName)?.subform),
              );
            if (!shown.length) return null;
            const single = shown.filter((field) => !field.subform);
            const title = display.getLayoutSectionLabel("", section.title) || screen.name;
            return (
              <section key={section.id} aria-label={title} className="space-y-2">
                <div className="flex items-center gap-4 border-b border-border pb-1">
                  <h3 className="font-semibold text-md text-text">{title}</h3>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("wizards.use.edit", { name: title })}
                    onPress={() => onEdit(screen.id)}
                  >
                    {t("automation.edit")}
                  </Button>
                </div>
                {single.length > 0 && (
                  <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
                    {single.map((field) => (
                      <div key={field.apiName} className="flex gap-3 text-md">
                        <dt className="w-40 shrink-0 text-text-muted">{label(field)}</dt>
                        <dd className="min-w-0 text-text">
                          <FieldValueView
                            field={field}
                            value={values[field.apiName] ?? null}
                            ownerNames={ownerNames}
                            format={format}
                          />
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
                {shown
                  .filter((field) => field.subform)
                  .map((field) => (
                    <div key={field.apiName} className="space-y-1 text-md">
                      <h4 className="text-text-muted">{label(field)}</h4>
                      <SubformTable
                        field={field}
                        title={label(field)}
                        value={summaryRows(field, values[field.apiName] ?? null, format.timeZone)}
                        ownerNames={ownerNames}
                        format={format}
                      />
                    </div>
                  ))}
              </section>
            );
          }),
      )}
    </div>
  );
}

/** Back, and the buttons of the screen. */
export function WizardFooter({
  form,
  only,
  disabled,
  onBack,
  onPress,
}: {
  form: WizardForm;
  /** The button that waits for its confirmation under the summary. */
  only: WizardButton | null;
  disabled: boolean;
  onBack: () => void;
  onPress: (button: WizardButton) => void;
}) {
  const t = useUiTranslations();
  const shown = form.buttons.filter(
    ({ button, state }) => state !== "hidden" && (!only || button.id === only.id),
  );
  return (
    <div className="mt-8 space-y-3 border-t border-border pt-5">
      {!shown.some(({ state }) => state === "shown") && (
        <p role="status" className="text-md text-text-muted">
          {t("wizards.use.noButton")}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3" data-wizard-buttons>
        {(form.index > 0 || only) && (
          <Button variant="secondary" isDisabled={disabled} onPress={onBack}>
            {t("wizards.use.back")}
          </Button>
        )}
        <div className="grow" />
        {shown.map(({ button, state }) => (
          <button
            key={button.id}
            type="button"
            disabled={disabled || state === "disabled"}
            className="px-5 py-2 font-semibold text-md outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
            style={buttonStyle(button)}
            onClick={() => onPress(button)}
          >
            {button.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** What the wizard says once the record is stored. */
export function WizardMessage({
  text,
  children,
  onClose,
}: {
  text: string;
  children?: ReactNode;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="wizard-message-title"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "min(480px, 95vw)" }}
    >
      <div className="space-y-5 p-8">
        <h2 id="wizard-message-title" className="font-semibold text-text text-xl">
          {t("wizards.use.savedTitle")}
        </h2>
        {text && <p className="whitespace-pre-line text-md text-text">{text}</p>}
        {children}
        <div className="flex justify-end">
          <Button autoFocus onPress={onClose}>
            {t("wizards.use.ok")}
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}

/** `${Last_Name}` in a message becomes the value; an unknown name becomes nothing. */
export const mergedMessage = (message: string, text: (field: string) => string): string =>
  message.replace(/\$\{(\w+)\}/g, (_, name: string) => text(name));

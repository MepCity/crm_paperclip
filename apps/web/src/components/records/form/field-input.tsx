"use client";

import type {
  FieldDefinition,
  FieldValue,
  ModuleRecordReference,
  PicklistOption,
  RecordService,
} from "@crm/core/records";
import { fieldFractionDigits, lookupTargetModules } from "@crm/core/records";
import { type ReactNode, useState } from "react";
import { SelectRecordDialog } from "@/components/records/form/record-picker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DecimalField } from "@/components/ui/decimal-field";
import { Icons } from "@/components/ui/icon";
import { laterModuleProps, type ModuleKey, useLaterModule } from "@/components/ui/later-module";
import { MultiSelect } from "@/components/ui/multi-select";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup } from "@/components/ui/radio-group";
import { RecordChoice } from "@/components/ui/record-choice";
import { SuggestionField } from "@/components/ui/suggestion-field";
import { TextArea } from "@/components/ui/text-area";
import { TextCalendarField } from "@/components/ui/text-calendar-field";
import { TextField, type TextFieldProps } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import type { ClientRecordService } from "@/lib/api/client/provider";
import { renderSlots, slotValues } from "@/lib/records/message-slots";
import { useDateMask } from "@/lib/records/use-date-mask";
import { isModuleRegistered, moduleEntry, resolveModuleLaterKey } from "@/modules/directory";
import { FilesInput } from "../files/files-input";
import { enteredField, isMaskText, MaskedInput } from "../masked-values";
import { picklistColor } from "../picklist-color";
import { DateTimeInput } from "./datetime-input";
import type { FormRules, LookupPickerRule, NumberLimits } from "./form-model";
import { LinkedRecordsInput } from "./linked-records-input";
import { LookupField } from "./lookup-field";
import { MeetingReminderInput } from "./meeting-reminder-input";
import { ParticipantsInput } from "./participants-input";
import { ReminderInput } from "./reminder-input";
import { RepeatInput } from "./repeat-input";

export interface OwnerOption {
  id: string;
  name: string;
  email: string;
}
export interface FieldInputProps {
  field: FieldDefinition;
  variant?: "activity";
  initialTime?: string;
  /** Module selected by a label-side selector; suppresses the input prefix selector. */
  lookupModule?: string;
  /** Suppresses the polymorphic prefix select inside the input (CF-08, Activities Call form). */
  suppressPolymorphicPrefix?: boolean;
  value: FieldValue;
  onChange: (value: FieldValue) => void;
  errorMessage?: string;
  disabled?: boolean;
  searchable?: boolean;
  options?: readonly PicklistOption[];
  users?: readonly OwnerOption[];
  onOpenPicker?: () => void;
  pickerLabel?: string;
  searchLabel?: string;
  currencyPrefix?: string;
  currencyInformation?: string;
  currencyHelp?: NonNullable<FormRules["currencyHelp"]>[string];
  textPrefix?: string;
  suggestions?: readonly string[];
  /** Business range of a numeric entry; metadata carries no minimum or maximum. */
  numberLimits?: NumberLimits;
  /** Picker shape for this lookup field, when it differs from the target module's configuration. */
  lookupPicker?: LookupPickerRule;
  placeholder?: string;
  defaultOpen?: boolean;
  id?: string;
  hideLabel?: boolean;
  inline?: boolean;
  recordService?: RecordService | ClientRecordService;
  /** Owner id to display name, forwarded to the record picker's owner columns. */
  lookupOwnerNames?: Readonly<Record<string, string>>;
  /** Whether the lookup highlights its first suggestion when the input is empty. */
  autoHighlightEmptyLookup?: boolean;
  /** All day: a `datetime` entry shows the day only. */
  dateOnly?: boolean;
  /** Due date of the task whose reminder this is; null while it has none, absent when unknown. */
  dueDate?: string | null;
  /** Modules a record-array participants field can pick from. */
  participantModules?: readonly string[];
  /** Draws a toggle in place but inert, for behaviour that belongs to a later module. */
  laterModule?: ModuleKey;
}

function InertToggleFrame({
  laterModule,
  children,
}: {
  laterModule: ModuleKey;
  children: ReactNode;
}) {
  const ref = useLaterModule<HTMLDivElement>(laterModule);
  return (
    <div ref={ref} aria-disabled="true" data-later-module={laterModule}>
      {children}
    </div>
  );
}

/** `Sales_Orders` reads `Sales Order`; a registered module's own singular label wins. */
export function moduleSingularLabel(module: string): string {
  const registered = moduleEntry(module)?.singularLabel;
  if (registered) return registered;
  return module.replace(/_/g, " ").replace(/ies$/, "y").replace(/s$/, "");
}

export function picklistChoices(
  options: readonly PicklistOption[],
  value: string | null,
  /** What "no value" is called. */
  none: string,
) {
  const choices: { value: string | null; label: string; color?: string }[] = [
    { value: null, label: none },
    ...options
      .filter((option) => option.storedValue !== "-None-")
      .map((option) => ({
        value: option.storedValue,
        label: option.displayValue,
        color: picklistColor(option.color),
      })),
  ];
  if (value !== null && !choices.some((option) => option.value === value))
    choices.push({ value, label: value });
  return choices;
}

const SEARCHABLE_PICKLIST_MIN_OPTIONS = 9;

type DateFieldProps = Omit<TextFieldProps, "value" | "onChange"> & {
  /**
   * The contract value: `YYYY-MM-DD`, the entry as typed while it is not a full day, or empty when
   * the field has no day.
   */
  value: string;
  onModelChange: (value: string | null) => void;
};

/**
 * A `date` field is typed in the user's date format while the form model carries `YYYY-MM-DD`, so the entry
 * and the model cannot be the same string. What is typed stays visible, including a day that does
 * not exist: the shape is mapped to `YYYY-MM-DD` and `form-validation` rejects the impossible day,
 * instead of the input silently dropping it.
 *
 * An entry that is not a full day yet keeps what is typed in the model too. Dropping it to the
 * empty value would let `Save` clear a stored day with half an entry, because the field is optional
 * and validation cannot tell the two apart. Only a genuinely blank entry means "no day".
 *
 * Only a model write that did not come from this input replaces the entry. Treating the echo of
 * our own write as an outside write would clear the text the moment somebody deletes a character
 * from a date that is already filled in.
 */
export function DateField({ value, onModelChange, ...textField }: DateFieldProps) {
  const [written, setWritten] = useState(value);
  const mask = useDateMask();
  const [entry, setEntry] = useState(() => mask.toDisplay(value));
  if (written !== value) {
    setWritten(value);
    setEntry(mask.toDisplay(value));
  }
  return (
    <TextCalendarField
      {...textField}
      type="text"
      value={entry}
      placeholder={textField.placeholder ?? mask.placeholder}
      onChange={(next) => {
        const shape = mask.toModel(next);
        // The empty model comes back as "" (`FieldInput` reads a non-string value as empty).
        setWritten(shape ?? "");
        setEntry(next);
        onModelChange(shape);
      }}
    />
  );
}

/** The control of a field; a mask in its place is shown or emptied, never edited. */
export function FieldInput(props: FieldInputProps) {
  const { field, value } = props;
  if (!field.masked) return <TypedFieldInput {...props} />;
  if (!isMaskText(value)) return <TypedFieldInput {...props} field={enteredField(field)} />;
  return (
    <MaskedInput
      id={props.id ?? field.apiName}
      field={field}
      value={value}
      onChange={props.onChange}
      hideLabel={props.hideLabel}
      disabled={props.disabled}
      errorMessage={props.errorMessage}
    />
  );
}

function TypedFieldInput({
  field,
  variant,
  initialTime,
  lookupModule,
  suppressPolymorphicPrefix,
  value,
  onChange,
  errorMessage,
  disabled = false,
  searchable,
  options,
  users = [],
  onOpenPicker,
  pickerLabel: pickerLabelProp,
  searchLabel,
  currencyPrefix,
  currencyInformation,
  currencyHelp,
  textPrefix,
  suggestions,
  numberLimits,
  lookupPicker,
  placeholder,
  defaultOpen,
  id,
  hideLabel,
  inline,
  recordService,
  lookupOwnerNames,
  autoHighlightEmptyLookup,
  dateOnly,
  dueDate,
  participantModules,
  laterModule,
}: FieldInputProps) {
  const t = useUiTranslations();
  const noValue = t("records.form.multiselectNone");
  const adapter = useMetadataDisplayAdapter();
  const controlId = id ?? field.apiName;
  const common = {
    label: field.label,
    name: field.apiName,
    id: controlId,
    hideLabel,
    inline,
    isRequired: field.required,
    isDisabled: disabled || field.readOnly,
    isInvalid: Boolean(errorMessage),
    errorMessage,
    validationBehavior: "aria" as const,
  };
  const isLookup = field.dataType === "lookup";
  const [pickedModule, setPickedModule] = useState<string | null>(null);
  const lookupTargets = isLookup ? lookupTargetModules(field) : [];
  const isPolymorphic = lookupTargets.length > 1;
  const referenceModule =
    typeof value === "object" && value !== null && "module" in value
      ? (value as ModuleRecordReference).module
      : undefined;
  const targetModule = isPolymorphic
    ? (lookupModule ?? referenceModule ?? pickedModule ?? lookupTargets[0] ?? "")
    : (field.lookup?.module ?? "");
  const isTargetRegistered = isLookup && isModuleRegistered(targetModule);
  const targetLaterModule =
    isLookup && !isTargetRegistered ? resolveModuleLaterKey(targetModule) : undefined;
  const lookupChrome = moduleEntry(targetModule)?.form.recordPickerChrome;
  const lookupButtonRef = useLaterModule<HTMLButtonElement>(targetLaterModule);
  const [lookupOpen, setLookupOpen] = useState(false);
  const reference =
    isLookup && typeof value === "object" && value !== null && "id" in value
      ? (value as ModuleRecordReference)
      : undefined;

  const text = typeof value === "string" ? value : "";
  switch (field.dataType) {
    case "autonumber":
    case "text":
    case "email":
    case "phone":
    case "website":
      if (field.dataType === "text" && suggestions) {
        return (
          <SuggestionField
            {...common}
            value={text}
            suggestions={suggestions}
            maxLength={field.maxLength}
            onChange={(next) => onChange(next === "" ? null : next)}
          />
        );
      }
      return (
        <TextField
          {...common}
          value={text}
          maxLength={field.maxLength}
          placeholder={placeholder}
          type={field.dataType === "phone" ? "tel" : field.dataType === "website" ? "url" : "text"}
          inputMode={field.dataType === "email" ? "email" : undefined}
          prefix={
            textPrefix ? (
              <span className="record-prefix pl-(--space-3)">{textPrefix}</span>
            ) : undefined
          }
          endAction={
            field.readOnly ? (
              <span
                role="img"
                className="record-input-end"
                aria-label={t("recordUi.systemFilter.locked")}
              >
                <Icons.lock className="record-input-end-icon" aria-hidden />
              </span>
            ) : undefined
          }
          onChange={(next) => onChange(next === "" ? null : next)}
        />
      );
    case "textarea":
      return (
        <TextArea
          {...common}
          value={text}
          maxLength={field.maxLength}
          onChange={(next) => onChange(next === "" ? null : next)}
        />
      );
    case "date":
      return (
        <DateField {...common} value={text} onModelChange={onChange} placeholder={placeholder} />
      );
    // A `bigint` field is a long integer, so the form keeps it as digit text end to end: parsing it
    // into a JavaScript number would round the last digits away, and the service only accepts decimal
    // text for it. The entry is drawn like the numeric ones — the same single-line frame — but what is
    // typed is never parsed; `form-validation` reports an entry that is not digits.
    case "bigint":
      if (field.acceptsJsonArray && participantModules) {
        return (
          <ParticipantsInput
            id={controlId}
            label={field.label}
            value={value}
            onChange={onChange}
            modules={participantModules}
            disabled={common.isDisabled}
          />
        );
      }
      return (
        <TextField
          {...common}
          value={text}
          inputMode="numeric"
          maxLength={field.maxLength}
          placeholder={placeholder}
          onChange={(next) => onChange(next === "" ? null : next)}
        />
      );
    case "integer":
    case "double":
    case "currency":
      return (
        <DecimalField
          {...common}
          // Text is an entry that is not a number yet; validation reports it.
          value={typeof value === "string" || typeof value === "number" ? value : null}
          placeholder={placeholder}
          isReadOnly={field.readOnly || undefined}
          minValue={numberLimits?.min}
          maxValue={numberLimits?.max}
          maximumFractionDigits={fieldFractionDigits(field)}
          maximumDigits={field.maxLength}
          prefix={
            field.dataType === "currency" && currencyPrefix ? (
              <span className="record-currency-prefix">
                <span>{currencyPrefix}</span>
                <span className="record-currency-divider" aria-hidden />
              </span>
            ) : undefined
          }
          endAction={
            field.readOnly ? (
              <span
                role="img"
                className="record-input-end"
                aria-label={t("recordUi.systemFilter.locked")}
              >
                <Icons.lock className="record-input-end-icon" aria-hidden />
              </span>
            ) : field.percent ? (
              <span className="record-input-end" aria-hidden>
                %
              </span>
            ) : field.dataType === "currency" && currencyHelp ? (
              <PopoverTrigger>
                <Button
                  slot={null}
                  variant="ghost"
                  className="record-input-end"
                  aria-label={t("records.kanban.information", { label: field.label })}
                  isDisabled={disabled}
                >
                  <Icons.recordInfo className="record-input-end-icon" aria-hidden />
                </Button>
                <Popover
                  title={t("records.kanban.information", { label: field.label })}
                  hideTitle
                  placement="bottom end"
                  className="max-w-xs text-md text-text"
                >
                  <span
                    aria-hidden
                    className="absolute -top-1 right-4 size-2 rotate-45 border-l border-t border-border bg-surface"
                  />
                  <p>{t(currencyHelp.textKey)}</p>
                  <p>
                    {renderSlots(
                      t("recordUi.form.currencyExample", slotValues("expression", "result")),
                      {
                        expression: <strong>{currencyHelp.expression}</strong>,
                        result: <strong>{currencyHelp.result}</strong>,
                      },
                    )}
                  </p>
                </Popover>
              </PopoverTrigger>
            ) : field.dataType === "currency" && currencyInformation ? (
              <span role="img" className="record-input-end" aria-label={currencyInformation}>
                <Icons.recordInfo className="record-input-end-icon" aria-hidden />
              </span>
            ) : undefined
          }
          onChange={onChange}
        />
      );
    case "boolean":
      return (
        <Checkbox
          {...common}
          hideLabel={variant === "activity" || hideLabel}
          aria-label={field.label}
          isSelected={value === true}
          onChange={onChange}
        />
      );
    case "picklist": {
      const inventory = options ?? field.picklist ?? [];
      if (field.radio)
        return (
          <div className={hideLabel ? "flex min-h-8 items-center" : undefined}>
            <RadioGroup
              id={controlId}
              label={field.label}
              hideLabel={hideLabel}
              orientation="horizontal"
              appearance={field.radio.style === "group" ? "buttons" : "radio"}
              // An empty text stands for no choice: a radio group has no null option.
              value={text}
              options={picklistChoices(inventory, text || null, noValue).map((choice) => ({
                ...choice,
                value: choice.value ?? "",
              }))}
              isRequired={field.required}
              isDisabled={common.isDisabled}
              isInvalid={common.isInvalid}
              errorMessage={errorMessage}
              validationBehavior="aria"
              onChange={(next) => onChange(next || null)}
            />
          </div>
        );
      return (
        <RecordChoice
          id={controlId}
          hideLabel={hideLabel}
          label={field.label}
          value={text || null}
          onChange={onChange}
          options={picklistChoices(inventory, text || null, noValue)}
          searchable={
            searchable ||
            inventory.filter((option) => option.storedValue !== "-None-").length >=
              SEARCHABLE_PICKLIST_MIN_OPTIONS
          }
          searchLabel={searchLabel}
          disabled={common.isDisabled}
          required={field.required}
          errorMessage={errorMessage}
          defaultOpen={defaultOpen}
          inline={inline}
        />
      );
    }
    case "multiselectpicklist": {
      const selected = Array.isArray(value) ? (value as string[]) : [];
      const opts = (options ?? field.picklist ?? []).map((opt) => ({
        id: opt.storedValue,
        label: opt.displayValue,
        color: picklistColor(opt.color),
      }));
      return (
        <MultiSelect
          id={controlId}
          label={field.label}
          showLabel={!hideLabel}
          placeholder={t("records.form.multiselectNone")}
          options={opts}
          value={selected}
          disabled={common.isDisabled}
          required={field.required}
          errorMessage={errorMessage}
          onChange={(next) => onChange(next.length === 0 ? null : next)}
        />
      );
    }
    case "multiselectlookup":
      return (
        <LinkedRecordsInput
          id={controlId}
          field={field}
          value={value}
          onChange={onChange}
          hideLabel={hideLabel}
          disabled={common.isDisabled}
          errorMessage={errorMessage}
          recordService={recordService}
          ownerNames={
            lookupOwnerNames ?? Object.fromEntries(users.map((user) => [user.id, user.name]))
          }
        />
      );
    case "imageupload":
    case "fileupload":
      return (
        <FilesInput
          id={controlId}
          field={field}
          value={value}
          onChange={onChange}
          hideLabel={hideLabel}
          disabled={common.isDisabled}
          errorMessage={errorMessage}
        />
      );
    case "ownerlookup": {
      if (field.acceptsJsonArray) {
        const chosen = Array.isArray(value) ? value.map(String) : [];
        const members = users.map(({ id, name }) => ({ id, label: name }));
        for (const id of chosen)
          if (!members.some((member) => member.id === id)) members.push({ id, label: id });
        return (
          <MultiSelect
            id={controlId}
            label={field.label}
            showLabel={!hideLabel}
            placeholder={t("records.form.multiselectNone")}
            options={members}
            value={chosen}
            disabled={common.isDisabled}
            errorMessage={errorMessage}
            onChange={(next) => onChange(next.length === 0 ? null : next)}
          />
        );
      }
      const ownerOptions = users.map((user) => ({
        value: user.id,
        label: user.name,
        secondaryLabel: user.email,
      }));
      if (text && !ownerOptions.some((user) => user.value === text))
        ownerOptions.push({ value: text, label: text, secondaryLabel: "" });
      return (
        <RecordChoice
          id={controlId}
          hideLabel={hideLabel}
          label={field.label}
          value={text || null}
          onChange={onChange}
          options={ownerOptions}
          searchable
          owner
          searchLabel={searchLabel ?? t("records.list.searchUsers")}
          disabled={common.isDisabled}
          required={field.required}
          errorMessage={errorMessage}
          defaultOpen={defaultOpen}
          inline={inline}
          endAction={
            onOpenPicker ? (
              <button
                type="button"
                className="record-input-end"
                aria-label={pickerLabelProp ?? t("records.list.openOwnerPicker")}
                disabled={common.isDisabled}
                onClick={onOpenPicker}
              >
                <svg
                  className="record-input-end-icon"
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                >
                  <circle cx="9" cy="6" r="3.5" />
                  <path d="M2.5 20v-2a6.5 6.5 0 0 1 8.5-6.2m8 5.7 3 3" />
                  <circle cx="16.5" cy="14.5" r="4" />
                </svg>
              </button>
            ) : undefined
          }
        />
      );
    }
    case "profileimage":
      return (
        <div role="img" aria-label={field.label} className="record-profile">
          <Icons.recordPortraitSilhouette
            aria-hidden
            className="record-profile-silhouette h-full w-full"
          />
        </div>
      );
    case "lookup":
      return (
        <>
          <LookupField
            {...common}
            key={targetModule}
            module={targetModule}
            recordService={recordService}
            autoHighlightEmpty={autoHighlightEmptyLookup}
            placeholder={placeholder}
            value={value}
            onValueChange={onChange}
            laterModule={targetLaterModule}
            prefix={
              isPolymorphic && lookupModule === undefined && !suppressPolymorphicPrefix ? (
                <div className="record-prefix-select">
                  <RecordChoice
                    id={`${controlId}-module`}
                    label={t("recordUi.filters.moduleOf", { label: field.label })}
                    hideLabel
                    prefix
                    searchable={searchable}
                    value={targetModule}
                    onChange={(next) => {
                      if (!next || next === targetModule) return;
                      setPickedModule(next);
                      onChange(null);
                    }}
                    options={lookupTargets.map((module) => ({
                      value: module,
                      label: adapter.getModuleSingular(module, moduleSingularLabel(module)),
                    }))}
                    disabled={common.isDisabled}
                  />
                  <span className="record-prefix-divider" aria-hidden />
                </div>
              ) : undefined
            }
            endAction={
              <button
                ref={lookupButtonRef}
                type="button"
                className="record-input-end"
                aria-label={
                  pickerLabelProp ?? t("recordUi.form.openLookup", { label: field.label })
                }
                disabled={common.isDisabled}
                onClick={() => {
                  if (isTargetRegistered) {
                    setLookupOpen(true);
                  }
                }}
                {...(targetLaterModule ? laterModuleProps(targetLaterModule) : {})}
              >
                {variant === "activity" ? (
                  <Icons.recordPanelSearch className="record-input-end-icon" aria-hidden />
                ) : (
                  <Icons.recordLookup
                    module={targetModule}
                    className="record-input-end-icon"
                    aria-hidden
                  />
                )}
              </button>
            }
          />
          {lookupOpen && isTargetRegistered && (
            <SelectRecordDialog
              module={targetModule}
              selectedId={reference?.id}
              initialSearch={typeof value === "string" ? value : undefined}
              recordService={recordService}
              chrome={lookupPicker?.chrome ?? lookupChrome ?? "interim"}
              searchLabel={lookupPicker?.searchLabel}
              ownerNames={
                lookupOwnerNames ??
                (users ? Object.fromEntries(users.map((u) => [u.id, u.name])) : undefined)
              }
              onDone={(selected) => {
                onChange(selected);
                setLookupOpen(false);
              }}
              onCancel={() => setLookupOpen(false)}
            />
          )}
        </>
      );
    case "ALARM":
    case "RRULE": {
      const Input = field.dataType === "ALARM" ? ReminderInput : RepeatInput;
      const input = (
        <Input
          id={controlId}
          label={field.label}
          hideLabel={variant === "activity"}
          variant={variant}
          value={value}
          onChange={onChange}
          disabled={common.isDisabled}
          errorMessage={errorMessage}
          dueDate={dueDate}
        />
      );
      return laterModule ? (
        <InertToggleFrame laterModule={laterModule}>{input}</InertToggleFrame>
      ) : (
        input
      );
    }
    case "datetime":
      return (
        <DateTimeInput
          id={controlId}
          label={field.label}
          value={typeof value === "string" ? value : null}
          onChange={onChange}
          dateOnly={dateOnly}
          initialTime={initialTime}
          required={field.required}
          disabled={common.isDisabled}
          errorMessage={errorMessage}
        />
      );
    case "multireminder":
      return (
        <MeetingReminderInput
          id={controlId}
          label={field.label}
          hideLabel={hideLabel}
          host={field.apiName === "Remind_At"}
          value={value}
          onChange={onChange}
          disabled={common.isDisabled}
          inline={inline}
        />
      );
    case "multi_module_lookup":
      return null;
  }
}

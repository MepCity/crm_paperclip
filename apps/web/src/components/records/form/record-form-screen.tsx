"use client";

import { isAppError, NotFoundError } from "@crm/core/errors";
import type { FieldDefinition, FieldValue, ModuleMetadata, RecordData } from "@crm/core/records";
import { CURRENCY_FIELD, lookupTargetModules } from "@crm/core/records";
import { PRICE_RANGES_FIELD } from "@crm/core/records/price-books";
import { isRestrictedId } from "@crm/core/records/restricted";
import { type ComponentType, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useValidationTexts } from "@/components/records/form/use-validation-texts";
import { RecordNotFoundMessage } from "@/components/shell/not-found-message";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import type { ModuleKey } from "@/components/ui/later-module";
import { RecordChoice } from "@/components/ui/record-choice";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useRecordLabel } from "@/i18n/record-labels";
import {
  useCreateRecord,
  useModule,
  useRecord,
  useRefreshModuleListData,
  useUpdateRecord,
  useUserNames,
  useUsers,
} from "@/lib/api/client/hooks";
import { useOptionalClientRecordService, useOptionalOrgSlug } from "@/lib/api/client/provider";
import { useUnsavedWork } from "@/lib/api/client/unsaved-work";
import { SchemaRevisionMismatchError } from "@/lib/api/wire/errors";
import { useFormat } from "@/lib/format-context";
import { addressSubfieldApiNames } from "@/lib/records/composite-address";
import {
  allDayClearedTime,
  dateTimePartsToIso,
  isoToDateTimeParts,
} from "@/lib/records/datetime-parts";
import { useDependentFields } from "@/lib/records/dependent-fields";
import { activeCurrencies, recordCurrencySymbol } from "@/lib/records/record-format";
import { recordLayoutState, ruleMessages } from "@/lib/records/record-rules";
import { useRecordBlueprint } from "@/modules/blueprints/record-blueprint";
import { RecordFilesProvider } from "../files/record-files-context";
import {
  cloneLineItems,
  headerFromValues,
  LINE_ITEM_EXTRA_FIELDS,
  LINE_ITEM_HEADER_FIELDS,
  LineItemsField,
  pickLineItemExtras,
  rowsFromValue,
  storedLineItemExtras,
  validateLineItems,
} from "../line-items";
import { type SeriesScope, SeriesScopeDialog } from "../series/series-scope-dialog";
import { applyToSeries, fetchSeries, hasSeries } from "../series/use-series";
import { SubformField } from "../subform/subform-field";
import { buildCloneInput } from "./build-clone-input";
import {
  AddressFieldGroups,
  CoordinatesInput,
  CopyAddressMenu,
  PrefixInput,
} from "./composite-inputs";
import { DurationInput } from "./duration-input";
import { FieldInput, moduleSingularLabel, type OwnerOption } from "./field-input";
import { FormErrorBanner } from "./form-error-banner";
import { FormGrid } from "./form-grid";
import {
  type AddressFormRule,
  addressLabel,
  addressRulesList,
  applySectionColumnOverrides,
  buildFormModel,
  defaultFormValues,
  type FormInputProps,
  type FormMode,
  type FormRules,
  formFields,
  formPayload,
  formValuesEqual,
  initialFormValues,
  normalizeFormValue,
  numberEntry,
  resolveFormRules,
  shiftedRangeEnds,
  stageProbabilityWrite,
  textValue,
} from "./form-model";
import { FormRow, type FormRowColumn } from "./form-row";
import { formSaveBannerMessage, formSaveFieldErrors } from "./form-save-error";
import { FormSection } from "./form-section";
import { validateRanges, validateRecordForm } from "./form-validation";
import { OwnerThresholdNotice } from "./owner-threshold-notice";
import { PriceRangesField, priceRangeErrors } from "./price-ranges-field";
import { RECORD_FORM_COPY } from "./record-form-copy";
import {
  RecordFormClientScriptTab,
  RecordFormEditPageLayoutLink,
  RecordFormInventoryFooter,
} from "./record-form-inventory-chrome";
import { RecordFormShell } from "./record-form-shell";
import { UnsavedChangesDialog } from "./unsaved-changes-dialog";
import { type LeaveRequest, useLeaveGuard } from "./use-leave-guard";

type FormIntent = "create" | "edit" | "clone";

function orderedAddressSubfieldApiNames(
  parentApiName: string,
  rule: AddressFormRule,
  sectionFieldNames: ReadonlySet<string>,
): string[] {
  const ordered =
    rule.subfields ??
    addressSubfieldApiNames(parentApiName).filter((apiName) => apiName !== rule.coordinates);
  return ordered.filter((apiName) => sectionFieldNames.has(apiName));
}

function addressParentForField(
  field: FieldDefinition,
  rules: readonly AddressFormRule[],
  parents: readonly FieldDefinition[],
): FieldDefinition | undefined {
  for (const parent of parents) {
    const rule = rules.find((item) => item.field === parent.apiName);
    if (!rule || field.apiName === parent.apiName || field.apiName === rule.coordinates) continue;
    const subfields = rule.subfields ?? addressSubfieldApiNames(parent.apiName);
    if (
      subfields.includes(field.apiName) ||
      field.apiName === rule.latitude ||
      field.apiName === rule.longitude
    ) {
      return parent;
    }
  }
  return undefined;
}

/** Rows of products; the ranges of a price book are also rows, but not lines of a document. */
const hasProductLines = (field: FieldDefinition) =>
  field.dataType === "subform" && !field.subform && field.apiName !== PRICE_RANGES_FIELD;

function RecordNotFound({ error }: { error: Error }) {
  return (
    <div className="p-6 text-md text-text">
      <RecordNotFoundMessage error={error} />
    </div>
  );
}

export interface OwnerPickerProps {
  users: OwnerOption[];
  selectedId: string;
  onDone: (id: string) => void;
  onCancel: () => void;
}

export interface RecordFormConfig {
  module: string;
  variant?: "activity";
  rules: FormRules;
  paths: {
    detail: (id: string, module?: string) => string;
    record?: (module: string, id: string) => string;
    create: string;
    /** Create route of another module with prefill query parameters (follow-up actions). */
    createIn?: (module: string, params: Readonly<Record<string, string>>) => string;
    cancel: string;
  };
  navigate: (path: string) => void;
  currencyPrefix?: string;
  sectionColumnOverrides?: Readonly<Record<string, readonly (readonly string[])[]>>;
  inventoryChrome?: boolean;
  inventoryFooterEnd?: boolean;
  /** Pins the inventory footer to the bottom edge of the form view instead of below the last field. */
  inventoryFooterPinned?: boolean;
  profileImageLaterModule?: ModuleKey;
  profileImageIcon?: import("react").ComponentType<import("react").SVGProps<SVGSVGElement>>;
  renderOwnerPicker?: (props: OwnerPickerProps) => ReactNode;
  createPrefill?: Readonly<Record<string, FieldValue>>;
  /** Edit opened from a record action: values set on top of the record, and the field focused. */
  editIntent?: { set?: Readonly<Record<string, FieldValue>>; focus?: string };
}

export interface RecordFormScreenProps {
  config: RecordFormConfig;
  currentUserId: string;
  recordId?: string;
  cloneSourceId?: string;
}

/** Page addresses and navigation come from the route layer; this screen has no URL rules. */
export function RecordFormScreen(props: RecordFormScreenProps) {
  const t = useUiTranslations();
  const metadata = useModule(props.config.module);
  const loadId = props.cloneSourceId ?? props.recordId ?? "";
  const needsRecord = Boolean(props.cloneSourceId || props.recordId);
  const record = useRecord(props.config.module, loadId);
  const users = useUsers();
  const recordError = needsRecord ? record.error : null;
  const error = (metadata.data ? null : metadata.error) ?? users.error ?? recordError;
  if (recordError instanceof NotFoundError) return <RecordNotFound error={recordError} />;
  if (error) return <Alert variant="danger">{t("common.formLoadError")}</Alert>;
  if (!metadata.data || !users.data || (needsRecord && !record.data))
    return <p role="status">{t("common.formLoading")}</p>;
  const intent: FormIntent = props.cloneSourceId ? "clone" : props.recordId ? "edit" : "create";
  const formKey =
    intent !== "create"
      ? (props.cloneSourceId ?? props.recordId ?? "edit")
      : `create:${JSON.stringify(
          Object.entries(props.config.createPrefill ?? {}).sort(([a], [b]) => a.localeCompare(b)),
        )}`;

  return (
    <RecordFilesProvider
      module={props.config.module}
      recordId={props.cloneSourceId ?? props.recordId}
    >
      <LoadedRecordForm
        key={formKey}
        {...props}
        intent={intent}
        refreshMetadata={async () => {
          const result = await metadata.refetch();
          if (result.error) throw result.error;
        }}
        metadata={metadata.data}
        sourceRecord={needsRecord ? record.data : undefined}
        users={users.data.map((user) => ({ id: user.userId, name: user.name, email: user.email }))}
      />
    </RecordFilesProvider>
  );
}

function LoadedRecordForm({
  config,
  currentUserId,
  intent,
  metadata: rawMetadata,
  sourceRecord,
  users,
  refreshMetadata,
}: RecordFormScreenProps & {
  intent: FormIntent;
  refreshMetadata: () => Promise<unknown>;
  metadata: ModuleMetadata;
  sourceRecord?: RecordData;
  users: OwnerOption[];
}) {
  const t = useUiTranslations();
  const validationTexts = useValidationTexts();
  // The stacked label lines are the English layout; other languages show the translated label.
  const language = useUiLanguage();
  const orgFormat = useFormat();
  const adapter = useMetadataDisplayAdapter();
  const recordLabel = useRecordLabel();
  const metadata = useMemo(
    () => ({ ...adapter.adaptModule(rawMetadata), layout: rawMetadata.layout }),
    [adapter, rawMetadata],
  );
  const mode: FormMode = intent === "edit" ? "edit" : "create";
  const orgSlug = useOptionalOrgSlug();
  const editedId = intent === "edit" ? sourceRecord?.id : undefined;
  const blueprint = useRecordBlueprint(orgSlug, config.module, editedId);
  const rules = useMemo(() => {
    const resolved = resolveFormRules(config.rules, { mode, metadata, record: sourceRecord });
    return blueprint
      ? { ...resolved, readOnlyFields: [...(resolved.readOnlyFields ?? []), blueprint.field] }
      : resolved;
  }, [config.rules, mode, metadata, sourceRecord, blueprint]);
  const formMetadata = useMemo(() => {
    const shown = rules.editShownFields;
    if (mode !== "edit" || !shown?.length) return metadata;
    return {
      ...metadata,
      fields: metadata.fields.map((field) =>
        shown.includes(field.apiName) ? { ...field, views: { ...field.views, edit: true } } : field,
      ),
    };
  }, [metadata, mode, rules.editShownFields]);
  const sections = useMemo(
    () =>
      applySectionColumnOverrides(
        buildFormModel(formMetadata, mode, rules, rules.readOnlyFields),
        config.sectionColumnOverrides ?? rules.fallbackColumns,
        formMetadata,
        mode,
        rules,
        rules.readOnlyFields,
      ),
    [formMetadata, mode, config.sectionColumnOverrides, rules],
  );
  const fields = useMemo(
    () => formFields(formMetadata, sections, mode, rules),
    [formMetadata, sections, mode, rules],
  );

  const byName = new Map(fields.map((field) => [field.apiName, field]));
  const ruleDefaults =
    typeof rules.defaultValues === "function"
      ? rules.defaultValues(metadata, { timeZone: orgFormat.timeZone })
      : rules.defaultValues;
  const dependent = useDependentFields(metadata);
  const emptyValues = () => {
    const started = startedValues();
    // A default that the default of its parent does not offer is not a value to start with.
    return { ...started, ...dependent.cleared(started, started).writes };
  };
  const startedValues = () => {
    const started = initialFormValues(fields, {
      ...defaultFormValues(fields, orgFormat.timeZone),
      [rules.owner]: currentUserId,
      ...ruleDefaults,
      ...config.createPrefill,
    });
    const rule = rules.stageProbability;
    // A prefilled stage is a stage choice as much as a click is: its probability follows, unless
    // the caller named the probability itself.
    if (!rule || config.createPrefill?.[rule.probability] !== undefined) return started;
    const write = stageProbabilityWrite(rules, metadata, rule.stage, started[rule.stage] ?? null);
    return write ? { ...started, [write.field]: write.value } : started;
  };
  const cloneSeed =
    intent === "clone" && sourceRecord
      ? {
          // Kept when the module does not copy its owner: the clone belongs to whoever makes it.
          [rules.owner]: currentUserId,
          ...buildCloneInput(metadata, sourceRecord.fields),
        }
      : undefined;
  const itemsField = fields.find(hasProductLines)?.apiName;
  const [baseline] = useState(() =>
    intent === "edit"
      ? {
          ...initialFormValues(fields, sourceRecord?.fields),
          ...(itemsField ? storedLineItemExtras(sourceRecord?.fields) : {}),
        }
      : {
          ...initialFormValues(fields, cloneSeed ?? config.createPrefill),
          ...(cloneSeed && sourceRecord && itemsField
            ? cloneLineItems(sourceRecord.fields, itemsField)
            : {}),
        },
  );
  const [values, setValues] = useState(() =>
    intent === "create" && !cloneSeed
      ? emptyValues()
      : intent === "edit" && config.editIntent?.set
        ? { ...baseline, ...config.editIntent.set }
        : baseline,
  );
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const dynamic = rules.dynamic?.(values);
  const layoutRuled = recordLayoutState(
    metadata,
    {
      ...(intent === "edit" ? sourceRecord?.fields : {}),
      ...Object.fromEntries(
        fields.map((field) => [field.apiName, normalizeFormValue(field, values[field.apiName])]),
      ),
    },
    { userId: currentUserId, timeZone: orgFormat.timeZone, fiscalYear: orgFormat.fiscalYear },
  );
  const isHidden = (apiName: string) =>
    layoutRuled.hidden.has(apiName) || (dynamic?.hidden?.includes(apiName) ?? false);
  const isRequired = (field: FieldDefinition) =>
    layoutRuled.required.has(field.apiName) ||
    (dynamic?.required?.[field.apiName] ?? field.required);
  const [lookupModules, setLookupModules] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const refreshModuleLists = useRefreshModuleListData(config.module);
  const [seriesQuestion, setSeriesQuestion] = useState<{ andNew: boolean } | null>(null);
  const [refreshingSchema, setRefreshingSchema] = useState(false);
  const [schemaChanged, setSchemaChanged] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [leaveRequest, setLeaveRequest] = useState<LeaveRequest | null>(null);
  const leaving = useRef(false);
  const [dirtyBaseline, setDirtyBaseline] = useState(() => ({ ...values }));
  const rootRef = useRef<HTMLDivElement>(null);
  const pickerTrigger = useRef<HTMLElement | null>(null);
  const writeInFlight = useRef(false);
  const errorFocusPending = useRef(false);
  const recordService = useOptionalClientRecordService();
  const create = useCreateRecord(config.module, intent === "clone" ? sourceRecord?.id : undefined);
  const update = useUpdateRecord(config.module);
  // After a save that leaves the form, the form stays locked until the next page shows: a second
  // Save in between would write the record again.
  const [savedAndLeaving, setSavedAndLeaving] = useState(false);
  const saving = create.isPending || update.isPending || savedAndLeaving;
  const editing = intent === "edit" ? sourceRecord : undefined;
  const title =
    intent === "clone"
      ? t("records.form.cloneTitle", { module: metadata.singularLabel })
      : intent === "edit"
        ? t("records.form.editTitle", { module: metadata.singularLabel })
        : t("records.form.createTitle", { module: metadata.singularLabel });
  const userNames = useUserNames();
  const ownerNames = useMemo(
    () => ({ ...userNames, ...Object.fromEntries(users.map((user) => [user.id, user.name])) }),
    [userNames, users],
  );
  const labelsByField = useMemo(() => {
    const labels = new Map<string, string>();
    const fieldByName = new Map(fields.map((field) => [field.apiName, field]));
    const addressRules = addressRulesList(rules);
    for (const section of sections) {
      const sectionFields = section.columns.flat();
      const parents = addressRules
        .map((rule) => fieldByName.get(rule.field))
        .filter((parent): parent is FieldDefinition => {
          if (!parent) return false;
          return sectionFields.some((field) => field.apiName === parent.apiName);
        });
      for (const field of sectionFields) {
        const parent = addressParentForField(field, addressRules, parents);
        labels.set(
          field.apiName,
          rules.labelOverrides?.[field.apiName] ??
            (parent ? addressLabel(field, parent) : field.label),
        );
      }
    }
    return labels;
  }, [sections, rules, fields]);

  useEffect(() => {
    if (saving || !errorFocusPending.current || Object.keys(errors).length === 0) return;
    const frame = requestAnimationFrame(() => {
      errorFocusPending.current = false;
      const rows = rootRef.current?.querySelectorAll<HTMLElement>("[data-form-field]");
      for (const row of rows ?? []) {
        const fieldName = row.dataset.formField ?? "";
        const prefixName = rules.prefix?.field === fieldName ? rules.prefix.prefix : undefined;
        const longitudeName = addressRulesList(rules).find(
          (rule) => rule.latitude === fieldName,
        )?.longitude;
        const compositeError =
          prefixName && errors[prefixName]
            ? prefixName
            : longitudeName && errors[longitudeName]
              ? longitudeName
              : undefined;
        if (compositeError) {
          const controlId = `record-form-${compositeError}`;
          const controls = rootRef.current?.querySelectorAll<HTMLElement>("input,textarea,button");
          const control = Array.from(controls ?? []).find(
            (item) =>
              item.id === controlId ||
              item.getAttribute("aria-labelledby") === `${controlId}-label`,
          );
          control?.focus();
          break;
        }
        if (!errors[fieldName]) continue;
        row
          .querySelector<HTMLElement>(
            "input:not(:disabled),textarea:not(:disabled),button:not(:disabled)",
          )
          ?.focus();
        break;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [errors, saving, rules]);

  useEffect(() => {
    if (intent !== "create") return;
    const focusTarget = rules.initialFocus ?? rules.owner;
    if (!focusTarget) return;
    const frame = requestAnimationFrame(() => {
      const row = rootRef.current?.querySelector<HTMLElement>(`[data-form-field="${focusTarget}"]`);
      row
        ?.querySelector<HTMLElement>(
          "[data-record-form-control-slot] input:not(:disabled),[data-record-form-control-slot] button:not(:disabled),[data-record-form-control-slot] textarea:not(:disabled)",
        )
        ?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [intent, rules.initialFocus, rules.owner]);

  /** Fields a rule owner resets to null in the same change once its own value becomes empty. */
  const dependentClears: Readonly<Record<string, readonly string[]>> = useMemo(() => {
    const map: Record<string, readonly string[]> = {};
    for (const rule of addressRulesList(rules)) {
      map[rule.country] = [rule.state];
    }
    return map;
  }, [rules]);

  const subformField = fields.find(hasProductLines);
  function headerPayload(current: Record<string, FieldValue | undefined>) {
    return {
      Discount: current.Discount ?? 0,
      Adjustment: current.Adjustment ?? 0,
    } as Record<string, FieldValue>;
  }
  function changeMany(writes: Record<string, unknown>) {
    setValues((previous) => ({ ...previous, ...(writes as Record<string, FieldValue>) }));
    setErrors((previous) => {
      const next = { ...previous };
      for (const key of Object.keys(next))
        if (subformField && key.startsWith(subformField.apiName)) delete next[key];
      for (const key of Object.keys(writes)) delete next[key];
      return next;
    });
  }

  function change(name: string, value: FieldValue) {
    const field = byName.get(name);
    const clears =
      field && normalizeFormValue(field, value) === null ? (dependentClears[name] ?? []) : [];
    const writes: Record<string, FieldValue> = { [name]: value };
    for (const dependent of clears) writes[dependent] = null;
    Object.assign(writes, shiftedRangeEnds(rules.ranges, name, value, values));
    const probability = stageProbabilityWrite(rules, metadata, name, value);
    if (probability) writes[probability.field] = probability.value;
    const allDay = rules.allDay;
    if (allDay && name === allDay.flag) {
      const dayOnly = value === true;
      allDay.fields.forEach((apiName, index) => {
        const current = values[apiName];
        if (typeof current !== "string") return;
        const parts = isoToDateTimeParts(current, orgFormat.timeZone, !dayOnly);
        const time = dayOnly ? "" : allDayClearedTime(index === 0 ? 0 : 1, orgFormat.timeZone);
        writes[apiName] = dateTimePartsToIso(
          { date: parts.date, time },
          orgFormat.timeZone,
          dayOnly,
        );
      });
    }
    const cleared = dependent.cleared(values, writes);
    Object.assign(writes, cleared.writes);
    setValues((previous) => ({ ...previous, ...writes }));
    setErrors((previous) => {
      const next = { ...previous };
      for (const key of Object.keys(next))
        if (key in writes || Object.keys(writes).some((written) => key.startsWith(`${written}[`)))
          delete next[key];
      return { ...next, ...cleared.notes };
    });
    void fillFromLookup(name, value);
  }

  /** Whether nothing was entered in a field yet, product lines and their totals included. */
  function isUnfilled(name: string, current: FieldValue | undefined): boolean {
    if (name === itemsField)
      return !rowsFromValue(current, orgFormat).some((row) => row.product || row.listPrice);
    if (LINE_ITEM_HEADER_FIELDS.includes(name) || LINE_ITEM_EXTRA_FIELDS.includes(name))
      return !current || (Array.isArray(current) && current.length === 0);
    const field = byName.get(name);
    return field !== undefined && normalizeFormValue(field, current) === null;
  }

  /** Counts the times the lines were replaced from outside their editor, which then starts over. */
  const [linesVersion, setLinesVersion] = useState(0);
  /** The label of the lookup whose record could not be read, so that nothing was filled from it. */
  const [failedFill, setFailedFill] = useState<string | null>(null);

  /** Fills fields from the record just picked, as `lookupFills` and `replacingFills` say. */
  async function fillFromLookup(name: string, value: FieldValue, opening = false, depth = 0) {
    const fill = rules.lookupFills?.[name];
    if (!fill || !recordService || depth > 2) return;
    if (depth === 0) setFailedFill(null);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return;
    const ref = value as { id?: unknown; module?: unknown };
    if (typeof ref.id !== "string" || typeof ref.module !== "string") return;
    if (isRestrictedId(ref.id)) return;
    const picked = await recordService.get(ref.module, ref.id).catch(() => null);
    const latest = valuesRef.current;
    // The pick may have changed while the record loaded; a stale answer fills nothing.
    // A chained fill (Deal → Account → address) may run before the first fill has rendered.
    const currentId = (latest[name] as { id?: unknown } | null | undefined)?.id;
    if (currentId !== ref.id && !(depth > 0 && currentId === undefined)) return;
    if (!picked) {
      setFailedFill(labelsByField.get(name) ?? byName.get(name)?.label ?? name);
      return;
    }
    const replacing = !opening && Boolean(rules.replacingFills?.includes(name));
    const known = (key: string) => byName.has(key) || LINE_ITEM_EXTRA_FIELDS.includes(key);
    const offered = Object.entries(fill(picked)).filter(
      ([key, next]) =>
        next !== undefined &&
        known(key) &&
        !(typeof next === "object" && next && "id" in next && isRestrictedId(next.id)),
    ) as [string, FieldValue][];
    // Taxes, discount and adjustment belong to the lines they come with.
    const withLines = offered.some(([key]) => key === itemsField);
    const select = (current: Readonly<Record<string, FieldValue | undefined>>) => {
      if (replacing) return offered;
      const keepLines =
        withLines && itemsField !== undefined && !isUnfilled(itemsField, current[itemsField]);
      return offered.filter(
        ([key, next]) =>
          next !== null &&
          next !== "" &&
          isUnfilled(key, current[key]) &&
          !(
            keepLines &&
            (LINE_ITEM_HEADER_FIELDS.includes(key) || LINE_ITEM_EXTRA_FIELDS.includes(key))
          ),
      );
    };
    const filled = select(latest);
    if (!filled.length) return;
    const cleared = dependent.cleared(latest, Object.fromEntries(filled));
    setValues((previous) => ({
      ...previous,
      ...Object.fromEntries(select(previous)),
      ...cleared.writes,
    }));
    setErrors((previous) => {
      const next = { ...previous, ...cleared.notes };
      for (const key of Object.keys(next))
        if (filled.some(([field]) => key === field || key.startsWith(`${field}[`)))
          delete next[key];
      return next;
    });
    if (filled.some(([key]) => key === itemsField)) setLinesVersion((version) => version + 1);
    // What the form filled on its own while opening is no change of the user's.
    if (opening)
      setDirtyBaseline((previous) => ({
        ...previous,
        ...Object.fromEntries(filled),
        ...cleared.writes,
      }));
    if (!replacing)
      for (const [key, next] of filled) void fillFromLookup(key, next, opening, depth + 1);
  }
  // A create form opened from a record names it already: that counts as choosing it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the form opens
  useEffect(() => {
    if (intent !== "create") return;
    for (const name of Object.keys(rules.lookupFills ?? {})) {
      const value = config.createPrefill?.[name];
      if (value) void fillFromLookup(name, value, true);
    }
  }, []);

  const focusField = config.editIntent?.focus;
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus once when the form first paints
  useEffect(() => {
    if (!focusField) return;
    const frame = requestAnimationFrame(() => {
      rootRef.current
        ?.querySelector<HTMLElement>(`[data-form-field="${focusField}"] input`)
        ?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  function closePicker() {
    setPickerOpen(false);
    requestAnimationFrame(() => pickerTrigger.current?.focus());
  }

  function runClientValidation(): boolean {
    const messages = validateRecordForm(
      fields
        .filter((field) => !isHidden(field.apiName))
        .map((field) => ({ ...field, required: isRequired(field) })),
      values,
      (field) => labelsByField.get(field.apiName) ?? field.label,
      validationTexts,
      editing ? baseline : undefined,
    );
    const checked = validateRanges(
      rules.ranges,
      values,
      messages,
      (apiName) => labelsByField.get(apiName) ?? apiName,
      validationTexts,
    );
    if (subformField) {
      const lineErrors = validateLineItems(
        rowsFromValue(values[subformField.apiName], orgFormat),
        headerFromValues(values, orgFormat),
        orgFormat,
        t,
      );
      // `[0].Quantity` belongs to a row; `Adjustment` and `Discount` are the document's own.
      for (const [key, message] of Object.entries(lineErrors))
        checked[key === "" || key.startsWith("[") ? `${subformField.apiName}${key}` : key] =
          message;
    }
    const ranges = byName.get(PRICE_RANGES_FIELD);
    if (ranges && !isHidden(PRICE_RANGES_FIELD))
      Object.assign(checked, priceRangeErrors(values[PRICE_RANGES_FIELD], language));
    const shown = fields.filter((field) => !field.readOnly && !isHidden(field.apiName));
    const written = (current: Readonly<Record<string, FieldValue | undefined>>) =>
      Object.fromEntries(
        shown.map((field) => [field.apiName, normalizeFormValue(field, current[field.apiName])]),
      );
    const broken = ruleMessages(
      metadata,
      new Set(shown.map((field) => field.apiName)),
      written(values),
      editing ? written(baseline) : undefined,
      { userId: currentUserId, timeZone: orgFormat.timeZone, fiscalYear: orgFormat.fiscalYear },
    );
    for (const [name, message] of Object.entries(broken)) checked[name] ??= message;
    if (Object.keys(checked).length === 0) return true;
    errorFocusPending.current = true;
    setErrors(checked);
    return false;
  }

  function isDirty(): boolean {
    return !formValuesEqual(fields, values, dirtyBaseline);
  }

  const leaveGuard = useLeaveGuard({
    isDirty: () => !saving && !writeInFlight.current && isDirty(),
    ask: (request) => {
      leaving.current = false;
      setLeaveRequest(request);
    },
    navigate: config.navigate,
  });
  const dirtyNow = isDirty();
  useUnsavedWork(dirtyNow && !savedAndLeaving);
  const armLeaveGuard = leaveGuard.arm;
  useEffect(() => {
    if (dirtyNow) armLeaveGuard();
  }, [dirtyNow, armLeaveGuard]);

  /** Navigates away on the form's own behalf, after dropping the Back-button guard entry. */
  function leaveTo(path: string) {
    void leaveGuard.release().then(() => config.navigate(path));
  }

  function requestCancel() {
    if (!isDirty()) {
      leaveTo(config.paths.cancel);
      return;
    }
    leaving.current = false;
    setLeaveRequest({ leave: () => leaveTo(config.paths.cancel), stay: () => {} });
  }

  async function refreshFields() {
    if (refreshingSchema) return;
    setRefreshingSchema(true);
    try {
      await refreshMetadata();
      setSchemaChanged(false);
      setBannerMessage(null);
    } catch {
      setBannerMessage(t("records.form.refreshError"));
    } finally {
      setRefreshingSchema(false);
    }
  }

  /** Fields of a repeating activity whose change can also be made to the later occurrences. */
  function changedSharedFields(): string[] {
    if (!editing || !orgSlug || !hasSeries(config.module)) return [];
    const changed = Object.keys(
      formPayload(
        fields.filter((field) => !isHidden(field.apiName)),
        values,
        baseline,
      ),
    );
    // A new repeat rule replaces the later occurrences; dates and state belong to each of them.
    if (changed.includes("Recurring_Activity")) return [];
    return changed.filter((name) => name !== "Due_Date" && name !== "Status");
  }

  async function save(andNew: boolean, scope?: SeriesScope) {
    if (writeInFlight.current) return;
    if (!runClientValidation()) return;
    writeInFlight.current = true;
    const shared = changedSharedFields();
    if (editing && orgSlug && shared.length && !scope) {
      let series: Awaited<ReturnType<typeof fetchSeries>>;
      try {
        series = await fetchSeries(orgSlug, config.module, editing.id);
      } catch (error) {
        // Without the answer nobody would be asked whether the later occurrences change too.
        writeInFlight.current = false;
        const signedOut = isAppError(error) && error.code === "unauthenticated";
        setBannerMessage(t(signedOut ? "records.form.sessionExpired" : "records.series.unknown"));
        return;
      }
      if (series?.upcoming) {
        writeInFlight.current = false;
        setSeriesQuestion({ andNew });
        return;
      }
    }
    setErrors({});
    setBannerMessage(null);
    setFailedFill(null);
    let leaving = false;
    try {
      const payload = formPayload(
        fields.filter((field) => !isHidden(field.apiName)),
        values,
        editing ? baseline : undefined,
      );
      const input = subformField
        ? { ...payload, ...pickLineItemExtras(values), ...headerPayload(values) }
        : payload;
      const saved = editing
        ? await update.mutateAsync({ id: editing.id, input })
        : await create.mutateAsync(input);
      if (editing && orgSlug && scope === "later" && shared.length) {
        try {
          await applyToSeries(orgSlug, config.module, editing.id, shared);
          refreshModuleLists();
        } catch {
          setBannerMessage(t("records.series.partial"));
          return;
        }
      }
      if (andNew && rules.followUp && config.paths.createIn) {
        leaving = true;
        setSavedAndLeaving(true);
        leaveTo(config.paths.createIn(rules.followUp.module, rules.followUp.params(values)));
      } else if (andNew) {
        const next = emptyValues();
        setValues(next);
        setLookupModules({});
        setLinesVersion((version) => version + 1);
        setDirtyBaseline({ ...next });
        leaveTo(config.paths.create);
      } else {
        leaving = true;
        setSavedAndLeaving(true);
        leaveTo(config.paths.detail(saved.id));
      }
    } catch (error) {
      if (isAppError(error) && error.code === "unauthenticated") {
        setBannerMessage(t("records.form.sessionExpired"));
        return;
      }
      const fieldMessages = formSaveFieldErrors(error);
      if (fieldMessages) {
        errorFocusPending.current = true;
        setErrors(fieldMessages);
        // A message about a field that is not on the form has to be read somewhere too.
        const elsewhere = Object.entries(fieldMessages).flatMap(([name, message]) => {
          const field = name.split(/[[.]/)[0] ?? name;
          return byName.has(field) && !isHidden(field) ? [] : [message];
        });
        if (elsewhere.length) setBannerMessage([...new Set(elsewhere)].join(" "));
        return;
      }
      if (error instanceof SchemaRevisionMismatchError) setSchemaChanged(true);
      const message = formSaveBannerMessage(error);
      if (message) setBannerMessage(message);
    } finally {
      if (!leaving) writeInFlight.current = false;
    }
  }

  function row(field: FieldDefinition, column: FormRowColumn, parent?: FieldDefinition): ReactNode {
    const addressRules = addressRulesList(rules);
    if (
      rules.omitted?.includes(field.apiName) ||
      field.apiName === rules.prefix?.prefix ||
      isHidden(field.apiName)
    )
      return null;
    const label = adapter.getNamedLabel(
      rules.labelOverrides?.[field.apiName] ?? (parent ? addressLabel(field, parent) : field.label),
      field.custom,
    );
    const id = `record-form-${field.apiName}`;
    if (subformField && LINE_ITEM_HEADER_FIELDS.includes(field.apiName)) return null;
    if (field.apiName === PRICE_RANGES_FIELD) {
      return (
        <div key={field.apiName} data-form-field={field.apiName} data-form-type="subform">
          <PriceRangesField
            key={linesVersion}
            field={field.apiName}
            title={field.label}
            value={values[field.apiName]}
            disabled={saving}
            errors={errors}
            onChange={(next) => change(field.apiName, next)}
          />
        </div>
      );
    }
    if (field.subform)
      return (
        <div key={field.apiName} data-form-field={field.apiName} data-form-type="subform">
          <SubformField
            key={linesVersion}
            field={{ ...field, required: isRequired(field) }}
            title={label}
            value={values[field.apiName] ?? null}
            disabled={saving}
            errors={errors}
            onChange={(next) => change(field.apiName, next)}
            users={users}
            ownerNames={ownerNames}
            currency={values}
            currencyPrefix={recordCurrencySymbol(orgFormat, values) ?? config.currencyPrefix}
          />
        </div>
      );
    if (field.dataType === "subform") {
      return (
        <div key={field.apiName} data-form-field={field.apiName} data-form-type="subform">
          <LineItemsField
            key={linesVersion}
            field={field.apiName}
            title={field.label}
            values={values}
            disabled={saving}
            errors={errors}
            onChange={changeMany}
          />
        </div>
      );
    }
    if (field.dataType === "profileimage") {
      if (!config.profileImageLaterModule) {
        return (
          <div key={field.apiName} data-form-field={field.apiName} data-form-type={field.dataType}>
            <FieldInput field={field} value={null} onChange={() => {}} />
          </div>
        );
      }
      const ModuleIcon = config.profileImageIcon;
      return (
        <div key={field.apiName} data-form-field={field.apiName} data-form-type={field.dataType}>
          <Button
            type="button"
            variant="ghost"
            size="md"
            laterModule={config.profileImageLaterModule}
            className="record-form-profile-image"
            aria-label={field.label}
          >
            {ModuleIcon ? (
              <ModuleIcon aria-hidden className="record-form-profile-image__glyph" />
            ) : (
              <span className="record-profile">
                <Icons.recordPortraitSilhouette
                  aria-hidden
                  className="record-profile-silhouette h-full w-full"
                />
              </span>
            )}
          </Button>
        </div>
      );
    }
    if (addressRules.some((rule) => rule.longitude === field.apiName)) return null;
    const lookupTargets = lookupTargetModules(field);
    const labelLookup =
      config.variant === "activity" &&
      field.dataType === "lookup" &&
      rules.lookupLabelFields?.includes(field.apiName);
    const value = values[field.apiName];
    const referenceModule =
      typeof value === "object" && value !== null && "module" in value
        ? String(value.module)
        : undefined;
    const lookupModule = labelLookup
      ? (referenceModule ?? lookupModules[field.apiName] ?? lookupTargets[0])
      : undefined;
    let input: ReactNode;
    const latitudeRule = addressRules.find((rule) => rule.latitude === field.apiName);
    if (latitudeRule) {
      const address = latitudeRule;
      const longitude = byName.get(address.longitude);
      const coordinates = metadata.fields.find((item) => item.apiName === address.coordinates);
      input = (
        <CoordinatesInput
          hideClearAction
          id={id}
          label={
            coordinates && parent
              ? addressLabel(coordinates, parent)
              : t(RECORD_FORM_COPY.coordinatesFallback)
          }
          latitudeLabel={label}
          longitudeLabel={
            longitude && parent
              ? addressLabel(longitude, parent)
              : t(RECORD_FORM_COPY.longitudeFallback)
          }
          latitude={numberEntry(values[field.apiName])}
          longitude={numberEntry(values[address.longitude])}
          disabled={saving || field.readOnly || longitude?.readOnly}
          longitudeId={`record-form-${address.longitude}`}
          longitudeErrorMessage={errors[address.longitude]}
          errorMessage={errors[field.apiName]}
          onChange={(next) => {
            change(field.apiName, next.latitude);
            change(address.longitude, next.longitude);
          }}
        />
      );
      return (
        <div key={field.apiName} data-form-field={field.apiName}>
          <FormRow
            label={
              coordinates && parent
                ? addressLabel(coordinates, parent)
                : t(RECORD_FORM_COPY.coordinatesFallback)
            }
            controlId={id}
            column={column}
          >
            {input}
          </FormRow>
        </div>
      );
    }
    const prefix =
      rules.prefix?.field === field.apiName ? byName.get(rules.prefix.prefix) : undefined;
    if (prefix) {
      input = (
        <PrefixInput
          id={id}
          hideLabel
          label={label}
          name={field.apiName}
          value={textValue(values[field.apiName])}
          isRequired={field.required}
          isDisabled={saving || field.readOnly}
          maxLength={field.maxLength}
          validationBehavior="aria"
          isInvalid={Boolean(errors[field.apiName])}
          errorMessage={errors[field.apiName]}
          onChange={(next) => change(field.apiName, next || null)}
          prefixId={`record-form-${prefix.apiName}`}
          prefixDisabled={saving || prefix.readOnly}
          prefixErrorMessage={errors[prefix.apiName]}
          prefixLabel={prefix.label}
          prefixValue={textValue(values[prefix.apiName]) || null}
          options={prefix.picklist ?? []}
          onPrefixChange={(next) => {
            if (!prefix.readOnly) change(prefix.apiName, next);
          }}
        />
      );
    } else if (rules.inputs?.[field.apiName]) {
      const Input = rules.inputs[field.apiName] as ComponentType<FormInputProps>;
      input = (
        <Input
          id={id}
          field={{ ...field, label }}
          value={values[field.apiName] ?? null}
          values={values}
          onChange={(next) => change(field.apiName, next)}
          errorMessage={errors[field.apiName]}
          disabled={saving || field.readOnly}
        />
      );
    } else if (rules.durationFields?.includes(field.apiName)) {
      input = (
        <DurationInput
          id={id}
          field={{ ...field, label }}
          value={values[field.apiName] ?? null}
          onChange={(next) => change(field.apiName, next)}
          errorMessage={errors[field.apiName]}
          disabled={saving || field.readOnly}
        />
      );
    } else {
      const stateRule = addressRules.find((rule) => rule.state === field.apiName);
      const countryRule = addressRules.find((rule) => rule.country === field.apiName);
      const emptyCountry = stateRule && !values[stateRule.country];
      const isState = Boolean(stateRule);
      input = (
        <FieldInput
          id={id}
          hideLabel
          variant={config.variant}
          lookupModule={lookupModule}
          suppressPolymorphicPrefix={rules.suppressLookupPrefix?.includes(field.apiName)}
          field={{
            ...dependent.offered(
              activeCurrencies(field, orgFormat, values[field.apiName]),
              // The form does not have to show the parent of a field.
              { ...(intent === "edit" ? sourceRecord?.fields : {}), ...values },
            ),
            label,
          }}
          value={isState && emptyCountry ? null : (values[field.apiName] ?? null)}
          onChange={(next) => change(field.apiName, next)}
          errorMessage={errors[field.apiName]}
          disabled={saving}
          users={users}
          onOpenPicker={
            field.apiName === rules.owner && config.renderOwnerPicker
              ? () => {
                  pickerTrigger.current = document.activeElement as HTMLElement;
                  setPickerOpen(true);
                }
              : undefined
          }
          searchable={
            Boolean(countryRule && field.apiName === countryRule.country) ||
            isState ||
            Boolean(rules.searchablePicklists?.includes(field.apiName))
          }
          options={isState && emptyCountry ? [] : undefined}
          textPrefix={rules.textPrefixes?.[field.apiName]}
          suggestions={rules.textSuggestions?.[field.apiName]}
          numberLimits={rules.numberLimits?.[field.apiName]}
          lookupPicker={rules.lookupPickers?.[field.apiName]}
          lookupOwnerNames={ownerNames}
          dateOnly={Boolean(
            rules.allDay?.fields.includes(field.apiName) && values[rules.allDay.flag] === true,
          )}
          dueDate={typeof values.Due_Date === "string" ? values.Due_Date : null}
          participantModules={rules.participantModules?.[field.apiName]}
          laterModule={rules.laterModuleFields?.[field.apiName]}
          currencyPrefix={
            field.apiName === rules.currency ||
            rules.currencies?.includes(field.apiName) ||
            values[CURRENCY_FIELD]
              ? (recordCurrencySymbol(orgFormat, values) ?? config.currencyPrefix)
              : undefined
          }
          currencyHelp={rules.currencyHelp?.[field.apiName]}
          currencyInformation={
            field.apiName === rules.currency || rules.currencies?.includes(field.apiName)
              ? t(RECORD_FORM_COPY.currencyInformation)
              : undefined
          }
        />
      );
      if (field.apiName === rules.owner)
        input = (
          <div>
            {input}
            <OwnerThresholdNotice
              module={config.module}
              recordId={intent === "edit" ? sourceRecord?.id : undefined}
              ownerId={textValue(values[rules.owner]) || null}
              currentOwnerId={intent === "edit" ? textValue(baseline[rules.owner]) : null}
              users={users}
            />
          </div>
        );
    }
    return (
      <div
        key={field.apiName}
        data-form-field={field.apiName}
        data-form-type={field.dataType}
        data-form-toggle-subdued={rules.subduedToggles?.includes(field.apiName) || undefined}
      >
        <FormRow
          labelControl={
            labelLookup ? (
              <>
                {rules.labelOverrides?.[field.apiName] ? (
                  <span className="record-form-row__label-text">{label}</span>
                ) : null}
                <RecordChoice
                  id={`${id}-module`}
                  label={t("recordUi.filters.moduleOf", { label })}
                  hideLabel
                  value={lookupModule ?? null}
                  options={lookupTargets.map((module) => ({
                    value: module,
                    label: adapter.getModuleSingular(module, moduleSingularLabel(module)),
                  }))}
                  searchable={lookupTargets.length > 2}
                  disabled={saving || field.readOnly}
                  onChange={(next) => {
                    if (!next || next === lookupModule) return;
                    setLookupModules((current) => ({ ...current, [field.apiName]: next }));
                    change(field.apiName, null);
                  }}
                />
              </>
            ) : undefined
          }
          label={
            language === "en" && rules.labelLines?.[field.apiName]
              ? rules.labelLines[field.apiName]?.map((line) => (
                  <span className="record-form-label-line" key={line}>
                    {line}
                  </span>
                ))
              : label
          }
          hint={field.tooltip}
          controlId={id}
          column={column}
          required={isRequired(field)}
        >
          {input}
        </FormRow>
      </div>
    );
  }

  return (
    <div ref={rootRef}>
      {config.inventoryChrome && config.variant !== "activity" ? (
        <RecordFormClientScriptTab />
      ) : null}
      <RecordFormShell
        variant={config.variant}
        layout={
          config.variant === "activity" && config.module === "Calls"
            ? "call"
            : config.module === "Solutions"
              ? "solutions"
              : undefined
        }
        title={title}
        formAriaLabel={title}
        titleAccessory={config.inventoryChrome ? <RecordFormEditPageLayoutLink /> : undefined}
        actionLabels={{
          cancel: t("common.actions.cancel"),
          saveAndNew: rules.followUp
            ? recordLabel(rules.followUp.label)
            : t("common.actions.saveAndNew"),
          save: t("common.actions.save"),
        }}
        errorBanner={
          failedFill !== null && !bannerMessage ? (
            <FormErrorBanner>{t("records.form.fillFailed", { field: failedFill })}</FormErrorBanner>
          ) : bannerMessage ? (
            <FormErrorBanner>
              {bannerMessage}
              {schemaChanged ? (
                <Button
                  variant="secondary"
                  isDisabled={refreshingSchema}
                  onPress={() => {
                    void refreshFields();
                  }}
                >
                  {t("records.form.refreshFields")}
                </Button>
              ) : null}
            </FormErrorBanner>
          ) : null
        }
        disabled={saving}
        onCancel={requestCancel}
        onSave={() => {
          void save(false);
        }}
        onSaveAndNew={() => {
          void save(true);
        }}
        onSubmit={(event) => {
          event.preventDefault();
          void save(false);
        }}
      >
        {blueprint && labelsByField.has(blueprint.field) && (
          <Alert>
            {t("blueprints.run.locked", {
              field: labelsByField.get(blueprint.field) ?? "",
              name: blueprint.name,
            })}
          </Alert>
        )}
        {sections.map((section) => {
          if (rules.omittedSections?.includes(section.label)) return null;
          if (dynamic?.hiddenSections?.includes(section.label)) return null;
          const placed = section.columns.map((column) =>
            column.filter((field) => byName.has(field.apiName)),
          );
          const sectionFields = placed.flat();
          // The rows of a subform need the whole width, below the other fields.
          const columns = placed.map((column) => column.filter((field) => !field.subform));
          const subforms = sectionFields
            .filter((field) => field.subform)
            .map((field) => row(field, "full"));
          if (sectionFields.length && sectionFields.every((field) => isHidden(field.apiName)))
            return null;
          const sectionFieldNames = new Set(sectionFields.map((field) => field.apiName));
          const addressRules = addressRulesList(rules);
          const groupsInSection = addressRules.flatMap((rule) => {
            const parent = byName.get(rule.field);
            if (!parent || !sectionFieldNames.has(parent.apiName)) return [];
            const subfieldApiNames = orderedAddressSubfieldApiNames(
              parent.apiName,
              rule,
              sectionFieldNames,
            );
            if (subfieldApiNames.length && subfieldApiNames.every(isHidden)) return [];
            return [{ parent, rule, subfieldApiNames }];
          });
          if (sectionFields.length === 0 && groupsInSection.length === 0) return null;
          if (groupsInSection.length > 0) {
            const copyGroups = groupsInSection.map((group) => ({
              id: group.parent.apiName,
              label: group.parent.label,
              subfieldApiNames: group.subfieldApiNames,
            }));
            return (
              <FormSection
                key={section.label}
                title={adapter.getLayoutSectionLabel(metadata.apiName, section.label)}
                layout="single"
                headerEnd={
                  groupsInSection.length === 2 ? (
                    <CopyAddressMenu
                      groups={copyGroups}
                      disabled={saving}
                      onCopy={(fromId, toId) => {
                        const from = copyGroups.find((group) => group.id === fromId);
                        const to = copyGroups.find((group) => group.id === toId);
                        if (!from || !to) return;
                        const writes: Record<string, FieldValue> = {};
                        for (let index = 0; index < from.subfieldApiNames.length; index++) {
                          const source = from.subfieldApiNames[index];
                          const target = to.subfieldApiNames[index];
                          if (!source || !target) continue;
                          const targetField = byName.get(target);
                          if (targetField?.readOnly) continue;
                          writes[target] = values[source] ?? null;
                        }
                        if (Object.keys(writes).length === 0) return;
                        setValues((previous) => ({ ...previous, ...writes }));
                        setErrors((previous) => {
                          const next = { ...previous };
                          for (const key of Object.keys(writes)) delete next[key];
                          return next;
                        });
                      }}
                    />
                  ) : undefined
                }
              >
                <AddressFieldGroups
                  groups={groupsInSection.map((group) => ({
                    parent: group.parent,
                    subfieldApiNames: group.subfieldApiNames,
                  }))}
                  disabled={saving}
                  renderGroupFields={(parent) => {
                    const group = groupsInSection.find(
                      (item) => item.parent.apiName === parent.apiName,
                    );
                    if (!group) return null;
                    const fieldsByApiName = new Map(
                      sectionFields.map((field) => [field.apiName, field]),
                    );
                    return group.subfieldApiNames.map((apiName) => {
                      const field = fieldsByApiName.get(apiName);
                      return field ? row(field, "left", parent) : null;
                    });
                  }}
                  onClearGroup={(apiNames) => {
                    for (const apiName of apiNames) {
                      const field = byName.get(apiName);
                      if (field && !field.readOnly) change(apiName, null);
                    }
                  }}
                />
                {subforms}
              </FormSection>
            );
          }
          return (
            <FormSection
              key={section.label}
              title={adapter.getLayoutSectionLabel(metadata.apiName, section.label)}
              layout={columns.length === 1 ? "single" : "two-column"}
            >
              {columns.length === 1 ? (
                columns[0]?.map((field) => row(field, "full"))
              ) : (
                <FormGrid
                  left={columns[0]?.map((field) => row(field, "left"))}
                  right={columns[1]?.map((field) => row(field, "right"))}
                />
              )}
              {subforms}
            </FormSection>
          );
        })}
        {config.inventoryChrome && config.variant !== "activity" ? (
          <RecordFormInventoryFooter
            alignEnd={config.inventoryFooterEnd}
            pinBottom={config.inventoryFooterPinned}
          />
        ) : null}
      </RecordFormShell>
      <UnsavedChangesDialog
        isOpen={leaveRequest !== null}
        onOpenChange={(open) => {
          if (open) return;
          const request = leaveRequest;
          setLeaveRequest(null);
          if (request && !leaving.current) request.stay();
        }}
        onLeave={() => {
          const request = leaveRequest;
          leaving.current = true;
          setLeaveRequest(null);
          request?.leave();
        }}
      />
      {seriesQuestion ? (
        <SeriesScopeDialog
          action="edit"
          onCancel={() => setSeriesQuestion(null)}
          onChoose={(scope) => {
            setSeriesQuestion(null);
            void save(seriesQuestion.andNew, scope);
          }}
        />
      ) : null}
      {pickerOpen
        ? config.renderOwnerPicker?.({
            users,
            selectedId: textValue(values[rules.owner]),
            onCancel: closePicker,
            onDone: (id) => {
              change(rules.owner, id);
              closePicker();
            },
          })
        : null}
    </div>
  );
}

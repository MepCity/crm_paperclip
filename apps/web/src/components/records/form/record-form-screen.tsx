"use client";

import type { CanvasDefinition } from "@crm/core/canvas/model";
import { canvasState } from "@crm/core/canvas/rules";
import { isAppError, NotFoundError } from "@crm/core/errors";
import type {
  FieldDefinition,
  FieldValue,
  LinesPreview,
  ModuleMetadata,
  RecordData,
} from "@crm/core/records";
import { CURRENCY_FIELD, lookupTargetModules, withAddressParts } from "@crm/core/records";
import { PRICE_RANGES_FIELD } from "@crm/core/records/price-books";
import { isRestrictedId } from "@crm/core/records/restricted";
import { sameDiscount, sameWriteValue } from "@crm/core/records/write-conflict";
import type { WizardButton } from "@crm/core/wizards/model";
import dynamic from "next/dynamic";
import { type ComponentType, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useRecordConflict } from "@/components/records/conflict/use-record-conflict";
import { useModuleSetup } from "@/components/records/detail/setup/use-module-setup";
import { useValidationTexts } from "@/components/records/form/use-validation-texts";
import { useRecordLock } from "@/components/records/locking/record-lock";
import { RecordNotFoundMessage } from "@/components/shell/not-found-message";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import type { ModuleKey } from "@/components/ui/later-module";
import { RecordChoice } from "@/components/ui/record-choice";
import { english, type MessageKey } from "@/i18n/catalogs";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useRecordLabel } from "@/i18n/record-labels";
import {
  useCreateRecord,
  useModule,
  useRecord,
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
import { rememberSettingsReturn } from "@/lib/settings-return";
import { useRecordApproval } from "@/modules/approvals/record-approval-notice";
import { useRecordBlueprint } from "@/modules/blueprints/record-blueprint";
import { type FormCanvasField, formPlacement } from "@/modules/canvas/form/placement";
import { useFormCanvas } from "@/modules/canvas/form/use-form-canvas";
import { textIn } from "@/modules/canvas/render/text";
import type { CanvasChoice } from "@/modules/canvas/view-choice";
import { useFormScripts } from "@/modules/client-code/use-form-scripts";
import { FunctionAnswer, useFunctionRun } from "@/modules/custom-actions/function-run";
import { ButtonRow, useCustomButtons } from "@/modules/custom-actions/placed-buttons";
import { useWizardApi } from "@/modules/wizards/use-wizard-api";
import { useWizardForm } from "@/modules/wizards/use-wizard-form";
import { WizardElement } from "@/modules/wizards/wizard-element";
import {
  mergedMessage,
  WizardChoice,
  WizardFooter,
  WizardMessage,
  WizardNotice,
  WizardProgress,
  WizardScreenBody,
  WizardSummary,
} from "@/modules/wizards/wizard-form";
import type { WizardUse } from "@/server/wizard-use";
import { formatFieldValue } from "../field-format";
import { RecordFilesProvider } from "../files/record-files-context";
import { hasUploads } from "../files/uploading";
import {
  cloneLineItems,
  headerFromValues,
  LINE_ITEM_EXTRA_FIELDS,
  LINE_ITEM_HEADER_FIELDS,
  LineItemsField,
  pickLineItemExtras,
  ReviewLinesDialog,
  rowsFromValue,
  storedLineItemExtras,
  suggestedLines,
  validateLineItems,
} from "../line-items";
import { isMaskText, RecordMasksProvider } from "../masked-values";
import { type SeriesScope, SeriesScopeDialog } from "../series/series-scope-dialog";
import { fetchSeries, hasSeries } from "../series/use-series";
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
import { focusInvalidField, invalidControlSelector } from "./focus-invalid-field";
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
  offeredValues,
  resolveFormRules,
  shiftedRangeEnds,
  stageProbabilityWrite,
  textValue,
} from "./form-model";
import { FormRow, type FormRowColumn } from "./form-row";
import {
  fieldConflict,
  fieldConflictSummary,
  formSaveBannerMessage,
  formSaveFieldErrors,
} from "./form-save-error";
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

/** Every part of an address, in the same order for each address of a form. */
const allSubfields = (rule: AddressFormRule): readonly string[] =>
  rule.subfields ??
  addressSubfieldApiNames(rule.field).filter((apiName) => apiName !== rule.coordinates);

const orderedAddressSubfieldApiNames = (
  rule: AddressFormRule,
  sectionFieldNames: ReadonlySet<string>,
): string[] => allSubfields(rule).filter((apiName) => sectionFieldNames.has(apiName));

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

/** Only a form with a design loads what draws designs. */
const DesignedForm = dynamic(() =>
  import("@/modules/canvas/form/designed-form").then((module) => module.DesignedForm),
);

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
    /** This page with another wizard, or with `standard` for the form without one. */
    wizard?: (choice: string) => string;
  };
  /** The wizards offered here and the one the form is filled in with. */
  wizards?: WizardUse;
  navigate: (path: string) => void;
  currencyPrefix?: string;
  sectionColumnOverrides?: Readonly<Record<string, readonly (readonly string[])[]>>;
  inventoryChrome?: boolean;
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
  /** Only the full module route can resolve an assigned design. */
  canvasOrgSlug?: string;
  canvasDefinition?: CanvasDefinition;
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
  const { wizard, draft } = props.config.wizards ?? {};
  // Asked together with the rest, so that a form without a design opens as fast as before.
  const canvas = useFormCanvas(wizard ? undefined : props.canvasOrgSlug, props.config.module);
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
  const rawMetadata = metadata.data;
  const formUsers = users.data;

  const renderForm = (canvasDefinition?: CanvasDefinition) => (
    <RecordFilesProvider
      module={props.config.module}
      recordId={props.cloneSourceId ?? props.recordId}
      draftId={draft?.id}
    >
      <RecordMasksProvider module={props.config.module} record={record.data}>
        <LoadedRecordForm
          key={wizard ? `${formKey}:${wizard.id}:${draft?.id ?? ""}` : formKey}
          {...props}
          canvas={props.canvasOrgSlug ? canvas : undefined}
          canvasDefinition={canvasDefinition}
          intent={intent}
          refreshMetadata={async () => {
            const result = await metadata.refetch();
            if (result.error) throw result.error;
          }}
          metadata={rawMetadata}
          sourceRecord={needsRecord ? record.data : undefined}
          users={formUsers.map((user) => ({
            id: user.userId,
            name: user.name,
            email: user.email,
          }))}
        />
      </RecordMasksProvider>
    </RecordFilesProvider>
  );
  return props.canvasOrgSlug && !wizard ? (
    <AssignedForm canvas={canvas} render={renderForm} />
  ) : (
    renderForm(wizard ? undefined : props.canvasDefinition)
  );
}

function AssignedForm({
  canvas,
  render,
}: {
  canvas: CanvasChoice;
  render: (definition?: CanvasDefinition) => ReactNode;
}) {
  const t = useUiTranslations();
  const [opened, setOpened] = useState(false);
  if (!opened && !canvas.loading) setOpened(true);
  if (!opened && canvas.loading) return <p role="status">{t("common.formLoading")}</p>;
  return render(canvas.standard ? undefined : canvas.design?.definition);
}

function LoadedRecordForm({
  config,
  canvas,
  canvasDefinition,
  currentUserId,
  intent,
  metadata: rawMetadata,
  sourceRecord,
  users,
  refreshMetadata,
}: RecordFormScreenProps & {
  canvas?: CanvasChoice;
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
  const setup = useModuleSetup(orgSlug ?? "", config.module);
  const editedId = intent === "edit" ? sourceRecord?.id : undefined;
  const blueprint = useRecordBlueprint(orgSlug, config.module, editedId);
  // Buttons in wizards are a place of their own, which this CRM does not offer.
  const [customButtons, buttonWindow] = useCustomButtons(
    config.wizards?.wizard ? null : orgSlug,
    config.module,
  );
  const lock = useRecordLock(orgSlug, metadata, editedId ? sourceRecord : undefined);
  const approval = useRecordApproval(orgSlug, config.module, editedId);
  /** The fields the record's lock keeps, as one text so that it only changes with them. */
  const heldFields = metadata.fields
    .flatMap(({ apiName }) =>
      lock.holds(apiName) ||
      approval?.canEdit === false ||
      (approval?.editableFields && !approval.editableFields.includes(apiName))
        ? [apiName]
        : [],
    )
    .join(" ");
  const rules = useMemo(() => {
    const resolved = resolveFormRules(config.rules, { mode, metadata, record: sourceRecord });
    if (!blueprint && !heldFields) return resolved;
    return {
      ...resolved,
      readOnlyFields: [
        ...(resolved.readOnlyFields ?? []),
        ...(blueprint ? [blueprint.field] : []),
        ...(heldFields ? heldFields.split(" ") : []),
      ],
    };
  }, [config.rules, mode, metadata, sourceRecord, blueprint, heldFields]);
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
      ? rules.defaultValues(metadata, { timeZone: orgFormat.timeZone, t })
      : rules.defaultValues;
  const dependent = useDependentFields(metadata);
  const emptyValues = () => {
    const started = startedValues();
    // A default that the default of its parent does not offer is not a value to start with.
    return { ...started, ...dependent.cleared(started, started).writes };
  };
  const startedValues = () => {
    const started = initialFormValues(fields, {
      [rules.owner]: currentUserId,
      ...offeredValues(fields, ruleDefaults),
      // What the organization set on a field comes before what the module starts with.
      ...defaultFormValues(fields, orgFormat.timeZone),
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
  const [seenOnOpen] = useState(() => sourceRecord?.fields ?? {});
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
  const [typed, setValues] = useState(() => ({
    ...(intent === "create" && !cloneSeed
      ? emptyValues()
      : intent === "edit" && config.editIntent?.set
        ? { ...baseline, ...config.editIntent.set }
        : baseline),
    ...config.wizards?.draft?.values,
  }));
  const wizard = useWizardForm(config.wizards, {
    metadata,
    rules,
    fields,
    mode,
    values: typed,
    stored: intent === "edit" ? sourceRecord?.fields : undefined,
    runtime: {
      userId: currentUserId,
      timeZone: orgFormat.timeZone,
      fiscalYear: orgFormat.fiscalYear,
    },
  });
  // A value that a rule of the wizard sets stands in for what was typed while the rule is met.
  const values: typeof typed = wizard
    ? { ...typed, ...Object.fromEntries(wizard.state.set) }
    : typed;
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
    layoutRuled.hidden.has(apiName) ||
    (dynamic?.hidden?.includes(apiName) ?? false) ||
    (wizard?.state.hidden.has(apiName) ?? false);
  const isRequiredByRules = (field: FieldDefinition) =>
    layoutRuled.required.has(field.apiName) ||
    wizard?.state.required.has(field.apiName) ||
    (dynamic?.required?.[field.apiName] ?? field.required);
  const scripts = useFormScripts({
    // The pages of a wizard have no scripts.
    orgSlug: config.wizards?.wizard ? undefined : (orgSlug ?? undefined),
    module: config.module,
    page: intent,
    typed,
    now: () => ({
      fields: fields.filter(
        ({ apiName }) => !isHidden(apiName) && !rules.omitted?.includes(apiName),
      ),
      values: valuesRef.current,
      label: (field) => labelsByField.get(field.apiName) ?? field.label,
      required: isRequiredByRules,
      info: {
        kind: intent,
        module: config.module,
        recordId: editedId ?? null,
        user: { id: currentUserId, name: users.find(({ id }) => id === currentUserId)?.name ?? "" },
      },
      write: writeFromScript,
      mark: (name, message) =>
        setErrors(({ [name]: _cleared, ...rest }) =>
          message ? { ...rest, [name]: message } : rest,
        ),
    }),
  });
  const isRequired = (field: FieldDefinition) =>
    isRequiredByRules(field) || scripts.required.has(field.apiName);
  const scriptHidden = withAddressParts(scripts.hidden, byName);
  const scriptLocked = withAddressParts(scripts.locked, byName);
  // A field with an error comes back, so that nobody is held up by one they cannot reach.
  const isPutAway = (apiName: string) =>
    isHidden(apiName) || (scriptHidden.has(apiName) && !errors[apiName]);
  const isLocked = (apiName: string) =>
    (wizard?.state.locked.has(apiName) ?? false) || (scriptLocked.has(apiName) && !errors[apiName]);
  const [lookupModules, setLookupModules] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const canvasAddressParts = useMemo(() => {
    const parents = new Map<string, string>();
    if (!canvasDefinition) return parents;
    const declared = new Set(
      Object.values(canvasDefinition.nodes).flatMap((part) =>
        part.type === "field" ? [part.field] : [],
      ),
    );
    for (const rule of addressRulesList(rules)) {
      if (!declared.has(rule.field)) continue;
      for (const child of orderedAddressSubfieldApiNames(
        rule,
        new Set(fields.map(({ apiName }) => apiName)),
      )) {
        if (!declared.has(child)) parents.set(child, rule.field);
      }
    }
    return parents;
  }, [canvasDefinition, fields, rules]);
  const subformField = fields.find(hasProductLines);
  const errorFields = useMemo(
    () =>
      new Set(
        Object.keys(errors).map((name) => {
          const root = name.split(/[[.]/)[0] ?? name;
          const control =
            rules.prefix?.prefix === root
              ? rules.prefix.field
              : // The totals stand under the lines.
                subformField &&
                  [...LINE_ITEM_HEADER_FIELDS, ...LINE_ITEM_EXTRA_FIELDS].includes(root)
                ? subformField.apiName
                : (addressRulesList(rules).find(({ longitude }) => longitude === root)?.latitude ??
                  root);
          return canvasAddressParts.get(control) ?? control;
        }),
      ),
    [errors, rules, canvasAddressParts, subformField],
  );
  const [recovered, setRecovered] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (!canvasDefinition || !errorFields.size) return;
    setRecovered((previous) =>
      [...errorFields].some((name) => !previous.has(name))
        ? new Set([...previous, ...errorFields])
        : previous,
    );
  }, [canvasDefinition, errorFields]);
  const placement =
    canvasDefinition && !wizard
      ? formPlacement(
          canvasDefinition,
          canvasState(
            canvasDefinition,
            {
              id: sourceRecord?.id ?? "",
              fields: Object.fromEntries(
                fields.map((field) => [
                  field.apiName,
                  normalizeFormValue(field, values[field.apiName]),
                ]),
              ),
            },
            { userId: currentUserId, now: new Date(), timeZone: orgFormat.timeZone, stored: true },
            byName,
          ),
          fields,
          (name) => isPutAway(name),
          isRequired,
          errorFields,
          recovered,
        )
      : undefined;
  // Composite controls edit their companion fields through the same normal input.
  const availableOnDesign = (name: string) => {
    if (!placement) return true;
    const field =
      rules.prefix?.prefix === name
        ? rules.prefix.field
        : (addressRulesList(rules).find((rule) => rule.longitude === name)?.latitude ?? name);
    return (
      placement.placed.has(field) ||
      placement.placed.has(canvasAddressParts.get(field) ?? field) ||
      placement.fallback.some((one) => one.apiName === field)
    );
  };
  /** Set while somebody looks at what the product rules do to the lines before saving. */
  const [lineReview, setLineReview] = useState<
    | (Pick<LinesPreview, "changes" | "suggestions"> & {
        andNew: boolean;
        scope: SeriesScope | undefined;
        offered: ReadonlySet<string>;
      })
    | null
  >(null);
  const [seriesQuestion, setSeriesQuestion] = useState<{ andNew: boolean } | null>(null);
  const [refreshingSchema, setRefreshingSchema] = useState(false);
  const [schemaChanged, setSchemaChanged] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [leaveRequest, setLeaveRequest] = useState<LeaveRequest | null>(null);
  const leaving = useRef(false);
  const [dirtyBaseline, setDirtyBaseline] = useState(() => ({ ...typed }));
  const rootRef = useRef<HTMLDivElement>(null);
  const pickerTrigger = useRef<HTMLElement | null>(null);
  const writeInFlight = useRef(false);
  const errorFocusPending = useRef(false);
  const recordService = useOptionalClientRecordService();
  const create = useCreateRecord(config.module, intent === "clone" ? sourceRecord?.id : undefined);
  const update = useUpdateRecord(config.module);
  const conflict = useRecordConflict();
  // After a save that leaves the form, the form stays locked until the next page shows: a second
  // Save in between would write the record again.
  const [savedAndLeaving, setSavedAndLeaving] = useState(false);
  const wizardApi = useWizardApi(rawMetadata);
  const wizardFunctions = useFunctionRun(() => {});
  const [wizardBusy, setWizardBusy] = useState(false);
  /** The save button whose summary is open. */
  const [confirming, setConfirming] = useState<WizardButton | null>(null);
  const [thanks, setThanks] = useState<{
    text: string;
    id: string;
    results: NonNullable<Awaited<ReturnType<typeof wizardApi.submit>>["functionResults"]>;
  } | null>(null);
  const [draftNote, setDraftNote] = useState("");
  /** The save waits for the scripts of the page, and then goes on with what they changed. */
  const [scriptBusy, setScriptBusy] = useState(false);
  const [checkedSave, setCheckedSave] = useState<{ andNew: boolean } | null>(null);
  const saving =
    create.isPending || update.isPending || wizardBusy || savedAndLeaving || scriptBusy;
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
        const key = rules.fieldLabelKeys?.[field.apiName];
        labels.set(
          field.apiName,
          key && !field.custom
            ? t(key)
            : adapter.getNamedLabel(
                rules.labelOverrides?.[field.apiName] ??
                  (parent ? addressLabel(field, parent) : field.label),
                field.custom,
              ),
        );
      }
    }
    return labels;
  }, [sections, rules, fields, t, adapter]);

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
          if (control && !control.matches(":disabled")) {
            focusInvalidField(control);
            break;
          }
        }
        if (
          !Object.keys(errors).some(
            (name) =>
              name === fieldName ||
              name.startsWith(`${fieldName}[`) ||
              name.startsWith(`${fieldName}.`),
          )
        )
          continue;
        const inputSelector =
          "input:not(:disabled),textarea:not(:disabled),select:not(:disabled),button:not(:disabled)";
        const control =
          row.querySelector<HTMLElement>(invalidControlSelector) ??
          row.querySelector<HTMLElement>(inputSelector);
        if (!control) continue;
        focusInvalidField(control);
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

  function headerPayload(current: Record<string, FieldValue | undefined>) {
    return {
      Discount: current.Discount ?? 0,
      Adjustment: current.Adjustment ?? 0,
    } as Record<string, FieldValue>;
  }
  const sameHeaderTax = (given: typeof values) =>
    sameWriteValue(
      { apiName: "Header_Tax", dataType: "multiselectpicklist" },
      given.Header_Tax,
      baseline.Header_Tax,
    );
  /** What differs since it was last on view. Another view that leaves it out saves it as well. */
  const changedOnView = useRef(new Set<string>());
  if (editing) {
    const onView = fields.filter(({ apiName }) => availableOnDesign(apiName));
    const changed = new Set(Object.keys(formPayload(onView, values, baseline)));
    const sameTotals =
      sameDiscount(values, baseline) &&
      (values.Adjustment ?? 0) === (baseline.Adjustment ?? 0) &&
      sameHeaderTax(values);
    if (subformField && !sameTotals) changed.add(subformField.apiName);
    // What was put back counts no more; what is not on view keeps its place.
    for (const { apiName } of onView)
      if (changed.has(apiName)) changedOnView.current.add(apiName);
      else changedOnView.current.delete(apiName);
  }
  const isWritten = (name: string) =>
    !editing || availableOnDesign(name) || changedOnView.current.has(name);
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

  /** Values a script sets, with the fields that follow them. Returns all of them. */
  function writeFromScript(asked: Record<string, FieldValue>): Record<string, FieldValue> {
    const before = valuesRef.current;
    const writes = { ...asked };
    for (const [name, value] of Object.entries(asked)) {
      if (value === null) for (const child of dependentClears[name] ?? []) writes[child] ??= null;
      const probability = stageProbabilityWrite(rules, metadata, name, value);
      if (probability && !(probability.field in asked))
        writes[probability.field] = probability.value;
    }
    const cleared = dependent.cleared(before, writes);
    Object.assign(writes, cleared.writes);
    // Two scripts can answer before React draws again.
    valuesRef.current = { ...before, ...writes };
    setValues((previous) => ({ ...previous, ...writes }));
    setErrors((previous) => {
      const next = { ...previous };
      for (const key of Object.keys(writes)) delete next[key];
      return { ...next, ...cleared.notes };
    });
    return writes;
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
    const offered = Object.entries(fill(picked))
      .filter(
        ([key, next]) =>
          next !== undefined &&
          known(key) &&
          !(typeof next === "object" && next && "id" in next && isRestrictedId(next.id)),
      )
      // What somebody sees of a masked value is not that value.
      .filter(([, next]) => !isMaskText(next)) as [string, FieldValue][];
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

  /** Checks the whole form, or the named fields alone. */
  function runClientValidation(only?: ReadonlySet<string>): boolean {
    const checkedFields = only ? fields.filter((field) => only.has(field.apiName)) : fields;
    const messages = validateRecordForm(
      checkedFields
        .filter((field) => !isHidden(field.apiName))
        .map((field) => ({ ...field, required: isRequired(field) })),
      values,
      (field) => labelsByField.get(field.apiName) ?? field.label,
      validationTexts,
      editing ? baseline : undefined,
    );
    const checked = validateRanges(
      only
        ? rules.ranges?.filter(({ start, end }) => only.has(start) && only.has(end))
        : rules.ranges,
      values,
      messages,
      (apiName) => labelsByField.get(apiName) ?? apiName,
      validationTexts,
    );
    if (subformField && (!only || only.has(subformField.apiName))) {
      const previous = editing ? baseline : undefined;
      const lineErrors = validateLineItems(
        rowsFromValue(values[subformField.apiName], orgFormat, previous?.[subformField.apiName]),
        headerFromValues(values, orgFormat, previous),
        orgFormat,
        t,
      );
      // `[0].Quantity` belongs to a row; `Adjustment` and `Discount` are the document's own.
      for (const [key, message] of Object.entries(lineErrors))
        checked[key === "" || key.startsWith("[") ? `${subformField.apiName}${key}` : key] =
          message;
    }
    const ranges = checkedFields.find((field) => field.apiName === PRICE_RANGES_FIELD);
    if (ranges && !isHidden(PRICE_RANGES_FIELD))
      Object.assign(checked, priceRangeErrors(values[PRICE_RANGES_FIELD], language));
    const shown = checkedFields.filter((field) => !field.readOnly && !isHidden(field.apiName));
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
    wizard?.reveal(Object.keys(checked));
    return false;
  }

  function isDirty(): boolean {
    return !formValuesEqual(fields, typed, dirtyBaseline);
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

  /** Goes to another page, after the question when there are changes to lose. */
  function requestLeave(leave: () => void) {
    if (!isDirty()) {
      leave();
      return;
    }
    leaving.current = false;
    setLeaveRequest({ leave, stay: () => {} });
  }
  const requestCancel = (path = config.paths.cancel) => requestLeave(() => leaveTo(path));

  /** Opens a settings page that leads back to this form; undefined when there is none to open. */
  const toSettings = (path: string | null) =>
    orgSlug && path
      ? () => {
          if (saving) return;
          requestLeave(() => {
            rememberSettingsReturn(orgSlug, {
              name: title,
              href: `${window.location.pathname}${window.location.search}`,
            });
            leaveTo(path);
          });
        }
      : undefined;
  const editLayout = toSettings(setup.layouts);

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
        fields.filter((field) => !isHidden(field.apiName) && isWritten(field.apiName)),
        values,
        baseline,
      ),
    );
    // A new repeat rule replaces the later occurrences; dates and state belong to each of them.
    if (changed.includes("Recurring_Activity")) return [];
    return changed.filter((name) => name !== "Due_Date" && name !== "Status");
  }

  function showSaveError(error: unknown) {
    if (isAppError(error) && error.code === "unauthenticated") {
      setBannerMessage(t("records.form.sessionExpired"));
      return;
    }
    const fieldMessages = formSaveFieldErrors(error);
    if (fieldMessages) {
      errorFocusPending.current = true;
      setErrors(fieldMessages);
      const names = Object.keys(fieldMessages).map((name) => name.split(/[[.]/)[0] ?? name);
      wizard?.reveal(names);
      // A message about a field that is not on the form has to be read somewhere too.
      const elsewhere = Object.values(fieldMessages).filter((_, index) => {
        const field = names[index] ?? "";
        return !byName.has(field) || isHidden(field) || wizard?.asked.has(field) === false;
      });
      const duplicate = fieldConflict(error);
      const duplicateLabel =
        duplicate &&
        (labelsByField.get(duplicate.field) ??
          metadata.fields.find((field) => field.apiName === duplicate.field && field.views.view)
            ?.label);
      const summary = fieldConflictSummary(
        duplicate,
        duplicateLabel,
        t("serverErrors.messages.uniqueValue"),
      );
      if (summary) setBannerMessage(summary);
      else if (elsewhere.length) setBannerMessage([...new Set(elsewhere)].join(" "));
      return;
    }
    if (error instanceof SchemaRevisionMismatchError) setSchemaChanged(true);
    const message = formSaveBannerMessage(error);
    if (message) setBannerMessage(message);
  }

  /** What the page was opened with belongs to the record, also when no screen asks for it. */
  const isCarried = (name: string) =>
    config.createPrefill?.[name] !== undefined && wizard?.asked.has(name) === false;

  /** Leaving a screen, or keeping it as it is, would lose a file that is still on its way. */
  function waitsForUpload(): boolean {
    const field = fields.find((one) => hasUploads(one, values[one.apiName]));
    if (field)
      setBannerMessage(validationTexts.uploading(labelsByField.get(field.apiName) ?? field.label));
    return field !== undefined;
  }

  /** A button of the wizard: the next screen, the summary, or the save. */
  async function pressWizardButton(button: WizardButton) {
    if (!wizard || writeInFlight.current) return;
    setDraftNote("");
    setBannerMessage(null);
    if (button.functionCall) {
      await wizardFunctions.run(button.name, () =>
        wizardApi.runButton(
          wizard.id,
          wizard.screen.id,
          button.id,
          editing?.id ?? null,
          wizard.input,
        ),
      );
      return;
    }
    if (!button.save) {
      if (!button.link || !runClientValidation(wizard.walked)) return;
      setErrors({});
      wizard.goTo(button.link);
      return;
    }
    const way = wizard.wayOf(button);
    const written = fields.filter(({ apiName }) => way.has(apiName) || isCarried(apiName));
    if (!runClientValidation(new Set(written.map((field) => field.apiName)))) {
      setConfirming(null);
      return;
    }
    if (!confirming && (button.summary === "always" || button.summary === mode)) {
      setConfirming(button);
      return;
    }
    writeInFlight.current = true;
    setWizardBusy(true);
    setErrors({});
    let done = false;
    try {
      const payload = formPayload(
        written.filter((field) => !isHidden(field.apiName)),
        values,
        editing ? baseline : undefined,
      );
      const input =
        subformField && way.has(subformField.apiName)
          ? { ...payload, ...pickLineItemExtras(values), ...headerPayload(values) }
          : payload;
      const { id, functionResults = [] } = await wizardApi.submit(
        wizard.id,
        { token: wizard.token, button: button.id, record: editing?.id ?? null },
        input,
      );
      done = true;
      setSavedAndLeaving(true);
      if (button.message.trim() || functionResults.length)
        setThanks({
          id,
          results: functionResults,
          text: mergedMessage(button.message, (name) => {
            const field = byName.get(name);
            const shown =
              field && formatFieldValue(field, values[name] ?? null, ownerNames, orgFormat);
            return shown && "text" in shown
              ? shown.text
              : shown?.kind === "link"
                ? shown.link.text
                : "";
          }),
        });
      else leaveTo(config.paths.detail(id));
    } catch (error) {
      setConfirming(null);
      showSaveError(error);
    } finally {
      setWizardBusy(false);
      if (!done) writeInFlight.current = false;
    }
  }

  async function saveDraft() {
    if (!wizard || writeInFlight.current || waitsForUpload()) return;
    writeInFlight.current = true;
    setWizardBusy(true);
    setBannerMessage(null);
    setDraftNote("");
    const kept = fields.filter(({ apiName }) => wizard.asked.has(apiName) || isCarried(apiName));
    try {
      await wizardApi.keep(
        {
          id: wizard.token,
          wizard: wizard.id,
          record: editing?.id ?? null,
          screen: wizard.screen.id,
        },
        {
          ...formPayload(kept, typed, editing ? baseline : undefined),
          ...(subformField && wizard.asked.has(subformField.apiName)
            ? pickLineItemExtras(typed)
            : {}),
        },
      );
      setDirtyBaseline({ ...typed });
      setDraftNote(t("wizards.use.draftSaved"));
    } catch (error) {
      setBannerMessage(
        (isAppError(error) && error.code === "unauthenticated"
          ? t("records.form.sessionExpired")
          : formSaveBannerMessage(error)) ??
          Object.values(formSaveFieldErrors(error) ?? {})[0] ??
          t("wizards.use.draftFailed"),
      );
    } finally {
      setWizardBusy(false);
      writeInFlight.current = false;
    }
  }

  const wizardScreen = wizard?.screen.id;
  const openedScreen = useRef(confirming ? "" : wizardScreen);
  // The next screen starts at its top, with its first field.
  useEffect(() => {
    if (!wizardScreen || openedScreen.current === wizardScreen) return;
    openedScreen.current = wizardScreen;
    if (errorFocusPending.current) return;
    const frame = requestAnimationFrame(() => {
      rootRef.current?.scrollIntoView?.({ block: "start" });
      rootRef.current
        ?.querySelector<HTMLElement>(
          "form [data-record-form-control-slot] :is(input,textarea,button):not(:disabled)",
        )
        ?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [wizardScreen]);

  /** What the product rules will do to the lines, unless there is nothing to look at. */
  async function linesToReview(
    given: typeof values,
    offered: ReadonlySet<string>,
    shown: LinesPreview["changes"],
  ): Promise<Pick<LinesPreview, "changes" | "suggestions"> | null> {
    if (!subformField || !recordService?.previewLines || !isWritten(subformField.apiName))
      return null;
    const answer = await recordService
      .previewLines(config.module, linesDocument(given, true))
      // Saving says what is wrong.
      .catch(() => null);
    const suggestions = (answer?.suggestions ?? []).filter(
      ({ product }) => !offered.has(product.id),
    );
    const changes = answer?.changes ?? [];
    const news = changes.length > 0 && JSON.stringify(changes) !== JSON.stringify(shown);
    return answer && (news || suggestions.length) ? { changes: answer.changes, suggestions } : null;
  }

  /** The document as saving it now would send it. */
  function linesDocument(given: typeof values, withLines: boolean) {
    return {
      id: editing?.id,
      cloneFrom: intent === "clone" ? sourceRecord?.id : undefined,
      input: {
        ...formPayload(
          fields.filter(
            (one) =>
              (withLines || one !== subformField) &&
              !isHidden(one.apiName) &&
              isWritten(one.apiName),
          ),
          given,
          editing ? baseline : undefined,
        ),
        ...pickLineItemExtras(given),
      },
    };
  }

  /**
   * `checked`: the scripts of the page have agreed to this save already. They are asked before the
   * review. `reviewed`: somebody has seen what the product rules do, and what they added.
   */
  async function save(
    andNew: boolean,
    scope?: SeriesScope,
    checked = false,
    reviewed?: {
      values: typeof values;
      offered: ReadonlySet<string>;
      /** The changes somebody has seen; saving goes on when no others come up. */
      shown: LinesPreview["changes"];
      done: boolean;
    },
  ) {
    const given = reviewed?.values ?? values;
    if (writeInFlight.current) return;
    if (!checked && scripts.guardsSave()) {
      writeInFlight.current = true;
      setScriptBusy(true);
      let stopped = false;
      try {
        stopped = await scripts.stopsSave();
      } catch (error) {
        // A fault of ours in running scripts must not cost anybody their record.
        console.error("The scripts of the form could not run", error);
      }
      writeInFlight.current = false;
      setScriptBusy(false);
      // Saved after the next drawing, with the values the scripts left.
      if (!stopped) setCheckedSave({ andNew });
      return;
    }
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
      const offered = reviewed?.offered ?? new Set<string>();
      const review = reviewed?.done
        ? null
        : await linesToReview(given, offered, reviewed?.shown ?? []);
      if (review) {
        setLineReview({ ...review, andNew, scope, offered });
        return;
      }
      const payload = formPayload(
        fields.filter((field) => !isHidden(field.apiName) && isWritten(field.apiName)),
        given,
        editing ? baseline : undefined,
      );
      const writesLines = subformField && isWritten(subformField.apiName);
      const input = writesLines
        ? { ...payload, ...pickLineItemExtras(given), ...headerPayload(given) }
        : payload;
      const documentEdit = editing && writesLines ? { ...input } : null;
      if (documentEdit) {
        if (sameDiscount(given, baseline)) {
          delete documentEdit.Discount;
          delete documentEdit.Discount_Percentage;
        } else {
          documentEdit.Discount_Percentage = given.Discount_Percentage ?? null;
        }
        if (given.Adjustment === baseline.Adjustment) delete documentEdit.Adjustment;
        if (sameHeaderTax(given)) delete documentEdit.Header_Tax;
      }
      const saved = editing
        ? await conflict.save(
            documentEdit ?? input,
            seenOnOpen,
            formMetadata.fields,
            (changes, seen) =>
              update.mutateAsync({
                id: editing.id,
                input: changes,
                seen,
                ...(scope === "later" ? { later: shared } : {}),
              }),
          )
        : await create.mutateAsync(input);
      if (!saved) return;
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
        scripts.restart(next);
        leaveTo(config.paths.create);
      } else {
        leaving = true;
        setSavedAndLeaving(true);
        leaveTo(config.paths.detail(saved.id));
      }
    } catch (error) {
      showSaveError(error);
    } finally {
      if (!leaving) writeInFlight.current = false;
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: once per agreed save
  useEffect(() => {
    if (!checkedSave) return;
    setCheckedSave(null);
    void save(checkedSave.andNew, undefined, true);
  }, [checkedSave]);

  function row(
    asked: FieldDefinition,
    column: FormRowColumn,
    parent?: FieldDefinition,
    part?: FormCanvasField,
  ): ReactNode {
    const locked = isLocked(asked.apiName);
    const field = locked ? { ...asked, readOnly: true } : asked;
    const addressRules = addressRulesList(rules);
    if (
      rules.omitted?.includes(field.apiName) ||
      field.apiName === rules.prefix?.prefix ||
      isPutAway(field.apiName)
    )
      return null;
    const labelKey = rules.fieldLabelKeys?.[field.apiName];
    const label = part?.caption
      ? textIn(part.caption, language)
      : labelKey && !field.custom
        ? t(labelKey)
        : adapter.getNamedLabel(
            rules.labelOverrides?.[field.apiName] ??
              (parent ? addressLabel(field, parent) : field.label),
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
            disabled={saving || locked}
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
            labels={Object.fromEntries(
              rawMetadata.fields
                .filter(({ apiName, label }) => {
                  const standard = (english.metadata.fields as Record<string, string>)[apiName];
                  return standard && label !== standard;
                })
                .map((item) => [item.apiName, adapter.getFieldLabel(metadata.apiName, item)]),
            )}
            values={values}
            previous={editing ? baseline : null}
            disabled={saving || locked}
            errors={errors}
            onChange={changeMany}
            document={{
              id: editing?.id,
              cloneFrom: intent === "clone" ? sourceRecord?.id : undefined,
              input: () => linesDocument(values, false).input,
            }}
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
    const paired = (rule: AddressFormRule) =>
      rule.coordinates !== undefined ||
      [byName.get(rule.latitude), byName.get(rule.longitude)].every(
        (part) => part && !part.readOnly && !isLocked(part.apiName) && !part.masked,
      );
    if (addressRules.some((rule) => rule.longitude === field.apiName && paired(rule))) return null;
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
    const latitudeRule = addressRules.find(
      (rule) => rule.latitude === field.apiName && paired(rule),
    );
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
          isRequired={isRequired(field)}
          isDisabled={saving || field.readOnly}
          maxLength={field.maxLength}
          validationBehavior="aria"
          isInvalid={Boolean(errors[field.apiName])}
          errorMessage={errors[field.apiName]}
          onChange={(next) => change(field.apiName, next || null)}
          prefixId={`record-form-${prefix.apiName}`}
          prefixDisabled={saving || prefix.readOnly || locked}
          prefixRequired={isRequired(prefix)}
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
            required: isRequired(field),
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
            (config.module === "Tasks" && lookupTargets.length > 2) ||
            Boolean(rules.searchablePicklists?.includes(field.apiName))
          }
          options={isState && emptyCountry ? [] : undefined}
          textPrefix={rules.textPrefixes?.[field.apiName]}
          suggestions={rules.textSuggestions?.[field.apiName]?.map((text) =>
            Object.hasOwn(english.work.subjects, text)
              ? t(`work.subjects.${text}` as MessageKey)
              : text,
          )}
          numberLimits={rules.numberLimits?.[field.apiName]}
          lookupPicker={rules.lookupPickers?.[field.apiName]}
          lookupOwnerNames={ownerNames}
          dateOnly={Boolean(
            rules.allDay?.fields.includes(field.apiName) && values[rules.allDay.flag] === true,
          )}
          dueDate={typeof values.Due_Date === "string" ? values.Due_Date : null}
          initialTime={
            intent === "create"
              ? rules.initialTimes?.[field.apiName]?.(orgFormat.timeZone)
              : undefined
          }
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

  const clearAddress = (apiNames: readonly string[]) => {
    for (const apiName of apiNames) {
      const field = byName.get(apiName);
      if (field && !field.readOnly && !isLocked(apiName) && !isPutAway(apiName))
        change(apiName, null);
    }
  };
  /** A field as a screen of a wizard holds it: an address comes with all its parts. */
  function wizardRow(name: string, column: FormRowColumn, canvasGroup = false): ReactNode {
    const field = byName.get(name);
    if (!field) return null;
    const rule = addressRulesList(rules).find((one) => one.field === name);
    // The rows of a subform need the whole width.
    if (!rule) return row(field, field.subform ? "full" : column);
    const parts = orderedAddressSubfieldApiNames(rule, new Set(byName.keys())).filter(
      (child) => !canvasGroup || canvasAddressParts.get(child) === name,
    );
    if (
      (parts.length ? parts.every(isPutAway) : isPutAway(name)) ||
      ((canvasGroup || field.dataType === "address") && !parts.length)
    )
      return null;
    return (
      <AddressFieldGroups
        key={name}
        groups={[{ parent: field, subfieldApiNames: parts }]}
        disabled={saving}
        renderGroupFields={(parent) =>
          parts.map((part) => {
            const child = byName.get(part);
            return child ? row(child, "left", parent) : null;
          })
        }
        onClearGroup={clearAddress}
      />
    );
  }
  const isWide = (name: string) =>
    byName.get(name)?.dataType === "subform" ||
    addressRulesList(rules).some((rule) => rule.field === name);

  return (
    <div ref={rootRef}>
      {config.inventoryChrome && config.variant !== "activity" ? (
        <RecordFormClientScriptTab onPress={toSettings(setup.newScript(intent))} />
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
        extraActions={
          <ButtonRow
            buttons={customButtons.at(intent === "edit" ? "edit" : "create")}
            size="formAction"
            isDisabled={saving}
            onPress={(button) =>
              customButtons.press(button, {
                recordId: editedId ?? null,
                form: formPayload(
                  fields.filter((field) => !isHidden(field.apiName)),
                  values,
                ),
              })
            }
          />
        }
        titleAccessory={
          <>
            {config.inventoryChrome && editLayout ? (
              <RecordFormEditPageLayoutLink onPress={editLayout} />
            ) : null}
            <WizardChoice
              use={config.wizards}
              disabled={saving}
              onChoose={(choice) => {
                const path = config.paths.wizard?.(choice);
                if (path) requestCancel(path);
              }}
            />
          </>
        }
        actions={
          wizard ? (
            <Button
              variant="secondary"
              size="formAction"
              isDisabled={saving}
              onPress={() => void saveDraft()}
            >
              {t("wizards.use.saveDraft")}
            </Button>
          ) : undefined
        }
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
        onCancel={() => requestCancel()}
        onSave={() => {
          void save(false);
        }}
        onSaveAndNew={() => {
          void save(true);
        }}
        onSubmit={(event) => {
          event.preventDefault();
          const first = confirming ?? wizard?.buttons.find((one) => one.state === "shown")?.button;
          if (first) void pressWizardButton(first);
          else if (!wizard) void save(false);
        }}
      >
        <WizardNotice use={config.wizards} />
        {scripts.notices}
        {scriptBusy ? (
          <p role="status" className="mb-4 text-md text-text-muted">
            {t("clientCode.checking")}
          </p>
        ) : null}
        {blueprint && labelsByField.has(blueprint.field) && (
          <Alert>
            {t("blueprints.run.locked", {
              field: labelsByField.get(blueprint.field) ?? "",
              name: blueprint.name,
            })}
          </Alert>
        )}
        {lock.locked && <Alert>{t("recordUi.lock.formNote")}</Alert>}
        {wizard && config.wizards ? (
          <>
            <WizardProgress
              use={config.wizards}
              form={wizard}
              disabled={saving}
              onOpen={(id) => {
                if (waitsForUpload()) return;
                setConfirming(null);
                wizard.goTo(id);
              }}
            />
            {draftNote ? (
              <p role="status" className="mb-4 text-md text-text">
                {draftNote}
              </p>
            ) : null}
            {confirming ? (
              <WizardSummary
                form={wizard}
                button={confirming}
                values={values}
                fields={byName}
                ownerNames={ownerNames}
                label={(field) => labelsByField.get(field.apiName) ?? field.label}
                isWide={isWide}
                onEdit={(id) => {
                  setConfirming(null);
                  wizard.goTo(id);
                }}
              />
            ) : (
              <WizardScreenBody
                screen={wizard.screen}
                form={wizard}
                isWide={isWide}
                row={wizardRow}
                element={(item) =>
                  orgSlug && (
                    <WizardElement
                      orgSlug={orgSlug}
                      item={item}
                      form={wizard}
                      metadata={rawMetadata}
                      recordId={editing?.id ?? null}
                      language={language}
                    />
                  )
                }
              />
            )}
            <WizardFooter
              form={wizard}
              only={confirming}
              disabled={saving}
              onBack={() => {
                if (confirming) setConfirming(null);
                else if (!waitsForUpload()) wizard.goTo(wizard.path[wizard.index - 1]?.id ?? "");
              }}
              onPress={(button) => void pressWizardButton(button)}
            />
          </>
        ) : null}
        {canvasDefinition && placement ? (
          <DesignedForm
            definition={canvasDefinition}
            placement={{
              ...placement,
              fallback: placement.fallback.filter(({ apiName }) => {
                const parent = canvasAddressParts.get(apiName);
                return !parent || !placement.placed.has(parent);
              }),
            }}
            revealToken={errorFocusPending.current ? errors : undefined}
            portrait={(image) =>
              image === "owner"
                ? (ownerNames[String(values.Owner)] ?? "")
                : textValue(values.Full_Name) ||
                  textValue(values.Name) ||
                  textValue(values.Last_Name)
            }
            field={(name, part) => {
              const field = byName.get(name);
              if (!field) return null;
              const addresses = addressRulesList(rules);
              const parents = metadata.fields.filter((item) =>
                addresses.some(({ field }) => field === item.apiName),
              );
              const parent = addressParentForField(field, addresses, parents);
              const control = addresses.some((address) => address.field === name)
                ? wizardRow(name, "full", true)
                : row(field, "full", parent, part);
              return control;
            }}
            fieldState={(name) => ({
              top: Boolean(byName.get(name)?.subform),
              disabled: saving || Boolean(byName.get(name)?.readOnly) || isLocked(name),
              error: errorFields.has(name),
            })}
          />
        ) : null}
        {(wizard || placement ? [] : sections).map((section, index) => {
          if (rules.omittedSections?.includes(section.label)) return null;
          if (dynamic?.hiddenSections?.includes(section.label)) return null;
          const placed = section.columns.map((column) =>
            column.filter((field) => byName.has(field.apiName)),
          );
          const sectionFields = placed.flat();
          // The rows of a subform need the whole width, below the other fields.
          const singleColumn = config.variant === "activity" && config.module !== "Calls";
          const columns = (singleColumn ? [sectionFields] : placed).map((column) =>
            column.filter((field) => !field.subform),
          );
          const stockItemsSection =
            ["Quoted Items", "Ordered Items", "Purchase Items", "Invoiced Items"].includes(
              section.label,
            ) && sectionFields.some(hasProductLines);
          const sectionLabelKey = stockItemsSection
            ? "recordUi.form.orderInformation"
            : rules.sectionLabelKeys?.[section.label];
          const sectionTitle = sectionLabelKey
            ? t(sectionLabelKey)
            : adapter.getLayoutSectionLabel(metadata.apiName, section.label);
          const subforms = sectionFields
            .filter((field) => field.subform)
            .map((field) => row(field, "full"));
          if (sectionFields.length && sectionFields.every((field) => isPutAway(field.apiName)))
            return null;
          const sectionFieldNames = new Set(sectionFields.map((field) => field.apiName));
          const addressRules = addressRulesList(rules);
          const groupsInSection = addressRules.flatMap((rule) => {
            const parent = byName.get(rule.field);
            if (!parent || parent.dataType === "address" || !sectionFieldNames.has(parent.apiName))
              return [];
            const subfieldApiNames = orderedAddressSubfieldApiNames(rule, sectionFieldNames);
            if (
              subfieldApiNames.length
                ? subfieldApiNames.every(isPutAway)
                : isPutAway(parent.apiName)
            )
              return [];
            return [{ parent, rule, subfieldApiNames }];
          });
          if (sectionFields.length === 0 && groupsInSection.length === 0) return null;
          const grouped = new Set(
            groupsInSection.flatMap(({ rule, subfieldApiNames }) => [
              ...subfieldApiNames,
              rule.coordinates,
            ]),
          );
          // Fields of another kind keep their place between the addresses.
          const mixed = sectionFields.some(
            (field) =>
              !field.addressPart &&
              !field.subform &&
              !grouped.has(field.apiName) &&
              !isPutAway(field.apiName) &&
              !groupsInSection.some(({ parent }) => parent.apiName === field.apiName),
          );
          const addressGroups = (groups: typeof groupsInSection) => (
            <AddressFieldGroups
              key={groups.map(({ parent }) => parent.apiName).join()}
              groups={groups}
              disabled={saving}
              renderGroupFields={(parent) =>
                groups
                  .find((group) => group.parent.apiName === parent.apiName)
                  ?.subfieldApiNames.map((apiName) => {
                    const field = byName.get(apiName);
                    return field ? row(field, "left", parent) : null;
                  })
              }
              onClearGroup={clearAddress}
            />
          );
          const renderColumn = (
            column: readonly FieldDefinition[] | undefined,
            position: FormRowColumn,
          ) =>
            column?.map((field) => {
              if (field.addressPart || grouped.has(field.apiName)) return null;
              if (field.dataType === "address") return wizardRow(field.apiName, position);
              const own = groupsInSection.filter(({ parent }) => parent.apiName === field.apiName);
              return own.length ? addressGroups(own) : row(field, position);
            });
          const layout = columns.length === 1 ? "single" : "two-column";
          const controls = () =>
            layout === "single" ? (
              renderColumn(columns[0], "full")
            ) : (
              <FormGrid
                left={renderColumn(columns[0], "left")}
                right={renderColumn(columns[1], "right")}
              />
            );
          if (groupsInSection.length > 0) {
            const copyGroups = groupsInSection.map((group) => ({
              id: group.parent.apiName,
              label: group.parent.label,
              subfieldApiNames: group.subfieldApiNames,
            }));
            return (
              <FormSection
                key={section.id ?? index}
                title={sectionTitle}
                layout={mixed ? layout : "single"}
                headerEnd={
                  groupsInSection.length === 2 ? (
                    <CopyAddressMenu
                      groups={copyGroups}
                      disabled={saving}
                      onCopy={(fromId, toId) => {
                        const from = groupsInSection.find(({ rule }) => rule.field === fromId);
                        const to = groupsInSection.find(({ rule }) => rule.field === toId);
                        if (!from || !to) return;
                        const shown = ({ subfieldApiNames }: typeof from, name: string) =>
                          subfieldApiNames.includes(name) && !isPutAway(name);
                        const targets = allSubfields(to.rule);
                        const writes: Record<string, FieldValue> = {};
                        for (const [index, source] of allSubfields(from.rule).entries()) {
                          const target = targets[index];
                          // Nobody sees what a part out of view holds, or would lose by it.
                          if (!target || !shown(from, source) || !shown(to, target)) continue;
                          if (byName.get(target)?.readOnly || isLocked(target)) continue;
                          writes[target] = values[source] ?? null;
                        }
                        // Half of a pair would name a place that neither address has.
                        const pair = [to.rule.latitude, to.rule.longitude];
                        if (!pair.every((name) => name in writes))
                          for (const name of pair) delete writes[name];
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
                {mixed ? controls() : addressGroups(groupsInSection)}
                {subforms}
              </FormSection>
            );
          }
          return (
            <FormSection key={section.id ?? index} title={sectionTitle} layout={layout}>
              {controls()}
              {subforms}
            </FormSection>
          );
        })}
        {config.inventoryChrome && config.variant !== "activity" && !wizard ? (
          <RecordFormInventoryFooter
            canvas={
              canvas && {
                ...canvas,
                // What was typed stays in the form; only an upload would lose its control.
                setStandard: (standard) => {
                  if (!saving && !waitsForUpload()) canvas.setStandard(standard);
                },
              }
            }
            pinBottom={config.inventoryFooterPinned}
            onCreatePage={toSettings(setup.newDesign("form"))}
          />
        ) : null}
      </RecordFormShell>
      {conflict.dialog}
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
      {buttonWindow}
      {wizardFunctions.dialog}
      {thanks ? (
        <WizardMessage
          text={thanks.text}
          onClose={() => {
            setThanks(null);
            leaveTo(config.paths.detail(thanks.id));
          }}
        >
          {thanks.results.map((answer, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: answers follow the order of the saved actions
            <FunctionAnswer key={index} answer={answer} />
          ))}
        </WizardMessage>
      ) : null}
      {seriesQuestion ? (
        <SeriesScopeDialog
          action="edit"
          onCancel={() => setSeriesQuestion(null)}
          onChoose={(scope) => {
            setSeriesQuestion(null);
            void save(seriesQuestion.andNew, scope, true);
          }}
        />
      ) : null}
      {lineReview && subformField ? (
        <ReviewLinesDialog
          // What was added may call for more, which is looked at on its own.
          key={lineReview.offered.size}
          changes={lineReview.changes}
          suggestions={lineReview.suggestions}
          onCancel={() => setLineReview(null)}
          onContinue={(chosen) => {
            const { andNew, scope } = lineReview;
            setLineReview(null);
            const offered = new Set([
              ...lineReview.offered,
              ...lineReview.suggestions.map(({ product }) => product.id),
            ]);
            if (!chosen.length) {
              void save(andNew, scope, true, {
                values,
                offered,
                shown: lineReview.changes,
                done: true,
              });
              return;
            }
            const lines = values[subformField.apiName];
            const next = {
              ...values,
              [subformField.apiName]: [
                ...(Array.isArray(lines) ? lines : []),
                ...suggestedLines(chosen),
              ] as FieldValue,
            };
            setValues(next);
            setLinesVersion((version) => version + 1);
            void save(andNew, scope, true, {
              values: next,
              offered,
              shown: lineReview.changes,
              done: false,
            });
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

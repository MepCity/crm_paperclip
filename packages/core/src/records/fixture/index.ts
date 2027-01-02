import { createHmac, randomUUID } from "node:crypto";
import { childRecordLevel, levelAllows, maxLevel } from "../../access/evaluate";
import type { TeamChildAction } from "../../access/team-model";
import type { AccessLevel, AccessSnapshot } from "../../access/types";
import {
  type ActivityTouch,
  isLaterActivity,
  LAST_ACTIVITY_TIME,
  RELATED_ACTIVITIES,
} from "../../activity-automation/record-activity";
import { enteredAlarm } from "../../activity-automation/values";
import { append } from "../../append";
import { isAttachmentParent } from "../../attachments/modules";
import { isAutomationModule } from "../../automation/model";
import {
  type BlueprintEvent,
  type RecordChange,
  settleProcesses,
  type TransitionWrite,
} from "../../blueprints/process";
import type { InMemorySchemaCoordinator } from "../../customization/coordinator";
import { refusalText } from "../../customization/refusals";
import { viewWithApiNames } from "../../customization/resolver";
import type { EffectiveModuleDefinition } from "../../customization/types";
import {
  ConflictError,
  type ErrorText,
  errorText,
  type FieldErrorInput,
  ForbiddenError,
  isAppError,
  NotFoundError,
  RecordDeletedError,
  RecordLockedError,
  RecordLockedForApprovalError,
  RecordsChangedError,
  ValidationError,
} from "../../errors";
import { DEFAULT_ORGANIZATION_TIME_ZONE, toRecordInstant, zonedDay } from "../../format";
import { withMasks } from "../../masking/access";
import { copyKeeps, type FieldRestrictions, looksMasked } from "../../masking/model";
import { withoutMasks } from "../../masking/write";
import type { OrgContext } from "../../tenancy/types";
import { foldCase } from "../../text";
import { turnTaker } from "../../turns";
import { derivePurposeKey } from "../../webforms/tokens";
import { webformModuleStatus } from "../../webforms/types";
import { ABM_FIELDS } from "../abm";
import {
  type ChildLevelResolver,
  createRecordAccessChecker,
  type RecordAccessChecker,
  type RecordAccessGrant,
  type RecordAccessSource,
} from "../access-policy";
import {
  projectMetadataForViewer,
  projectViewForViewer,
  withKnownTargets,
} from "../access-projection";
import {
  activityDate,
  activityParentIds,
  activityRules,
  activityState,
  isActivityParent,
  type LinkedActivity,
  matchesActivityFilter,
  selectActivitySummary,
  validateActivityFilter,
} from "../activities";
import { addressPartNames, isAddress } from "../address-fields";
import {
  APPOINTMENTS,
  appointmentStatus,
  type BookingCalendar,
  type BookingPreferences,
  bookingSlots,
  checkedBookingPreferences,
  DEFAULT_BOOKING_CALENDAR,
  DEFAULT_BOOKING_PREFERENCES,
  memberIdsOf,
  SERVICES,
} from "../booking";
import { formulasOf, withFormulas } from "../calculated";
import { validateCampaignFilter } from "../campaigns";
import { checkboxNames, newCheckboxes, withCheckboxes } from "../checkboxes";
import { isCommentList } from "../comments";
import type {
  ActorRef,
  ConversionTarget,
  ConvertibleModule,
  ConvertLeadInput,
  Criteria,
  DuplicateGroup,
  FieldDefinition,
  FieldValue,
  JsonObject,
  ListQuery,
  ListView,
  MergeInput,
  ModuleMetadata,
  ModuleMetadataReader,
  PortalActorRef,
  RecordData,
  RecordId,
  RecordInput,
  RecordReader,
  RecordScanner,
  RecordService,
  RecordViewReader,
  RecordWriteOptions,
  RelatedModuleFilter,
  SortSpec,
} from "../contract";
import {
  FUNCTION_RECORD_PAGE_SIZE,
  isCalculated,
  isSystemGiven,
  lookupTargetModules,
  MAX_SELECTED_RECORDS,
  RECORD_PAGE_SIZES,
  SEARCH_RELEVANCE_SORT_FIELD,
  WHOLE_READ_PAGE_SIZE,
} from "../contract";
import { activeRules as activeCpqRules } from "../cpq/apply";
import { guidedProducts } from "../cpq/guided";
import { isCpqModule, LINES_FIELD } from "../cpq/model";
import type { Configured } from "../cpq/products";
import {
  CURRENCY_FIELD,
  EXCHANGE_RATE_FIELD,
  homeAmount,
  isSystemFieldId,
  recordCurrency,
  SYSTEM_FIELD_PREFIX,
} from "../currencies";
import type { ViewSharing } from "../custom-views";
import { DEAL_TEAM_FIELD, DEAL_TEAM_FIELD_ID, DEAL_TEAM_MODULE } from "../deal-team";
import { CASCADE_LIMIT, cascadeName, DEPENDENT_MODULES, isNoteParent } from "../delete-cascade";
import { fieldDefaultValue } from "../field-defaults";
import { settleDependencies } from "../field-dependencies";
import { addressFieldsOf, concealedFields } from "../field-visibility";
import { isFileField, isImageField, type RecordFile, recordFiles } from "../files";
import { heavyRead } from "../heavy-reads";
import type { HistorySource, RecordHistoryEvent, RecordHistoryService } from "../history";
import { isJsonArray, isJsonObject } from "../json";
import { missingFields, requirementFields } from "../layout-rules";
import type { LineItemTotals } from "../line-items";
import { LOCK_FIELD, type RecordLockingService } from "../locking";
import { canMergeRecords } from "../merge-modules";
import { baselineFieldId, baselineLayoutId } from "../metadata";
import { isMultiLookup, linkedListOf, linkedRefs, storedLinks } from "../multi-lookup";
import { emailFilterFields, type OutsideRecordFilters } from "../outside-filters";
import {
  DEAL_REGISTRATIONS,
  PARTNER_COMPANIES,
  PARTNER_CONTACT_FIELD,
  PARTNER_CONTACTS,
  PARTNER_FIELD,
  REGISTRATION_STATUSES,
  type RegistrationVerdict,
} from "../partners";
import { HISTORY_HOURS, HISTORY_PARENT, isPicklistHistoryModule } from "../picklist-history";
import { PIPELINE_FIELD, pipelineDependency, settlePipeline } from "../pipelines";
import {
  evaluatePortalSelect,
  ownedByPartner,
  PORTAL_CASE_START,
  type PortalSelectQuery,
  type PortalSelectResult,
  partnerCompanyOf,
  portalReadable,
} from "../portal-select";
import type { ProductPriceBooks } from "../price-books";
import {
  linkedId,
  MILESTONES,
  PROJECT_CHILD_MODULES,
  PROJECT_TEMPLATES,
  PROJECTS,
  projectOfTask,
  TIME_LOGS,
} from "../projects";
import type { RecordLinkService } from "../record-links";
import {
  hasShareViews,
  type RecordSharingService,
  SHARE_VIEWS,
  type ShareView,
  shareKey,
  shareViewId,
  shareViewOf,
} from "../record-shares";
import type { RecycleBinService } from "../recycle-bin";
import {
  linkedRelatedColumnKey,
  linkedRelatedColumnKeys,
  lookupRelatedListId,
} from "../related-list-ids";
import {
  relatedFilterRelations,
  relatedFilterRowsOf,
  relatedParentIds,
  validateRelatedModules,
} from "../related-module-filters";
import { RESTRICTED_NAME } from "../restricted";
import { restrictedName } from "../restricted-name";
import { recordRestrictions } from "../restrictions";
import { canRollUp, rollupSource, rollupValue } from "../rollup";
import { sameValue } from "../same-value";
import { SEGMENT_FIELDS } from "../segmentation";
import { sharerAccess } from "../sharer-access";
import { type SortedField, sortedField } from "../sortable";
import { isSubform, subformColumns, subformRows, withRowCheckboxes } from "../subform";
import {
  canSummarizeAmount,
  canSummarizeBy,
  SUMMARY_AGGREGATES,
  SUMMARY_INTERVALS,
  summaryAmount,
  summaryGroupKey,
} from "../summary-groups";
import { asksHistory, matchesSystemFilters, validateSystemFilters } from "../system-filters";
import type { TagService } from "../tags";
import {
  checkedTaxes,
  headerTaxRates,
  organisationTaxes,
  type TaxDefinition,
  taxLabel,
} from "../tax";
import {
  isTerritoryModule,
  OWN_TERRITORY_FIELD,
  type RecordTerritoryService,
  TERRITORY_FIELD,
  TERRITORY_FIELD_ID,
  territoryFieldOf,
} from "../territories";
import { DEFAULT_WEEK_START } from "../thresholds";
import { brokenRules, isEmptyValue, metFields, ruleFields } from "../validation-rules";
import { writtenValues } from "../write-conflict";
import type {
  RecordMoves,
  RecordSet,
  RecordWriteEvent,
  RecordWriteObserver,
  StoredCompanion,
  WriterRights,
} from "../write-observer";
import { ABM_KEY, abmSummary, projectedAbm } from "./abm";
import { assertMemberFree, memberAppointments } from "./appointments/rules";
import {
  attachmentParent,
  attachmentUltimateParent,
  fixtureAttachmentLifecycle,
} from "./attachments/hooks";
import { assignAddedAutoNumbers, assignAutoNumber } from "./auto-number";
import { referenceId } from "./campaigns/hooks";
import { type CascadeRow, cascadeTrees, rowsByModule } from "./cascade";
import { mergeComments } from "./comment-rules";
import { leadConvertMapping } from "./convert-mapping";
import { transferLeadRelations } from "./convert-related";
import { currenciesOf } from "./currency-service";
import { createFixtureCustomViews, type ViewViewer } from "./custom-views";
import {
  activeTeams,
  DEAL_TEAM_KEY,
  rowsOfTeam,
  settleOwners,
  TEAM_SETTINGS,
  teamAccess,
  teamHistory,
  teamValue,
} from "./deal-team";
import { fixtureDealTeams } from "./deal-team-records";
import { calendarDays } from "./deals/history";
import { deferredService } from "./deferred-service";
import {
  automaticMaster,
  duplicateGroups,
  fieldValueKey,
  globalSearchFields,
  globalSearchMatcher,
  isDeferredMergeRejection,
  noteSearchMatcher,
  pointsAtGroupMember,
  searchableText,
  searchRelevanceScorer,
} from "./discovery";
import { filesOf, recordFileIds, settledFiles } from "./files";
import { type FixtureHistoryPermissions, fixtureHistoryReader } from "./history-read";
import { fixtureHistoryStore, noteHistory, prepareHistory } from "./history-store";
import { type FixtureHistoryOperation, historyBatch } from "./history-write";
import type { FixtureHookContext, FixtureModuleStore } from "./hooks";
import { createFixtureKanbanViews } from "./kanban-views";
import { LINK_CAPS_KEY, linkCap, minLevel, settleLinkCaps } from "./link-caps";
import { fixtureLinkService, type LinkedRows } from "./link-service";
import { convertLinks, linkedIds, linkHistory, mergeLinks, revertLinks } from "./links";
import {
  candidatesFor,
  comparedFields,
  eachRow,
  FoundRecords,
  onceForLink,
  onceForSame,
  type Pause,
  partFor,
  RecentScans,
  type RecordPart,
  SCAN_AGE_MS,
  SCANS_KEPT,
  splitCriteria,
  storedAsShown,
} from "./list-query";
import { fixtureRecordLocking, LOCK_MECHANISMS, type LockedWrite } from "./locking";
import { lookupRelationHistory } from "./lookup-relation-history";
import { hasModule, moduleBundleOf, moduleNamesOf, withMadeParents } from "./made/store";
import {
  keepOptOut,
  mergedGuests,
  mergedRows,
  mergeTags,
  prepareNaming,
  rowsNaming,
} from "./merge-transfer";
import {
  activeRules,
  fixtureSchemaCoordinator,
  readFixtureModuleProjection,
  recordSource,
} from "./metadata-projection";
import {
  assertOneDirection,
  fixtureLinkedLists,
  relinked,
  settledLinks,
  withLiveLinks,
} from "./multi-lookups";
import { readyStore, storedBookingCalendar, storedServiceAccess } from "./open-store";
import { inheritedPartner } from "./partners/rules";
import {
  hiddenNameParts,
  personSortKey,
  withLegibleName,
  withNames,
  withPersonNames,
} from "./person-names";
import {
  appendPicklistHistory,
  followedValues,
  historyBundle,
  historyDefinitions,
  picklistHistoryRows,
  stageHistoryBundle,
  stageHistoryDetails,
  withoutDefinitions,
  withoutOutdated,
  workedOutOf,
} from "./picklist-history";
import { settleProjects, settleSchedule } from "./projects/settle";
import {
  DEFAULT_LIST_SORT,
  listSearchMatcher,
  matches,
  type NameKey,
  sortById,
  sortRecords,
  validateCriteria,
  withLineItemFilterFields,
} from "./query";
import {
  fixtureRecordSharing,
  isOpenModule,
  relatedLinks,
  settleShares,
  shareGrants,
  shareViewTest,
} from "./record-shares";
import { deletionOf, fixtureRecycleBinService, leftBin, retainDeletions } from "./recycle-bin";
import { type FixtureReferenceModule, resolveRecordReferences } from "./references";
import type { FixtureModuleBundle } from "./registry";
import {
  concealHiddenRefs,
  maskRestrictedRefs,
  referenceFieldNames,
  restoreRestrictedRefs,
} from "./restricted-refs";
import { fieldsByName, MAX_STAGED_SCANS, pointsAt, rollupsOf, rowsByParent } from "./rollups";
import { settleDemand } from "./sales-orders/stock";
import { schemaRecordService } from "./schema-service";
import { validateSchemaRecord } from "./schema-validation";
import {
  projectedScores,
  recordScores,
  SCORES_KEY,
  SIGNALS_KEY,
  settleScores,
  submissionsOf,
} from "./scoring";
import { projectedSegment, SEGMENT_KEY, segmentOf, segmentSummary } from "./segmentation";
import { type RecordState, undone } from "./store";
import { checkRows, currentRows, normalizedRows, relinkedRows, withHiddenLinks } from "./subforms";
import { relatedFilterHistory } from "./system-filter-history";
import { fixtureTagService, projectTags } from "./tags";
import { TERRITORY_KEY, territoryEngine, withFormerNames } from "./territories";
import { fixtureTerritoryRecords } from "./territory-records";
import {
  isExempt,
  OVERFLOW_KEY,
  overflowValue,
  permitOf,
  placeWithinThreshold,
  settleAssignments,
  thresholdOf,
} from "./thresholds";
import { assertUniqueOverrides, prepareUnique } from "./unique";
import { concealingUnseen } from "./unseen-errors";
import { assertSourceTimes, validateInput, validateValueRules } from "./validation";
import { changedKeys, indexedRows, openRows, settleRows, VersionedMap } from "./versioned-map";
import { assertUnmodified, guardedWrite, keepUnshownCells } from "./write-guards";

const copy = <T>(value: T): T => structuredClone(value);
/** The same for one value of a field; nearly all are plain, which a list of many records feels. */
const copyValue = (value: FieldValue): FieldValue => {
  if (typeof value !== "object" || value === null) return value;
  const flat = Object.values(value).every((one) => typeof one !== "object" || one === null);
  return flat && !Array.isArray(value) ? { ...value } : copy(value);
};

const stringFieldNames = (bundle: FixtureModuleBundle) => stringNames(bundle.metadata.fields);
const stringNames = (fields: readonly FieldDefinition[]) =>
  new Set(
    fields
      .filter(
        (field) =>
          !field.acceptsJsonArray &&
          ![
            "ALARM",
            "RRULE",
            "integer",
            "currency",
            "double",
            "boolean",
            "lookup",
            "multi_module_lookup",
            "date",
          ].includes(field.dataType),
      )
      .map((field) => field.apiName),
  );

const hasDeleted = (store: FixtureModuleStore, id: string) =>
  store.deletedRecords?.has(id) ?? false;

/** The message belongs to the organization: it is shown as typed, in every language. */
const ruleMessage = (message: string) => errorText("validationRule", message, { message });

const isEmptyList = (value: unknown) => Array.isArray(value) && value.length === 0;

const normalizeInput = (
  input: RecordInput,
  stringFields: Set<string>,
  fields: readonly FieldDefinition[],
  /** The record that is changed or copied. */
  current?: RecordData["fields"],
): RecordInput => {
  const lists = new Map(fields.filter(isSubform).map((field) => [field.apiName, field]));
  for (const field of fields) {
    const value = input[field.apiName];
    if (
      (field.acceptsJsonArray || field.dataType === "ALARM" || field.dataType === "RRULE") &&
      value !== undefined &&
      value !== null &&
      !(field.acceptsJsonArray ? isJsonArray(value) : isJsonObject(value))
    )
      throw new ValidationError({
        [field.apiName]: [errorText("invalidFieldType", "Invalid field type.")],
      });
  }
  const choices = new Set(
    fields
      .filter((field) => field.dataType === "multiselectpicklist" || isFileField(field))
      .map((f) => f.apiName),
  );
  const links = new Set(fields.filter(isMultiLookup).map((field) => field.apiName));
  const checkboxes = new Set(checkboxNames(fields));
  /** Something that is no reference stays in the list and is refused with it. */
  const areRefs = (value: unknown) =>
    Array.isArray(value) && linkedRefs(value).length === value.length;
  const instants = new Set(
    fields.filter((field) => field.dataType === "datetime").map((field) => field.apiName),
  );
  const alarms = new Set(
    fields.filter((field) => field.dataType === "ALARM").map((field) => field.apiName),
  );
  return copy(
    Object.fromEntries(
      Object.entries(input).map(([name, value]) => [
        name,
        (value === "" && stringFields.has(name)) || (choices.has(name) && isEmptyList(value))
          ? null
          : value === null && checkboxes.has(name)
            ? false
            : typeof value === "string" && instants.has(name)
              ? (toRecordInstant(value) ?? value)
              : links.has(name) && areRefs(value)
                ? storedLinks(value)
                : lists.has(name) && value != null
                  ? normalizedRows(lists.get(name) as FieldDefinition, value, (row, columns) =>
                      normalizeInput(row, stringNames(columns), columns),
                    )
                  : alarms.has(name)
                    ? enteredAlarm(value, current?.[name])
                    : value,
      ]),
    ),
  );
};

/** Default values of fields the caller did not send; an explicit empty value stays empty. */
const withDefaults = (
  input: RecordInput,
  fields: readonly FieldDefinition[],
  now: Date,
  timeZone: string,
): RecordInput => {
  const missing = fields.filter(
    (field) =>
      field.defaultValue !== undefined &&
      !Object.hasOwn(input, field.apiName) &&
      // The pipeline follows the stage; the default one is only for a deal it fits.
      (field.custom || field.apiName !== PIPELINE_FIELD),
  );
  return missing.length
    ? {
        ...input,
        ...Object.fromEntries(
          missing.map((field) => [field.apiName, fieldDefaultValue(field, now, timeZone)]),
        ),
      }
    : input;
};

const dropIgnored = (
  bundle: { ignoredInputFields?: ReadonlySet<string> },
  input: RecordInput,
): RecordInput =>
  bundle.ignoredInputFields
    ? Object.fromEntries(
        Object.entries(input).filter(([name]) => !bundle.ignoredInputFields?.has(name)),
      )
    : input;

interface DocumentConversion {
  /** Line item fields of the source and of the target. */
  items: readonly [string, string];
  /** Field of the new document that names its source. */
  link?: string;
  mechanism: string;
  /** Fields that only this pair shares, by source name. */
  fields: Readonly<Record<string, string>>;
}

const DOCUMENT_CONVERSIONS: Readonly<
  Record<ConvertibleModule, Readonly<Partial<Record<ConversionTarget, DocumentConversion>>>>
> = {
  Quotes: {
    Sales_Orders: {
      items: ["Quoted_Items", "Ordered_Items"],
      link: "Quote_Name",
      mechanism: "convert_quote",
      fields: { Deal_Name: "Deal_Name", Carrier: "Carrier" },
    },
    Invoices: {
      items: ["Quoted_Items", "Invoiced_Items"],
      mechanism: "convert_quote",
      fields: { Deal_Name: "Deal_Name__s" },
    },
  },
  Sales_Orders: {
    Invoices: {
      items: ["Ordered_Items", "Invoiced_Items"],
      link: "Sales_Order",
      mechanism: "convert_sales_order",
      fields: {
        Deal_Name: "Deal_Name__s",
        Purchase_Order: "Purchase_Order",
        Due_Date: "Due_Date",
        Excise_Duty: "Excise_Duty",
        Sales_Commission: "Sales_Commission",
      },
    },
  },
};

/** The link that shows that a document was converted. */
const CONVERTED_BY: Readonly<
  Record<ConvertibleModule, { module: ConversionTarget; field: string }>
> = {
  Quotes: { module: "Sales_Orders", field: "Quote_Name" },
  Sales_Orders: { module: "Invoices", field: "Sales_Order" },
};

const COPIED_DOCUMENT_FIELDS: readonly string[] = [
  "Subject",
  "Account_Name",
  "Contact_Name",
  "Owner",
  "Terms_and_Conditions",
  "Description",
  "Discount",
  "Discount_Percentage",
  "Header_Tax",
  "Adjustment",
  ...[
    "Flat_House_No_Building_Apartment_Name",
    "Street",
    "City",
    "State",
    "Country",
    "Code",
    "Latitude",
    "Longitude",
  ].flatMap((part) => [`Billing_${part}`, `Shipping_${part}`]),
];
/**
 * What the new document cannot do without, whoever could not read it in the source: its customer,
 * its owner and what its total is made of. Its name, its lines, its link to the source and every
 * field it requires are such values too.
 */
const INDISPENSABLE_DOCUMENT_FIELDS: ReadonlySet<string> = new Set([
  ...["Account_Name", "Owner"],
  ...["Discount", "Discount_Percentage", "Header_Tax", "Adjustment"],
]);

export interface FieldCopy {
  from: string;
  module: string;
  to: string;
}
/** A field of the organization's own whose entered value can stand in another record as it is. */
const isCopiedOwnField = (field: FieldDefinition) =>
  field.custom === true &&
  !("id" in field && isSystemFieldId(String(field.id))) &&
  !field.readOnly &&
  !field.unique &&
  !isSystemGiven(field) &&
  // The parts of an address are fields of their own.
  field.dataType !== "address" &&
  !isSubform(field) &&
  !isFileField(field) &&
  !isImageField(field);
/** What a link can name; two links of different reach are not the same field. */
const linkedModules = ({ lookup }: FieldDefinition) =>
  [...(lookup?.modules ?? (lookup ? [lookup.module] : []))].sort().join();
/** Fields of the target that the organization gave the source too: same name, same kind of value. */
const sharedOwnFields = (
  source: readonly FieldDefinition[],
  target: readonly FieldDefinition[],
): FieldDefinition[] => {
  const own = new Map(source.filter(isCopiedOwnField).map((field) => [field.apiName, field]));
  return target.filter((field) => {
    const from = own.get(field.apiName);
    return (
      from !== undefined &&
      isCopiedOwnField(field) &&
      from.dataType === field.dataType &&
      linkedModules(from) === linkedModules(field)
    );
  });
};

/** Where the values of a record of `module` are copied when it is converted. */
export function conversionCopies(
  module: string,
  /** The active fields of a module, as the organization has them. */
  fieldsOf: (module: string) => readonly FieldDefinition[],
  /** What the organization changed about the conversion of leads. */
  mapping?: EffectiveModuleDefinition["conversionMapping"],
): FieldCopy[] {
  if (module === "Leads")
    return (["Accounts", "Contacts", "Deals"] as const).flatMap((target) =>
      Object.entries({ ...leadConvertMapping[target], ...mapping?.[target] }).flatMap(
        ([to, from]) => (from ? [{ from, module: target, to }] : []),
      ),
    );
  if (!Object.hasOwn(DOCUMENT_CONVERSIONS, module)) return [];
  return Object.entries(DOCUMENT_CONVERSIONS[module as ConvertibleModule]).flatMap(
    ([target, { fields }]) =>
      [
        ...COPIED_DOCUMENT_FIELDS.map((name) => [name, name] as const),
        ...Object.entries(fields),
        ...sharedOwnFields(fieldsOf(module), fieldsOf(target)).map(
          ({ apiName }) => [apiName, apiName] as const,
        ),
      ].map(([from, to]) => ({ from, module: target, to })),
  );
}

export interface FixtureRecordServiceOptions extends FixtureHistoryPermissions {
  /**
   * Record access policy source (ADR 0017 §6): applied in the single candidate-selection step
   * and on get/write. Without it the service acts as the organisation system actor (§4.8),
   * which production callers must request explicitly with `system: true`.
   */
  access?: RecordAccessSource;
  /**
   * The hidden and masked fields of every profile, which decide what a conversion may copy.
   * Without it only the profile of the person is known.
   */
  fieldRestrictions?: () => Promise<FieldRestrictions>;
  /** Marks an intentional system actor (automation, worker, approval write-back). */
  system?: boolean;
  /** Compare and return the masks a record page starts with, including ones it can lift. */
  coverWriteConflicts?: boolean;
  /**
   * `getModule` answers a system actor the same object until the definition changes, instead of a
   * copy each time. Only for callers that never change it.
   */
  sharedMetadata?: boolean;
  /** For a service reused across requests, refresh durable state before each operation. */
  freshReads?: boolean;
  /** Bounded principal (ADR 0019 §3.1). */
  actor?: ActorRef;
  /** Definitions and records commit through it; shared by every service for this organization. */
  schema?: InMemorySchemaCoordinator;
  actorName?: string;
  source?: HistorySource;
  /** False for writes no layout is shown for, such as an import. */
  layoutRules?: boolean;
  /** Internal synchronous failure seam; runs before staged history publication. */
  beforeHistoryAppend?: (events: readonly RecordHistoryEvent[]) => void;
  /** Answers the filters on e-mails and cadences for this viewer; without it they are refused. */
  outside?: OutsideRecordFilters;
  /** Clock for seed times, write timestamps and date tokens. Defaults to the system clock. */
  now?: () => Date;
  /** Live membership source; defaults to authorized contexts opened in this fixture org. */
  listMemberIds?: () => Promise<readonly string[]>;
  /** The files among `ids` that the caller uploaded; without it a write can add none. */
  uploadedFiles?: (ids: readonly string[], forImport?: boolean) => Promise<readonly RecordFile[]>;
  /** The organization's role ids; a view is shared only with roles that exist (P22 #5). */
  listRoleIds?: () => Promise<readonly string[]>;
  /** The organization's profile ids; a lock can exempt only profiles that exist. */
  listProfileIds?: () => Promise<readonly string[]>;
  /** The organization's group ids; a record is shared only with groups that exist. */
  listGroupIds?: () => Promise<readonly string[]>;
  /** User id → name (former members included): the order by an owner, and who deleted a record. */
  userNames?: () => Promise<ReadonlyMap<string, string>>;
  /** Opening hours and absences; defaults to the installed application's, then to plain ones. */
  bookingCalendar?: (from: Date) => Promise<BookingCalendar>;
  /** The blueprint transition the one update of this service takes. */
  transition?: TransitionWrite & { event: NonNullable<RecordWriteEvent["transition"]> };
  /** Approval lock and submission observer (ADR 0018 §5). Omitted for system writes. */
  writeObserver?: RecordWriteObserver;
}

/** A module as the organization customized it. */
interface EffectiveBundle extends FixtureModuleBundle {
  /** Fields the organization added; empty for an untouched module. */
  added: readonly FieldDefinition[];
  /** Added and re-constrained fields: values written by hooks are checked against these. */
  constrained: readonly FieldDefinition[];
  /** Deleted fields, whose values stay stored until the field is restored. */
  retired: ReadonlySet<string>;
  /** Names of all fields but those that the engine works out; absent for an untouched module. */
  own?: ReadonlySet<string>;
  conversionMapping?: EffectiveModuleDefinition["conversionMapping"];
}
const calculatedRows = new WeakMap<readonly FieldDefinition[], readonly FieldDefinition[]>();
/** The subforms with a column that is worked out from the others. */
function calculatedRowsOf(fields: readonly FieldDefinition[]): readonly FieldDefinition[] {
  const known =
    calculatedRows.get(fields) ??
    fields.filter((field) => field.subform?.columns.some(({ formula }) => formula));
  calculatedRows.set(fields, known);
  return known;
}

/** One list query over the records of a module. */
interface ListReader {
  /** Names the question for `RecentScans`; absent when its answer cannot be kept. */
  key: string | undefined;
  viewFilter: Criteria | null;
  reads: boolean;
  fitsStored(stored: RecordData): boolean;
  /** The rest of the conditions, when they can be answered without the whole record. */
  fitsPart?(stored: RecordData): boolean;
  show(stored: RecordData): RecordData;
  /** Both together: the record as the reader sees it, when it fits. */
  read(stored: RecordData): RecordData | undefined;
}
/** Shorter than other turns: one request needs many of them, and long work takes each. */
const HEAVY_TURN_MS = 5;
/** So many records are read at once, without waiting for a turn. */
const FEW_RECORDS = 500;
// By definition object: a publication replaces it, and nothing else does.
const effectiveBundles = new WeakMap<EffectiveModuleDefinition, EffectiveBundle>();
/** One copy per definition, for readers that ask for every record (`sharedMetadata`). */
const sharedMetadata = new WeakMap<ModuleMetadata, ModuleMetadata>();
const NO_NAMES: ReadonlySet<string> = new Set();
const EMAIL_FIELDS: ReadonlyMap<string, FieldDefinition> = new Map(
  emailFilterFields.map((field) => [field.apiName, field]),
);
/** Added fields of these types are found by the search box; a long text or a choice is filtered. */
const SEARCHED_TYPES: ReadonlySet<string> = new Set([
  "text",
  "email",
  "phone",
  "website",
  "autonumber",
]);

/** Fields whose value every read works out from what the engine keeps. */
const isEngineField = (field: FieldDefinition) =>
  "id" in field && (field.id === TERRITORY_FIELD_ID || field.id === DEAL_TEAM_FIELD_ID);
/** The fields of an appointment that name the records it is about. */
const APPOINTMENT_LINKS = ["Appointment_For", "Contact_Name"];
/** What the engine keeps in a record for itself. */
const SERVER_KEYS: ReadonlySet<string> = new Set([
  SCORES_KEY,
  SIGNALS_KEY,
  OVERFLOW_KEY,
  SEGMENT_KEY,
  ABM_KEY,
  TERRITORY_KEY,
  DEAL_TEAM_KEY,
  LINK_CAPS_KEY,
]);

/** Stored records as they are read, while the territories and the team in them are the same lists. */
const readCopies = new WeakMap<
  RecordData,
  {
    ids: readonly string[] | null;
    team: FieldValue;
    bundle: EffectiveBundle;
    copy: RecordData;
  }
>();

function effectiveBundle(
  bundle: FixtureModuleBundle,
  schema: InMemorySchemaCoordinator,
  orgId: string,
  module: string,
): EffectiveBundle {
  // Until an organization changes something, the module is exactly what the code defines.
  if (
    !schema.metadata.hasModule(module) ||
    (schema === fixtureSchemaCoordinator() && !schema.metadata.customized(orgId, module))
  )
    return { ...bundle, added: [], constrained: [], retired: NO_NAMES };
  const effective = schema.read(orgId, module);
  const cached = effectiveBundles.get(effective);
  if (cached) return cached;
  const byId = new Map(effective.fields.map((field) => [field.id, field.apiName]));
  const name = (id: string) => {
    const apiName = byId.get(id);
    if (!apiName)
      throw new ValidationError({
        fields: [errorText("inactiveSchemaField", "Inactive schema field reference.")],
      });
    return apiName;
  };
  const baseline = new Map(bundle.metadata.fields.map((field) => [field.apiName, field]));
  const fields = effective.fields.map((field) =>
    baseline.has(field.apiName) || isSystemFieldId(field.id) ? field : { ...field, custom: true },
  );
  const result: EffectiveBundle = {
    ...bundle,
    metadata: {
      ...bundle.metadata,
      singularLabel: effective.singularLabel,
      pluralLabel: effective.pluralLabel,
      businessCardFields:
        effective.businessCard?.fields.map(name) ??
        bundle.metadata.businessCardFields.filter((field) =>
          effective.fields.some((candidate) => candidate.apiName === field),
        ),
      ...(effective.businessCard ? { businessCard: { shown: effective.businessCard.shown } } : {}),
      ...(effective.relatedListColumns ? { relatedListColumns: effective.relatedListColumns } : {}),
      ...(effective.relatedListSorts ? { relatedListSorts: effective.relatedListSorts } : {}),
      fields,
      ...(effective.arrangesLayout ? { layoutArranged: true as const } : {}),
      layout: effective.inheritsBaselineLayouts
        ? bundle.metadata.layout
        : (effective.layouts[0]?.sections.map((section) => ({
            id: section.id,
            label: section.label,
            columnCount: section.columnCount,
            columns: section.columns.map((column) => column.map(name)),
            fields: section.fields.map(name),
          })) ?? []),
      ...activeRules(effective),
    },
    views: effective.views.map((view) => viewWithApiNames(effective, view)),
    searchFields: [
      ...bundle.searchFields.filter((apiName) =>
        effective.fields.some((field) => field.apiName === apiName),
      ),
      ...fields.flatMap((field) =>
        // The search reads stored values, and a calculated one is not stored.
        field.custom && SEARCHED_TYPES.has(field.dataType) && !isCalculated(field)
          ? [field.apiName]
          : [],
      ),
    ],
    // Every read gives the territories and the team their value anyway (`withScores`).
    added: fields.filter((field) => !baseline.has(field.apiName) && !isEngineField(field)),
    own: new Set(fields.flatMap((field) => (isEngineField(field) ? [] : [field.apiName]))),
    constrained: fields.filter((field) => {
      const original = baseline.get(field.apiName);
      // The engine alone writes these, and a restored record may name a deleted territory.
      if (isEngineField(field)) return false;
      return (
        !original ||
        (["maxLength", "picklist"] as const).some(
          (key) => JSON.stringify(original[key]) !== JSON.stringify(field[key]),
        )
      );
    }),
    retired: new Set(
      schema.metadata
        .retiredFields(orgId, module)
        .flatMap((field) => [
          field.apiName,
          ...(isAddress(field) ? addressPartNames(field.apiName) : []),
        ]),
    ),
    ...(effective.conversionMapping ? { conversionMapping: effective.conversionMapping } : {}),
  };
  effectiveBundles.set(effective, result);
  return result;
}

const UNIQUE_NAMES: Readonly<Record<string, { field: string; message: ErrorText }>> = {
  Products: {
    field: "Product_Name",
    message: errorText("duplicateProductName", "A product with this name already exists."),
  },
  [SERVICES]: {
    field: "Service_Name",
    message: errorText("duplicateServiceName", "A service with this name already exists."),
  },
};

/** Only the scoring service adds this field, together with the module's first rule. */
const SCORE_ID = `${SYSTEM_FIELD_PREFIX}Score`;
const hasScores = (bundle: EffectiveBundle) =>
  bundle.added.some((field) => "id" in field && field.id === SCORE_ID);

/** Likewise from the segmentation service, with the first published segmentation. */
const SEGMENT_ID = `${SYSTEM_FIELD_PREFIX}Segment__s`;
const hasSegment = (bundle: EffectiveBundle) =>
  bundle.added.some((field) => "id" in field && field.id === SEGMENT_ID);
const ABM_ID = `${SYSTEM_FIELD_PREFIX}${ABM_FIELDS[0]}`;
const hasAbm = (bundle: EffectiveBundle) =>
  bundle.added.some((field) => "id" in field && field.id === ABM_ID);

const TAX_FIELDS: ReadonlySet<string> = new Set(["Tax", "Header_Tax"]);
const taxedBundles = new WeakMap<readonly TaxDefinition[], Map<ModuleMetadata, EffectiveBundle>>();

function offersTaxes(field: FieldDefinition): boolean {
  return TAX_FIELDS.has(field.apiName) && field.dataType === "multiselectpicklist";
}

function offerTaxes<Field extends FieldDefinition>(
  fields: readonly Field[],
  taxes: readonly TaxDefinition[],
): Field[] {
  const picklist = taxes.map((tax) => ({ displayValue: taxLabel(tax), storedValue: tax.name }));
  return fields.map((field) => (offersTaxes(field) ? { ...field, picklist } : field));
}

/** The tax fields offer the taxes of the organisation; both definitions are replaced, not edited. */
function withTaxChoices(
  bundle: EffectiveBundle,
  taxes: readonly TaxDefinition[] | undefined,
): EffectiveBundle {
  if (!taxes || !bundle.metadata.fields.some(offersTaxes)) return bundle;
  const known = taxedBundles.get(taxes) ?? new Map<ModuleMetadata, EffectiveBundle>();
  taxedBundles.set(taxes, known);
  const cached = known.get(bundle.metadata);
  if (cached) return cached;
  const result: EffectiveBundle = {
    ...bundle,
    metadata: { ...bundle.metadata, fields: offerTaxes(bundle.metadata.fields, taxes) },
    constrained: offerTaxes(bundle.constrained, taxes),
  };
  known.set(bundle.metadata, result);
  return result;
}

/** A document keeps a tax that the organisation removed since; the line rules know its rate. */
function withStoredTaxes(
  fields: readonly FieldDefinition[],
  stored: Readonly<Record<string, FieldValue>>,
): readonly FieldDefinition[] {
  const names = headerTaxRates(stored).map((tax) => tax.name);
  if (!names.length) return fields;
  return fields.map((field) =>
    field.apiName === "Header_Tax" && field.picklist
      ? {
          ...field,
          picklist: [
            ...field.picklist,
            ...names.map((name) => ({ displayValue: name, storedValue: name })),
          ],
        }
      : field,
  );
}

const madeParentBundles = new WeakMap<RecordState["made"], Map<ModuleMetadata, EffectiveBundle>>();
/** Notes, files and activities can belong to records of the organization's own modules. */
function withOwnParents(bundle: EffectiveBundle, made: RecordState["made"]): EffectiveBundle {
  const { metadata } = bundle;
  if (!made.size) return bundle;
  const known = madeParentBundles.get(made) ?? new Map<ModuleMetadata, EffectiveBundle>();
  madeParentBundles.set(made, known);
  const cached = known.get(metadata);
  if (cached) return cached;
  const fields = withMadeParents(metadata.apiName, metadata.fields, made);
  const result =
    fields === metadata.fields ? bundle : { ...bundle, metadata: { ...metadata, fields } };
  known.set(metadata, result);
  return result;
}

/** The adapter's full surface: the record port plus the facades sharing its state. */
export type FixtureRecordService = RecordService &
  Required<
    Pick<
      RecordService,
      | "convertQuoteToInvoice"
      | "convertDocument"
      | "decideRegistration"
      | "conversionTargets"
      | "previewDelete"
      | "previewImportUndo"
      | "priceBooksOf"
      | "previewLines"
      | "guidedFlows"
      | "guidedProducts"
      | "listTaxes"
      | "saveTaxes"
      | "bookingSettings"
      | "saveBookingPreferences"
      | "bookingTimes"
      | "pendingAppointments"
      | "ruleScores"
      | "recordSegment"
      | "recordAbm"
      | "recordNamer"
      | "assignmentPermit"
      | "atomically"
      | "markUnit"
      | "othersWait"
      | "canImportLock"
      | "storeWithUnit"
      | "unitStored"
      | "createView"
      | "updateView"
      | "deleteView"
    >
  > &
  ModuleMetadataReader &
  RecordReader &
  RecordScanner &
  RecordViewReader & {
    readonly attachmentLifecycle: AttachmentLifecycle;
    readonly history: RecordHistoryService;
    /** The checks of an update that need no record, without writing (approval process setup). */
    readonly validateUpdate: (module: string, input: RecordInput) => Promise<void>;
    /**
     * What a create would store, with defaults, formulas, numbers and scores, without storing it:
     * for conditions that decide about a record before it exists.
     */
    readonly preview: (module: string, input: RecordInput) => Promise<RecordData>;
    readonly tags: TagService;
    readonly links: RecordLinkService;
    readonly recycleBin: RecycleBinService;
    readonly locking: RecordLockingService;
    readonly sharing: RecordSharingService;
    /** A file the caller uploaded and may name in a record. */
    readonly ownFile: (id: string) => Promise<RecordFile | undefined>;
    readonly territories: RecordTerritoryService & {
      /** Works the rules out for these records again; for the system alone. */
      settle(module: string, ids: readonly string[]): Promise<void>;
    };
    readonly dealTeams: ReturnType<typeof fixtureDealTeams>;
    /** Portal reads; only with a portal actor (ADR 0019a §4). */
    readonly portalSelect: (query: PortalSelectQuery) => PortalSelectResult;
  };
/** Writes resolve once stored; the reads answer directly from an opened store. */
export type AttachmentLifecycle = Omit<
  ReturnType<typeof fixtureAttachmentLifecycle>,
  "publish" | "acknowledgeCleanup"
> & {
  publish(
    ...input: Parameters<ReturnType<typeof fixtureAttachmentLifecycle>["publish"]>
  ): void | Promise<void>;
  acknowledgeCleanup(id: string): void | Promise<void>;
};
const FIXTURE_SERVICE_SHAPE = {
  atomically: "call",
  markUnit: "call",
  othersWait: "sync",
  storeWithUnit: "sync",
  unitStored: "call",
  convertLead: "call",
  convertQuoteToInvoice: "call",
  convertDocument: "call",
  decideRegistration: "call",
  conversionTargets: "call",
  priceBooksOf: "call",
  previewLines: "call",
  guidedFlows: "call",
  guidedProducts: "call",
  listTaxes: "call",
  saveTaxes: "call",
  bookingSettings: "call",
  saveBookingPreferences: "call",
  bookingTimes: "call",
  pendingAppointments: "call",
  ruleScores: "call",
  recordSegment: "call",
  recordAbm: "call",
  recordNamer: "call",
  assignmentPermit: "call",
  merge: "call",
  findDuplicateGroups: "call",
  deduplicate: "call",
  search: "call",
  createView: "call",
  updateView: "call",
  deleteView: "call",
  listKanbanViews: "call",
  getKanbanView: "call",
  createKanbanView: "call",
  updateKanbanView: "call",
  getHomeCurrency: "call",
  getModuleProjection: "call",
  getModule: "call",
  listViews: "call",
  getView: "call",
  list: "call",
  readAll: "call",
  openView: "call",
  scan: "call",
  count: "call",
  summarize: "call",
  get: "call",
  create: "call",
  update: "call",
  validateUpdate: "call",
  preview: "call",
  massUpdate: "call",
  changeOwner: "call",
  previewDelete: "call",
  previewImportUndo: "call",
  canImportLock: "call",
  canImportHistory: "call",
  writeImportedHistory: "call",
  undoImportedHistory: "call",
  delete: "call",
  ownFile: "call",
  portalSelect: "sync",
  attachmentLifecycle: "sync",
  history: ["list"],
  tags: [
    "listTags",
    "createTag",
    "createTags",
    "renameTag",
    "recolorTag",
    "deleteTag",
    "addTags",
    "removeTags",
    "listRecordTags",
    "countTagRecords",
  ],
  links: ["list", "add", "remove", "connections", "connect", "disconnect"],
  recycleBin: ["list", "restore", "purge", "empty"],
  territories: ["of", "choices", "assign", "settle"],
  dealTeams: [
    ...["of", "add", "addPreferred", "change", "remove", "withTeam", "manages"],
    ...[
      "settings",
      "configure",
      "activate",
      "setup",
      "preferredTeam",
      "savePreferredTeam",
      "leave",
    ],
  ],
  locking: ["setup", "configure", "remove", "info", "lock", "unlock", "assertAllowed"],
  sharing: ["info", "save", "revoke", "leave"],
} as const satisfies Record<keyof FixtureRecordService, "call" | "sync" | readonly string[]>;

/** What a team module switches on or off for each profile besides its records. */
const teamFeature = (module: string): "notes" | "attachments" | undefined =>
  module === "Notes" ? "notes" : module === "Attachments" ? "attachments" : undefined;

export function createFixtureRecordService(
  context: OrgContext,
  options?: FixtureRecordServiceOptions,
  /** The store is open and current: only for the service behind a deferred one. */
  opened = false,
): FixtureRecordService {
  const ctx = { ...context };
  const isWebformActor = options?.actor?.kind === "webform";
  const recordAuthor = options?.actor?.kind === "webform" ? options.actor.createdBy : ctx.userId;
  const webformFormName = options?.actor?.kind === "webform" ? options.actor.formName : undefined;
  const isCadenceActor = options?.actor?.kind === "cadence";
  const cadenceActor = options?.actor?.kind === "cadence" ? options.actor : undefined;
  const isJourneyActor = options?.actor?.kind === "journey";
  const journeyActor = options?.actor?.kind === "journey" ? options.actor : undefined;
  const portalActor = options?.actor?.kind === "portal" ? options.actor : undefined;
  // The portal actor is neither a member (no AccessSnapshot) nor the system bypass (§4.3).
  if (portalActor && (options?.access || options?.system))
    throw new Error("A portal actor cannot carry member access or the system flag.");
  let webformRecordsCreated = 0;
  const assertWebformCanRead = () => {
    if (isWebformActor) {
      throw new ForbiddenError("Webform actor cannot read records", "permission_denied");
    }
  };
  const coverWriteConflicts = options?.coverWriteConflicts;
  const assertWebformCanMutate = () => {
    if (isWebformActor) {
      throw new ForbiddenError(
        "Webform actor cannot update or delete records",
        "permission_denied",
      );
    }
  };
  const assertExecutionActorCanAccess = (module: string) => {
    if (isCadenceActor && cadenceActor) {
      const allowed = new Set([
        ...(cadenceActor.module ? [cadenceActor.module] : []),
        ...(cadenceActor.allowedModules ?? []),
        "Tasks",
        "Calls",
        "Events",
      ]);
      if (!allowed.has(module)) {
        throw new ForbiddenError(
          `Cadence actor cannot access module '${module}'`,
          "permission_denied",
        );
      }
    }
    if (isJourneyActor && journeyActor) {
      const allowed = new Set([
        ...(journeyActor.module ? [journeyActor.module] : []),
        ...(journeyActor.allowedModules ?? []),
        "Tasks",
        "Calls",
      ]);
      if (!allowed.has(module)) {
        throw new ForbiddenError(
          `Journey actor cannot access module '${module}'`,
          "permission_denied",
        );
      }
    }
  };
  const assertCadenceCanAccess = assertExecutionActorCanAccess;

  const clock = () => options?.now?.() ?? new Date();
  const timeZone = ctx.timeZone ?? DEFAULT_ORGANIZATION_TIME_ZONE;
  const { fiscalYear } = ctx;
  /** What records hold for everyone is worked out in the organization's zone, not the reader's. */
  const orgTimeZone = ctx.orgTimeZone ?? timeZone;
  const access = opened
    ? undefined
    : storedServiceAccess(
        ctx,
        clock,
        () => createFixtureRecordService(context, options, true),
        options?.freshReads,
      );
  if (access) return deferredService(FIXTURE_SERVICE_SHAPE, access);
  const state = readyStore(ctx, clock);
  if (!state) throw new Error("Record state is unavailable");
  if (state.schema && options?.schema && state.schema !== options.schema)
    throw new ConflictError(
      errorText("schemaCoordinatorExists", "Organization already has a schema coordinator."),
    );
  // Every service of the organization reads the same fields, also one nobody configured.
  const schema = state.schema ?? options?.schema ?? fixtureSchemaCoordinator();
  state.schema = schema;
  if (schema !== fixtureSchemaCoordinator())
    for (const module of moduleNamesOf(state.made))
      if (schema.metadata.hasModule(module))
        schema.register(
          ctx.orgId,
          module,
          recordSource(
            state,
            module,
            (apiName) =>
              schema.read(ctx.orgId, module).fields.find((field) => field.apiName === apiName)
                ?.id ?? apiName,
          ),
        );
  state.memberIds.add(ctx.userId);

  // Reads the current records at every call, so one map serves the whole service.
  const historyDefinition = (module: string) => historyDefinitions(state.customization).get(module);
  const registered = (module: string) =>
    hasModule(state.made, module) || Boolean(historyDefinition(module));
  const activeHistory = (module: string) => {
    const definition = historyDefinition(module);
    return definition?.enabled && !definition.retired && hasModule(state.made, definition.parent)
      ? definition
      : undefined;
  };
  const moduleBundle = (module: string) => moduleBundleOf(state.made, module);
  const referenceTargets = new Map<string, FixtureReferenceModule>();
  const referenceModules = {
    get(name: string): FixtureReferenceModule | undefined {
      if (!registered(name)) return undefined;
      const known = referenceTargets.get(name);
      if (known) return known;
      const target = {
        displayNameField: bundleFor(name).displayNameField,
        getRecord: (id: string) => state.modules.get(name)?.records.get(id),
      };
      referenceTargets.set(name, target);
      return target;
    },
  };

  /** Stores what goes with a write, once the write is made and before anybody hears of it. */
  type CompanionStore<T> = (result: T) => Promise<void>;

  const moduleExists = (module: string) => {
    if (!historyDefinition(module)) moduleBundle(module);
  };
  const taxList = () => state.taxes.get("list") ?? organisationTaxes;
  const historyOf = (module: string) => {
    const definition = historyDefinition(module);
    if (!definition) return undefined;
    return historyBundle(
      definition,
      hasModule(state.made, definition.parent) ? bundleFor(definition.parent).metadata.fields : [],
    );
  };
  /** The history kept in a module, the one of the stages of deals included. */
  const followedHistory = (module: string) =>
    module === "DealHistory"
      ? stageHistoryDetails(bundleFor("Deals").metadata.fields)
      : historyOf(module);
  const bundleFor = (module: string): EffectiveBundle => {
    const history = historyOf(module);
    if (history) return { ...history.bundle, added: [], constrained: [], retired: NO_NAMES };
    const bundle = withTaxChoices(
      withOwnParents(effectiveBundle(moduleBundle(module), schema, ctx.orgId, module), state.made),
      state.taxes.get("list"),
    );
    if (module !== "DealHistory") return bundle;
    return {
      ...bundle,
      ...stageHistoryBundle(bundle, stageHistoryDetails(bundleFor("Deals").metadata.fields)),
    };
  };
  const historyLists = (
    module: string,
    fields: readonly FieldDefinition[],
    acc: RecordAccessChecker | undefined,
  ) =>
    fields.flatMap(({ apiName, historyTracking }) =>
      historyTracking?.apiName && historyTracking.enabled && !acc?.hiddenFields(module).has(apiName)
        ? [
            {
              module: historyTracking.apiName,
              label: historyTracking.label,
              parentField: HISTORY_PARENT,
            },
          ]
        : [],
    );
  const hasActivityTime = (bundle: FixtureModuleBundle) =>
    bundle.metadata.fields.some(
      ({ apiName, dataType }) => apiName === LAST_ACTIVITY_TIME && dataType === "datetime",
    );
  const editTimes = (
    bundle: FixtureModuleBundle,
    before: RecordData,
    stamp: string,
    mapped?: string,
  ) => ({
    Modified_Time: stamp,
    ...(hasActivityTime(bundle)
      ? {
          [LAST_ACTIVITY_TIME]:
            mapped ??
            (isLaterActivity(stamp, before.fields[LAST_ACTIVITY_TIME])
              ? stamp
              : before.fields[LAST_ACTIVITY_TIME]),
        }
      : {}),
  });
  const bookingPreferences = () => state.booking.get("preferences") ?? DEFAULT_BOOKING_PREFERENCES;
  const readSettings = () => ({
    preferences: bookingPreferences(),
    timeZone,
    orgTimeZone,
  });
  const territories = territoryEngine(
    state,
    (module) => bundleFor(module).metadata.fields,
    () => transactionOriginal !== undefined,
  );
  const kanbanViews = createFixtureKanbanViews(ctx, bundleFor, state);
  let transactionOriginal: Map<string, FixtureModuleStore> | undefined;
  let hookCopies = new Set<string>();
  let stagedScans = 0;
  const moduleStore = (module: string) => {
    moduleExists(module);
    let moduleState = state.modules.get(module);
    if (!moduleState && historyDefinition(module)) {
      moduleState = { records: state.fork(new Map()), nextId: 1n };
      if (transactionOriginal) state.modules.set(module, moduleState);
    }
    if (!moduleState) throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
    // Generic writes replace rows; copy the map without duplicating untouched rows.
    if (transactionOriginal?.get(module) === moduleState) {
      const staged = { ...moduleState, records: state.fork(moduleState.records) };
      state.modules.set(module, staged);
      return staged;
    }
    return moduleState;
  };
  const hookModuleStore = (module: string) => {
    const staged = moduleStore(module);
    // Hooks may mutate rows in place, including cross-module records. Give them
    // owned rows once per module, before any mutable access is returned.
    if (transactionOriginal && !hookCopies.has(module)) {
      const original = transactionOriginal.get(module);
      if (staged.records instanceof VersionedMap) staged.records.ownRows(original?.records, copy);
      else
        staged.records = openRows(
          [...staged.records].map(([id, record]) => [
            id,
            original?.records.get(id) === record ? copy(record) : record,
          ]),
        );
      hookCopies.add(module);
    }
    return staged;
  };
  const customViews = createFixtureCustomViews(
    ctx,
    clock,
    (module) => {
      const { metadata, views } = bundleFor(module);
      return { fields: metadata.fields, systemViews: views };
    },
    state,
  );
  /** P22 #5: a view is shared only with members and roles of this organization. */
  const assertSharingSubjects = async (sharing: ViewSharing | undefined) => {
    if (sharing?.access !== "selected") return;
    const members = new Set(
      options?.listMemberIds ? await options.listMemberIds() : [...state.memberIds],
    );
    const roles = options?.listRoleIds ? new Set(await options.listRoleIds()) : null;
    const unknown =
      (sharing.userIds ?? []).some((id: string) => !members.has(id)) ||
      (roles !== null && (sharing.roleIds ?? []).some((id: string) => !roles.has(id)));
    if (unknown) throw new ValidationError({ sharing: [refusalText("viewSharingUnknown")] });
  };
  const viewViewer = (module: string, acc: RecordAccessChecker | undefined): ViewViewer =>
    acc
      ? {
          userId: acc.viewer.userId,
          roleId: acc.viewer.roleId,
          administrator: acc.viewer.administrator,
          manages: acc.viewer.managesViews,
          hidden: acc.hiddenFields(module),
          absent: acc.absentFields(module),
          hiddenOf: (other) => acc.hiddenFields(other),
          opens: (other) => acc.canView(other),
        }
      : {
          ...{ userId: ctx.userId, administrator: true, manages: true },
          ...{ hidden: NO_NAMES, absent: NO_NAMES, hiddenOf: () => NO_NAMES },
          opens: () => true,
        };
  const viewAs = (view: ListView, module: string, acc: RecordAccessChecker) =>
    projectViewForViewer(view, acc.hiddenFields(module), acc.absentFields(module));
  const restrictionsOf = (module: string, acc: RecordAccessChecker) => ({
    hidden: acc.absentFields(module),
    readOnly: acc.readOnlyFields(module),
    masks: acc.shownMasks(module),
  });
  /** The ready views, with the two of shared records where records are shared. */
  const systemViews = (module: string, acc: RecordAccessChecker | undefined) => {
    const { views, metadata } = bundleFor(module);
    const usual = views.find((view) => view.isDefault) ?? views[0];
    if (!usual || !acc || !viewer || !hasShareViews(module)) return views;
    if (isOpenModule(viewer.snapshot, module)) return views;
    return [
      ...views,
      ...Object.entries(SHARE_VIEWS).map(
        ([kind, name]): ListView => ({
          ...usual,
          id: shareViewId(kind as ShareView, module),
          name: `${metadata.pluralLabel} ${name}`,
          systemDefined: true,
          isDefault: false,
        }),
      ),
    ];
  };
  /** The view as its viewer may see it: hidden fields never appear in it. */
  const viewFor = (module: string, id: string, acc: RecordAccessChecker | undefined): ListView => {
    const system = systemViews(module, acc).find((candidate) => candidate.id === id);
    if (system) return acc ? viewAs(system, module, acc) : system;
    const view = customViews.get(module, id, viewViewer(module, acc));
    if (!view) throw new NotFoundError(errorText("viewNotFound", "View not found."));
    return view;
  };
  /** What the view filters by, which includes criteria the viewer may not read. */
  const viewCriteria = (module: string, id: string, acc: RecordAccessChecker | undefined) => {
    const system = systemViews(module, acc).find((candidate) => candidate.id === id);
    return system ? system.criteria : customViews.criteria(module, id, viewViewer(module, acc));
  };
  const viewRelatedModules = (module: string, id: string, acc: RecordAccessChecker | undefined) =>
    systemViews(module, acc).some((candidate) => candidate.id === id)
      ? undefined
      : customViews.relatedModules(module, id, viewViewer(module, acc));
  const noteParentVisible = (fields: RecordData["fields"]) => {
    const parent = fields.Parent_Id;
    return (
      isJsonObject(parent) &&
      typeof parent.module === "string" &&
      typeof parent.id === "string" &&
      registered(parent.module) &&
      moduleStore(parent.module).records.has(parent.id) &&
      options?.canReadRecord?.(parent.module, parent.id) !== false
    );
  };
  const historyParentVisible = (module: string, record: RecordData) => {
    const history = historyDefinition(module);
    if (!history) return true;
    const parent = attachmentParent(record.fields[HISTORY_PARENT]);
    return Boolean(
      parent &&
        parent.module === history.parent &&
        state.modules.get(parent.module)?.records.has(parent.id) &&
        options?.canReadRecord?.(parent.module, parent.id) !== false,
    );
  };
  const assertNoteParentVisible = (module: string, fields: RecordData["fields"]) => {
    if (module === "Notes" && !noteParentVisible(fields))
      throw new NotFoundError(errorText("recordNotFound", "Record not found."));
  };
  const childLevel: ChildLevelResolver = (module, fields, levelOf) => {
    if (
      !historyDefinition(module) &&
      ![
        "Notes",
        "Attachments",
        "Contact_Roles",
        "Campaign_Members",
        "DealHistory",
        ...PROJECT_CHILD_MODULES,
      ].includes(module)
    )
      return undefined;
    // Templates belong to everybody who works with projects; the profile says what one may do.
    if (module === PROJECT_TEMPLATES) return "read_write_delete";
    let parent: { module: string; id: string } | undefined;
    if (module === "Notes" || historyDefinition(module))
      parent = attachmentParent(fields.Parent_Id);
    else if (module === "DealHistory") parent = attachmentParent(fields.Potential_Name);
    else if (module === "Contact_Roles") parent = attachmentParent(fields.Deal);
    else if (module === "Campaign_Members") parent = attachmentParent(fields.Campaign);
    else if (module === MILESTONES || module === TIME_LOGS)
      parent = attachmentParent(fields.Project);
    else {
      try {
        parent = attachmentUltimateParent(fields as RecordData["fields"], hookContext);
      } catch {
        return "none";
      }
    }
    const parentRecord = parent && moduleStore(parent.module).records.get(parent.id);
    if (!parent || !parentRecord) return "none";
    const feature = teamFeature(module);
    if (feature && reader?.childAllowed(parent.module, `${feature}View`) === false) return "none";
    const author = fields.Created_By;
    const authorId =
      typeof author === "string" ? author : isJsonObject(author) ? author.id : undefined;
    return childRecordLevel(levelOf(parent.module, parentRecord.fields), authorId === ctx.userId);
  };
  /** A team module answers nobody outside it, not even with its fields and views (ADR 0046). */
  const assertKnown = (acc: RecordAccessChecker | undefined, module: string) => {
    const history = historyDefinition(module);
    if ((history && !activeHistory(module)) || (acc && !acc.knows(module)))
      throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
  };
  const relatedColumnsFor = <T extends ModuleMetadata>(
    metadata: T,
    access: RecordAccessChecker | undefined,
  ): T => {
    const { relatedListColumns, relatedListSorts } = metadata;
    if (!relatedListColumns && !relatedListSorts) return metadata;
    /** The settings of the lists that the reader has, by the key of today, with what `shown` leaves. */
    const known = <S extends { module: string }>(
      settings: Readonly<Record<string, S>>,
      shown: (setting: S, active: ReadonlyMap<string, FieldDefinition>) => S | undefined,
    ): Record<string, S> =>
      Object.fromEntries(
        Object.entries(settings).flatMap(([listId, setting]) => {
          const { module } = setting;
          const history = historyDefinition(module);
          if (
            !(hasModule(state.made, module) || history) ||
            (access && !access.canView(history?.parent ?? module))
          )
            return [];
          const bundle = bundleFor(module);
          const hidden = access?.hiddenFields(module);
          if (
            listId.startsWith("custom-") &&
            !bundle.added.some(
              (field) =>
                field.dataType === "lookup" &&
                lookupRelatedListId(module, field.apiName) === listId &&
                lookupTargetModules(field).includes(metadata.apiName) &&
                !hidden?.has(field.apiName),
            )
          )
            return [];
          let key = listId;
          if (listId.startsWith("linked-")) {
            const link = linkedRelatedColumnKeys(
              metadata.apiName,
              module,
              bundle.metadata.fields,
            ).find(({ key, legacy }) => key === listId || legacy === listId);
            if (
              !link ||
              hidden?.has(link.field) ||
              (link.key !== listId && settings[link.key]?.module === module)
            )
              return [];
            key = link.key;
          }
          const fieldsForReader = access
            ? withKnownTargets(bundle.metadata.fields, (target) => access.knows(target))
            : bundle.metadata.fields;
          const kept = shown(
            setting,
            new Map(fieldsForReader.map((field) => [field.apiName, field])),
          );
          return kept ? [[key, kept]] : [];
        }),
      );
    return {
      ...metadata,
      ...(relatedListColumns
        ? {
            relatedListColumns: known(relatedListColumns, ({ module, fields }, active) => {
              const absent = access?.absentFields(module);
              return {
                module,
                fields: fields.filter((name) => active.has(name) && !absent?.has(name)),
              };
            }),
          }
        : {}),
      ...(relatedListSorts
        ? {
            // An order by a field that the reader does not see, or only its mask, would give it away.
            relatedListSorts: known(relatedListSorts, (sort, active) =>
              sortedField(sort.module, sort.field, (name) => {
                if (access && name !== sort.module && !access.canView(name)) return undefined;
                const hidden = access?.hiddenFields(name);
                const fields =
                  name === sort.module ? [...active.values()] : bundleFor(name).metadata.fields;
                return fields.filter(({ apiName }) => !hidden?.has(apiName));
              })
                ? sort
                : undefined,
            ),
          }
        : {}),
    };
  };
  const knownTargets = <T extends { fields: readonly FieldDefinition[] }>(
    acc: RecordAccessChecker,
    metadata: T,
  ): T => {
    const fields = withKnownTargets(metadata.fields, (module) => acc.knows(module));
    return fields === metadata.fields ? metadata : { ...metadata, fields };
  };
  /**
   * The profile gate of a write inside a team module, held here because its profiles are about
   * one module: whoever runs the write, a page, code or a wizard, comes through this service.
   */
  const assertTeamWrite = (
    acc: RecordAccessChecker | undefined,
    module: string,
    action: "create" | "edit" | "delete",
    fields: Readonly<Record<string, FieldValue>>,
  ) => {
    if (!acc) return;
    const refuse = () => new ForbiddenError(undefined, "permission_denied");
    if (acc.isTeamModule(module)) {
      assertKnown(acc, module);
      if (!acc.can(module, action)) throw refuse();
      return;
    }
    const feature = teamFeature(module);
    if (!feature) return;
    let parent = attachmentParent(fields.Parent_Id);
    if (parent?.module === "Notes")
      parent = attachmentParent(
        state.modules.get("Notes")?.records.get(parent.id)?.fields.Parent_Id,
      );
    if (!parent || !acc.isTeamModule(parent.module)) return;
    const wanted = {
      create: "Create",
      edit: feature === "notes" ? "Edit" : "Create",
      delete: "Delete",
    };
    if (!acc.childAllowed(parent.module, `${feature}${wanted[action]}` as TeamChildAction))
      throw refuse();
  };
  /** 403 like the route gate when the profile cannot view the module (MEP-1516). */
  const assertModuleView = (acc: RecordAccessChecker | undefined, module: string) => {
    assertKnown(acc, module);
    if (acc && !acc.canView(module)) throw new ForbiddenError(undefined, "permission_denied");
  };
  /** The records this user has appointments with, while the organization shares those. */
  let shared: { appointments: unknown; ids: ReadonlySet<string> } | undefined;
  const sharedByAppointment = (module: string, id: string) => {
    if (!bookingPreferences().shareRelatedRecord) return false;
    const appointments = moduleStore(APPOINTMENTS).records;
    if (shared?.appointments !== appointments)
      shared = {
        appointments,
        ids: new Set(
          [...appointments.values()].flatMap(({ fields }) => {
            if (fields.Owner !== ctx.userId || fields.Status === "Cancelled") return [];
            return APPOINTMENT_LINKS.flatMap((link) => {
              const ref = attachmentParent(fields[link]);
              return ref && linkCap(state.modules, APPOINTMENTS, fields, link) !== "none"
                ? [`${ref.module}:${ref.id}`]
                : [];
            });
          }),
        ),
      };
    return shared.ids.has(`${module}:${id}`);
  };
  /**
   * Members of a project may read it. Its tasks are open to whoever the project is open to: they
   * can be changed with the right to edit the project, and deleted only with their own rights.
   * A project that is only shared opens none: `projectLevel` leaves shares out.
   */
  const grantedByProject = (
    userId: string,
    [module, fields, levelOf]: Parameters<RecordAccessGrant>,
    projectLevel = levelOf,
  ): AccessLevel => {
    if (module === PROJECTS) return memberIdsOf(fields.Members).includes(userId) ? "read" : "none";
    const project = module === "Tasks" ? projectOfTask(fields) : null;
    const record = project ? liveRows(PROJECTS).get(project) : undefined;
    if (!record) return "none";
    const level = minLevel(projectLevel(PROJECTS, record.fields), "read_write");
    return minLevel(level, linkCap(state.modules, module, fields, "What_Id"));
  };
  const liveRows = (module: string): ReadonlyMap<string, RecordData> =>
    state.modules.get(module)?.records ?? new Map();
  /** Milestones are part of the plan of a project, and only its editors log time for others. */
  const assertProjectRow = async (
    module: string,
    input: RecordInput,
    before?: Readonly<Record<string, FieldValue>>,
  ) => {
    if (module !== MILESTONES && module !== TIME_LOGS) return;
    const acc = await accessFor();
    if (!acc) return;
    const values = { ...before, ...input };
    const task = liveRows("Tasks").get(linkedId(values.Task, "Tasks") ?? "");
    const id =
      module === MILESTONES
        ? linkedId(values.Project, PROJECTS)
        : task && projectOfTask(task.fields);
    const project = liveRows(PROJECTS).get(id ?? "");
    // A missing project is refused by the rules of the module.
    if (!project) return;
    const own = module === TIME_LOGS && (values.Member ?? ctx.userId) === ctx.userId;
    acc.assert(PROJECTS, project.fields, own ? "read" : "edit");
  };
  let checkerPromise: Promise<RecordAccessChecker | undefined> | undefined;
  /** The loaded checker, for the synchronous read projection. */
  let reader: RecordAccessChecker | undefined;
  const hiddenTarget = (module: string, id: string, field?: string) => {
    if (!registered(module)) return false;
    const target = moduleStore(module).records.get(id);
    // The connected-to list is stored unchecked, so to a restricted reader a missing record
    // has to look like a hidden one.
    if (!target) return field === "Connected_To__s" && reader !== undefined;
    if (options?.canReadRecord?.(module, id) === false) return true;
    return reader ? !reader.visible(module, target.fields) : false;
  };
  const isLive = (module: string, id: string) =>
    state.modules.get(module)?.records.has(id) === true;
  const isRecoverable = (module: string, id: string) =>
    state.modules.get(module)?.deletedRecords?.has(id) === true;
  const liveLinks = (module: string, fields: RecordData["fields"]) =>
    withLiveLinks(
      bundleFor(module).metadata.fields,
      currentRows(bundleFor(module).metadata.fields, fields, isLive),
      isLive,
    );
  let hiddenName = RESTRICTED_NAME;
  /** Hidden links look like "No access" to this reader (ADR 0017 §4.5). */
  const mask = (module: string, record: RecordData) =>
    maskRestrictedRefs(record, referenceFieldNames(bundleFor(module).metadata.fields), {
      hidden: hiddenTarget,
      label: hiddenName,
      renamed: legibleName,
    });
  /** The name of a linked person for a reader who sees only a part of it. */
  const legibleName = (module: string, id: string) =>
    partsHiddenIn(module).length ? (partialName(module, id) ?? hiddenName) : undefined;
  const restoreRefs = (
    module: string,
    input: RecordInput,
    sourceId: string,
    mode: "update" | "clone",
  ) =>
    restoreRestrictedRefs(
      input,
      referenceFieldNames(bundleFor(module).metadata.fields),
      // The marker of a list counts what the reader was shown.
      liveLinks(module, recordFor(module, sourceId).fields),
      hiddenTarget,
      mode,
    );
  const fieldsForAccess = (module: string) =>
    registered(module) ? bundleFor(module).metadata.fields : undefined;
  const concealed = concealedFields(fieldsForAccess);
  /**
   * A full name is made of other fields, and a reader gets it from those they may see. Whatever
   * shows, finds, compares or sorts by the name of a record goes through these.
   */
  const partsHidden = new Map<string, readonly string[]>();
  const partsHiddenIn = (module: string): readonly string[] => {
    if (!reader || !registered(module)) return [];
    const known = partsHidden.get(module);
    if (known) return known;
    const hidden = hiddenNameParts(bundleFor(module).displayNameField, reader.hiddenFields(module));
    partsHidden.set(module, hidden);
    return hidden;
  };
  /**
   * The calculated columns of a history with their present definitions, where this reader may not
   * have every value. What another definition came to is kept from them, row by row.
   */
  const definitionsBinding = new WeakMap<object, readonly (readonly [string, string])[]>();
  const definitionsBindingIn = (module: string) => {
    const history = reader && isPicklistHistoryModule(module) ? followedHistory(module) : undefined;
    if (!reader || !history) return [];
    // The same object for as long as nobody changes a definition.
    const { definitions } = workedOutOf(history, fieldsForAccess);
    const known = definitionsBinding.get(definitions);
    if (known) return known;
    const now = Object.entries(definitions);
    const binding =
      now.length && !reader.seesEverything(moduleNamesOf(state.made).filter(canRollUp)) ? now : [];
    definitionsBinding.set(definitions, binding);
    return binding;
  };
  const legibleIn = (module: string) => {
    const hidden = partsHiddenIn(module);
    const definitions = definitionsBindingIn(module);
    return definitions.length
      ? (record: RecordData) => withoutOutdated(record, definitions)
      : (record: RecordData) => withLegibleName(record, hidden);
  };
  /** The name of a stored record of which this reader sees only a part; undefined otherwise. */
  const partialName = (module: string, id: string): string | undefined => {
    const store = partsHiddenIn(module).length ? state.modules.get(module) : undefined;
    const row = store?.records.get(id) ?? store?.deletedRecords?.get(id);
    const name = row && legibleIn(module)(row).fields[bundleFor(module).displayNameField];
    return typeof name === "string" ? name : undefined;
  };
  const shownTargets = new Map<string, FixtureReferenceModule>();
  /** The records that links name, with the names that this reader sees. */
  const shownModules = {
    get(name: string): FixtureReferenceModule | undefined {
      const target = referenceModules.get(name);
      if (!target || !reader) return target;
      const known = shownTargets.get(name);
      if (known) return known;
      const legible = legibleIn(name);
      const shown = {
        ...target,
        getRecord: (id: string) => {
          const record = target.getRecord(id);
          return record && legible(record);
        },
      };
      shownTargets.set(name, shown);
      return shown;
    },
  };
  /** The fields whose stored value is the one that this reader gets. */
  const plainFields = (module: string): ReadonlySet<string> => {
    const bundle = bundleFor(module);
    const plain = storedAsShown(bundle);
    const parted = partsHiddenIn(module).length > 0;
    const definitions = definitionsBindingIn(module);
    if (!parted && !definitions.length) return plain;
    const other = new Set(definitions.map(([name]) => name));
    if (parted) other.add(bundle.displayNameField);
    return new Set([...plain].filter((name) => !other.has(name)));
  };
  const addressFields = addressFieldsOf(fieldsForAccess);
  const accessHistories = new WeakMap<
    object,
    NonNullable<ReturnType<NonNullable<Parameters<typeof createRecordAccessChecker>[8]>>>
  >();
  /** The rules of the organization for one member, with what else a record may give them. */
  const checkerOf = (
    snapshot: AccessSnapshot,
    shared?: { own: RecordAccessChecker; level: RecordAccessChecker["level"] },
    throughAppointments = snapshot.userId === ctx.userId,
  ) =>
    createRecordAccessChecker(
      snapshot,
      childLevel,
      concealed,
      throughAppointments ? sharedByAppointment : undefined,
      territories.territoriesOf,
      teamAccess(state, snapshot.userId),
      (...record) =>
        maxLevel(
          grantedByProject(snapshot.userId, record, shared?.own.level),
          shared?.level(record[0], record[1]) ?? "none",
        ),
      addressFields,
      (module) => {
        const history = followedHistory(module);
        if (!history) return undefined;
        // Asked for every row, so what is worked out waits until somebody needs it.
        let known = accessHistories.get(history);
        if (!known) {
          const { parent, value, sources } = history;
          known = {
            ...{ parent, value, sources },
            madeOf: () => workedOutOf(history, fieldsForAccess).madeOf,
          };
          accessHistories.set(history, known);
        }
        return known;
      },
    );
  /** The viewer's own rights, without what others shared with them. */
  let viewer: { own: RecordAccessChecker; snapshot: AccessSnapshot } | undefined;
  const accessFor = () =>
    // One snapshot per service instance (one request); undefined = system actor.
    (checkerPromise ??= options?.access
      ? options.access().then(async (snapshot) => {
          hiddenName = await restrictedName(ctx);
          const own = checkerOf(snapshot);
          const sharers = new Map<string, RecordAccessChecker>();
          const grants = shareGrants({
            shares: () => state.recordShares,
            viewer: snapshot,
            fields: (module) => (registered(module) ? bundleFor(module).metadata.fields : []),
            isOpen: (module, fields) =>
              !Object.hasOwn(activityRules, module) ||
              activityState(module, { id: "", fields }, clock(), timeZone) === "open",
            cap: (...link) => linkCap(state.modules, ...link),
            sharerLevel: (userId, ...record) => sharers.get(userId)?.level(...record) ?? "none",
          });
          if (!own.viewer.administrator)
            for (const userId of grants.sharers()) {
              // Somebody who has left can open nothing any more.
              const theirs = await sharerAccess(ctx, userId);
              if (theirs) sharers.set(userId, checkerOf(theirs));
            }
          viewer = { own, snapshot };
          reader = own.viewer.administrator
            ? own
            : checkerOf(snapshot, { own, level: grants.level });
          return reader;
        })
      : Promise.resolve(undefined));
  // The history reader's permission hooks are synchronous; the guard below resolves the access
  // checker before every read so the timeline follows the same record and field rules (§4.5).
  let historyAccess: RecordAccessChecker | undefined;
  const guardedHistory = (inner: RecordHistoryService): RecordHistoryService => ({
    async list(module, recordId, query) {
      assertWebformCanRead();
      historyAccess = await accessFor();
      assertModuleView(historyAccess, module);
      return inner.list(module, recordId, query);
    },
  });
  /** Who may change a record only because it is shared keeps its owner; full access is needed. */
  const assertOwnerFree = async (module: string, ids: readonly string[], owner: FieldValue) => {
    const acc = await accessFor();
    if (!acc || !viewer) return;
    for (const id of ids) {
      const fields = moduleStore(module).records.get(id)?.fields;
      if (!fields || ownerIdOf(fields.Owner) === ownerIdOf(owner)) continue;
      if (
        acc.level(module, fields) !== "read_write_delete" &&
        !viewer.own.mayHandOver(module, fields)
      )
        throw new ForbiddenError(
          errorText(
            "sharedOwner",
            "This record is shared with you without the right to change its owner.",
          ),
          "permission_denied",
        );
    }
  };
  const linksToCap = (module: string): readonly string[] =>
    module === APPOINTMENTS
      ? APPOINTMENT_LINKS
      : registered(module)
        ? relatedLinks(module, bundleFor(module).metadata.fields)
        : [];
  /**
   * What the writer may do by their own rights with the record that a new link opens: the one that
   * has the link, or for an appointment the one it is about. A new record is all the writer's own.
   */
  const mostThroughLink = (
    module: string,
    link: string,
    before: Readonly<Record<string, FieldValue>> | undefined,
    after: Readonly<Record<string, FieldValue>>,
  ): AccessLevel => {
    if (!options?.access) return "read_write_delete";
    if (module === APPOINTMENTS) {
      const target = attachmentParent(after[link]);
      const record = target && liveRows(target.module).get(target.id);
      if (!target || !record) return "read_write_delete";
      // Not through the appointment that is being written.
      return viewer
        ? checkerOf(viewer.snapshot, undefined, false).level(target.module, record.fields)
        : "none";
    }
    if (!before) return "read_write_delete";
    return viewer?.own.level(module, before) ?? "none";
  };
  /** The members of a project may read it, so only who may edit it without a share names them. */
  const assertMembersFree = (previous: ReadonlyMap<string, FixtureModuleStore>) => {
    const [old, current] = [previous.get(PROJECTS)?.records, state.modules.get(PROJECTS)?.records];
    if (old === current) return;
    for (const id of changedKeys(old, current) ?? current?.keys() ?? []) {
      const [before, after] = [old?.get(id), current?.get(id)];
      if (!before || !after || before === after) continue;
      if (sameValue(before.fields.Members ?? null, after.fields.Members ?? null)) continue;
      if (!editsAlone(PROJECTS, before.fields))
        throw new ForbiddenError(
          errorText(
            "sharedMembers",
            "This project is shared with you without the right to change its members.",
          ),
          "permission_denied",
        );
    }
  };
  /** Refuses what would outlive a share from somebody who may edit the records only through it. */
  const editsAlone = (module: string, fields: Readonly<Record<string, FieldValue>>) =>
    !options?.access || (viewer && levelAllows(viewer.own.level(module, fields), "edit")) === true;
  const assertOwnEdit = async (module: string, ids: readonly string[]) => {
    await accessFor();
    for (const id of ids)
      if (!editsAlone(module, recordFor(module, id).fields))
        throw new ForbiddenError(undefined, "permission_denied");
  };
  const assertRecordLevel = async (
    module: string,
    ids: readonly string[],
    operation: "read" | "edit" | "delete",
  ) => {
    const acc = await accessFor();
    if (historyDefinition(module) && operation === "read") {
      for (const id of ids) {
        const row = moduleStore(module).records.get(id);
        if (row && !historyParentVisible(module, row))
          throw new NotFoundError(errorText("recordNotFound", "Record not found."));
      }
    }
    if (!acc) return;
    // Atomic (§4.6): every selected record must pass; invisible ids count as missing.
    for (const id of ids) {
      const record = moduleStore(module).records.get(id);
      if (!record) continue;
      acc.assert(module, record.fields, operation);
      if (operation !== "read" && !takesTransition(module, id))
        assertTeamWrite(acc, module, operation, record.fields);
    }
  };
  /** Refuses another owner from somebody who may write the records only as a member of the team. */
  const assertHandOver = async (module: string, ids: readonly string[], input?: RecordInput) => {
    const acc = await accessFor();
    if (!acc || (input && !Object.hasOwn(input, "Owner"))) return;
    for (const id of ids) {
      const record = moduleStore(module).records.get(id);
      if (!record || acc.mayHandOver(module, record.fields)) continue;
      if (input && ownerIdOf(input.Owner) === ownerIdOf(record.fields.Owner)) continue;
      throw new ForbiddenError(
        errorText(
          "dealTeamHandOver",
          "As a member of the team you cannot give this deal another owner, merge it or use it in a conversion.",
        ),
        "permission_denied",
      );
    }
  };
  /**
   * Automated work decides over the rules, as in the reference: a workflow's field update, an
   * approval, a journey or a cadence stores its value even where a person would be refused.
   */
  const followsRules =
    !isCadenceActor &&
    !isJourneyActor &&
    !["automation", "recurrence", "journey", "cadence"].includes(options?.source ?? "");
  /** The fields whose values broke the rules of a refusal. It stays here and reaches no client. */
  const readByRules = new WeakMap<ValidationError, ReadonlySet<string>>();
  /** What those fields follow, as far as it cleared their values in the same write. */
  const clearedBy = new WeakMap<ValidationError, ReadonlySet<string>>();
  /**
   * Refuses a write that breaks a validation rule. Called inside the write, with the values the
   * module's own rules have computed, so a refusal takes the whole write back.
   */
  const assertRules = (
    module: string,
    after: RecordData,
    before?: RecordData,
    /** Fields whose values the write lost to the field they follow. */
    cleared: readonly string[] = [],
  ) => {
    const { fields, validationRules = [], fieldDependencies = [] } = bundleFor(module).metadata;
    if (!followsRules || !validationRules.length) return;
    const now = clock();
    const read = resolveRead(module, after, now, false);
    const runtime = { userId: ctx.userId, now, timeZone, fiscalYear };
    const known = new Map(fields.map((field) => [field.apiName, field]));
    const broken = brokenRules(
      validationRules,
      read,
      before && resolveRead(module, before, now, false),
      runtime,
      known,
    );
    if (!broken.length) return;
    const errors: Record<string, ErrorText[]> = {};
    for (const { field, message } of broken)
      errors[field] = [...(errors[field] ?? []), ruleMessage(message)];
    const error = new ValidationError(errors, ruleMessage(broken[0]?.message ?? ""), "rule");
    const reads = new Set(
      broken.flatMap(({ criteria }) => metFields(criteria, read, runtime, known)),
    );
    // Each formula comes after the ones it uses, so one pass from the end reaches all of them.
    for (const { field, formula } of [...formulasOf(fields, module)].reverse())
      if (reads.has(field.apiName)) for (const name of formula.uses) reads.add(name);
    readByRules.set(error, reads);
    const lost = new Set([...reads].filter((name) => cleared.includes(name)));
    const parents = new Set<string>();
    // A parent can have lost its own value too: the walk goes on with what it adds.
    for (const name of lost)
      for (const { parent, child } of fieldDependencies)
        if (child === name) {
          parents.add(parent);
          if (cleared.includes(parent)) lost.add(parent);
        }
    clearedBy.set(error, parents);
    throw error;
  };
  /**
   * Holds choices that follow another field to what that field allows, before the module's own
   * rules read them. Automated work and web forms never stop here: a value that does not fit is
   * left out, so that a visitor's request is not lost over it.
   */
  const settleChoices = (
    module: string,
    fields: Record<string, FieldValue>,
    before: Readonly<Record<string, FieldValue>> | undefined,
    input: RecordInput,
    /** Values in `input` that nobody chose for this record. */
    unchosen: ReadonlySet<string> = new Set(),
  ): readonly string[] => {
    const { fields: definitions, fieldDependencies } = bundleFor(module).metadata;
    if (!fieldDependencies) return [];
    const strict = followsRules && !isWebformActor && options?.source !== "webform";
    const pipelines = module === "Deals" ? pipelineDependency(fieldDependencies) : undefined;
    if (pipelines) {
      const home = definitions.find(({ apiName }) => apiName === PIPELINE_FIELD)?.defaultValue;
      const problem = settlePipeline(
        pipelines,
        typeof home === "string" ? home : undefined,
        fields,
        before,
        input,
        strict,
      );
      if (problem === "misfit")
        throw new ValidationError({
          Stage: [errorText("stageNotInPipeline", "This stage is not part of the pipeline.")],
        });
      if (problem === "stage")
        throw new ValidationError(
          { Stage: [errorText("requiredField", "This field is required.")] },
          undefined,
          "mandatory",
        );
    }
    const { misfits, cleared } = settleDependencies(
      fieldDependencies.filter((dependency) => dependency !== pipelines),
      fields,
      before,
      strict
        ? Object.fromEntries(Object.entries(input).filter(([name]) => !unchosen.has(name)))
        : {},
    );
    const field = (name: string) => definitions.find((item) => item.apiName === name);
    if (misfits.length)
      throw new ValidationError(
        Object.fromEntries(
          misfits.map(({ child }) => [
            child,
            [
              errorText(
                "dependentValue",
                "This value is not available for the value of the field it depends on.",
              ),
            ],
          ]),
        ),
      );
    const missing = cleared.filter(
      (name) => !unchosen.has(name) && field(name)?.required && isEmptyValue(fields[name]),
    );
    if (strict && missing.length)
      throw new ValidationError(
        Object.fromEntries(
          missing.map((name) => [name, [errorText("requiredField", "This field is required.")]]),
        ),
        undefined,
        "mandatory",
      );
    return cleared;
  };
  const followsLayout =
    followsRules &&
    !portalActor &&
    !isWebformActor &&
    options?.source !== "webform" &&
    options?.layoutRules !== false;
  /** Asks for the fields that the layout rules require of this record and its writer can enter. */
  const assertLayoutRules = (
    module: string,
    after: RecordData,
    before: RecordData | undefined,
    writer: Awaited<ReturnType<typeof accessFor>>,
  ) => {
    const { fields, layoutRules = [] } = bundleFor(module).metadata;
    if (!followsLayout || !layoutRules.length) return;
    const now = clock();
    const missing = missingFields(
      layoutRules,
      resolveRead(module, after, now, false),
      before && resolveRead(module, before, now, false),
      { userId: ctx.userId, now, timeZone, fiscalYear },
      new Map(fields.map((field) => [field.apiName, field])),
    ).filter(
      (name) =>
        !writer?.absentFields(module).has(name) && !writer?.readOnlyFields(module).has(name),
    );
    if (missing.length)
      throw new ValidationError(
        Object.fromEntries(
          missing.map((name) => [name, [errorText("requiredField", "This field is required.")]]),
        ),
        undefined,
        "mandatory",
      );
  };
  /** One stored record as it is meant: whatever copies, compares or changes it, no box is empty. */
  const recordFor = (module: string, id: string): RecordData => {
    const record = moduleStore(module).records.get(id);
    if (!record) throw new NotFoundError(errorText("recordNotFound", "Record not found."));
    assertNoteParentVisible(module, record.fields);
    const told = withStoredCheckboxes(module, record);
    const fields = withRowCheckboxes(told.fields, bundleFor(module).metadata.fields);
    return fields === told.fields ? told : { ...told, fields };
  };
  /**
   * The record without the server's own marks, with the sum of what the scoring rules gave it and
   * with its segment.
   * A record read before the commit ended takes its points from the stored one, unless only its
   * `own` are wanted.
   */
  const withScores = (module: string, record: RecordData, own = false): RecordData => {
    const bundle = bundleFor(module);
    const territorial = isTerritoryModule(module) && territories.settings() !== undefined;
    const ids = territorial ? territoryValue(module, record, own) : null;
    // A list looks at every record, so what is stored is copied once and not for every reader.
    const settings = module === DEAL_TEAM_MODULE ? activeTeams(state) : undefined;
    const team = settings
      ? rowsOfTeam(
          state,
          settings,
          record.fields,
          own ? undefined : state.modules.get(module)?.records.get(record.id)?.fields,
        )
      : null;
    const known = territorial || team ? readCopies.get(record) : undefined;
    if (known && known.ids === ids && known.team === team && known.bundle === bundle)
      return known.copy;
    const marked =
      Object.hasOwn(record.fields, SCORES_KEY) ||
      Object.hasOwn(record.fields, SIGNALS_KEY) ||
      Object.hasOwn(record.fields, OVERFLOW_KEY) ||
      Object.hasOwn(record.fields, SEGMENT_KEY) ||
      Object.hasOwn(record.fields, ABM_KEY) ||
      Object.hasOwn(record.fields, TERRITORY_KEY) ||
      Object.hasOwn(record.fields, DEAL_TEAM_KEY) ||
      Object.hasOwn(record.fields, LINK_CAPS_KEY);
    const scores = hasScores(bundle);
    const segment = hasSegment(bundle);
    const abm = hasAbm(bundle);
    // A field of the organization with that name is none of the server's.
    const territoryField = territorial
      ? territories.fieldOf(module)
      : bundle.own?.has(TERRITORY_FIELD)
        ? OWN_TERRITORY_FIELD
        : territoryFieldOf(record.fields);
    const placed =
      isTerritoryModule(module) &&
      Object.hasOwn(record.fields, territoryField) &&
      !bundle.own?.has(territoryField);
    const listed =
      module === DEAL_TEAM_MODULE &&
      Object.hasOwn(record.fields, DEAL_TEAM_FIELD) &&
      !bundle.own?.has(DEAL_TEAM_FIELD);
    if (!marked && !scores && !segment && !abm && !placed && !territorial && !team && !listed)
      return record;
    const points = record.fields[SCORES_KEY];
    const fields: Record<string, FieldValue> = {};
    for (const name in record.fields)
      if (!SERVER_KEYS.has(name)) fields[name] = record.fields[name] as FieldValue;
    // Without the feature the field is not there, whatever is stored.
    if (territorial) fields[territoryField] = ids?.length ? [...ids] : null;
    else if (placed) delete fields[territoryField];
    if (team) fields[DEAL_TEAM_FIELD] = team;
    else if (listed) delete fields[DEAL_TEAM_FIELD];
    if (!scores && !segment && !abm) {
      const copy = { ...record, fields };
      if (
        (territorial || team) &&
        state.modules.get(module)?.records.get(record.id) === record &&
        // A hook may still write into the record of a commit that has not ended.
        !(team && transactionOriginal)
      )
        readCopies.set(record, { ids, team, bundle, copy });
      return copy;
    }
    const source =
      points === undefined && !own ? state.modules.get(module)?.records.get(record.id) : record;
    return {
      ...record,
      fields: {
        ...fields,
        ...(scores ? projectedScores(module, source ?? record, state.scoringRules) : {}),
        ...(segment ? projectedSegment(module, record, state.segmentations) : {}),
        ...(abm ? projectedAbm(module, record, state.abm, state.abmSegments) : {}),
      },
    };
  };
  /** Settled at the end of a commit, like the points above. */
  const territoryValue = (module: string, record: RecordData, own: boolean) => {
    const settled = own ? undefined : state.modules.get(module)?.records.get(record.id);
    return territories.territoriesOf(module, (settled ?? record).fields);
  };
  /** `masked` is off only for internal hand-offs (write observers). */
  const resolveRead = (
    module: string,
    stored: RecordData,
    now = clock(),
    masked = true,
    rollups = true,
  ): RecordData => {
    const bundle = bundleFor(module);
    const legible = masked ? legibleIn(module)(stored) : stored;
    const record = withScores(
      module,
      module === "DealHistory" ? withoutDefinitions(legible) : legible,
    );
    if (module === "Attachments") attachmentUltimateParent(record.fields, hookContext);
    // Some modules have no public lock field; their fixture lock remains server-only.
    const publicRecord = isPicklistHistoryModule(module)
      ? {
          ...record,
          fields: Object.fromEntries(
            bundle.metadata.fields.map(({ apiName }) => [apiName, record.fields[apiName] ?? null]),
          ),
        }
      : Object.hasOwn(record.fields, "Locked__s") &&
          !bundle.metadata.fields.some((field) => field.apiName === "Locked__s")
        ? {
            ...record,
            fields: Object.fromEntries(
              Object.entries(record.fields).filter(([name]) => name !== "Locked__s"),
            ),
          }
        : record;
    const activeRecord =
      bundle.added.length || bundle.retired.size
        ? {
            ...publicRecord,
            fields: {
              ...Object.fromEntries(bundle.added.map((field) => [field.apiName, null])),
              ...currencyBefore(bundle),
              ...Object.fromEntries(
                Object.entries(publicRecord.fields).filter(([name]) => !bundle.retired.has(name)),
              ),
            },
          }
        : publicRecord;
    const told = withStoredCheckboxes(module, activeRecord);
    const computed = bundle.readRecord?.(told, now, readSettings()) ?? told;
    const resolved = resolveRecordReferences(
      bundle.metadata.fields.some((field) => field.apiName === "Tag")
        ? projectTags(moduleStore(module), computed)
        : computed,
      bundle.metadata.fields,
      masked ? shownModules : referenceModules,
    );
    return withCalculated(module, masked ? mask(module, resolved) : resolved, now, masked, rollups);
  };
  /**
   * Works the calculated fields out from the values of a resolved record. They are never stored,
   * so they fit after every kind of write, a restore and a changed definition. For a reader they
   * come from what the reader may see.
   */
  const withCalculated = (
    module: string,
    record: RecordData,
    now: Date,
    masked: boolean,
    rollups = true,
  ): RecordData => {
    const { fields } = bundleFor(module).metadata;
    const formulas = formulasOf(fields, module);
    const summed = rollups ? rollupsOf(fields) : [];
    const rows = calculatedRowsOf(fields);
    if (!formulas.length && !summed.length && !rows.length) return record;
    const skip = masked ? reader?.hiddenFields(module) : undefined;
    for (const field of rows) record = withRowFormulas(module, record, field, now);
    return {
      ...record,
      fields: withFormulas(
        summed.length ? withRollups(module, record, summed, now, masked, skip) : record.fields,
        formulas,
        {
          now: now.getTime(),
          timeZone: orgTimeZone,
          ...(skip ? { skip } : {}),
        },
      ),
    };
  };
  /** Records of `module` that name a record in `field`. */
  const namedIn = (module: string, field: string, parent: string, id: string) => {
    const committed = (transactionOriginal ?? state.modules).get(module)?.records;
    const current = state.modules.get(module)?.records;
    // Inside a write the rows still change, so they are looked through one by one. A write of very
    // many records takes what was stored before it; every later read is exact again.
    if (current instanceof VersionedMap)
      return [...(rowsByParent(current, field, parent).get(id) ?? [])];
    if (current && current !== committed && ++stagedScans <= MAX_STAGED_SCANS)
      return [...current.values()].filter((row) => pointsAt(row.fields[field], parent, id));
    return committed ? (rowsByParent(committed, field, parent).get(id) ?? []) : [];
  };
  /** The rows each roll-up of one record adds up, while both sides of its edit are read. */
  let sharedRows:
    | Map<string, { source: unknown; children: readonly RecordData["fields"][] }>
    | undefined;
  const withRollups = (
    module: string,
    record: RecordData,
    summed: readonly FieldDefinition[],
    now: Date,
    masked: boolean,
    skip: ReadonlySet<string> | undefined,
  ) => {
    const fields = { ...record.fields };
    const viewer = masked ? reader : undefined;
    const times = { now: now.toISOString(), today: zonedDay(now, orgTimeZone) };
    const runtime = { userId: ctx.userId, now, timeZone: orgTimeZone, fiscalYear };
    const asStored = { ...runtime, stored: true } as const;
    for (const field of summed) {
      const { rollup } = field;
      if (!rollup || skip?.has(field.apiName)) continue;
      const source = state.modules.get(rollup.module);
      const read = rollup.subform ? undefined : sharedRows?.get(field.apiName);
      if (read && read.source === source) {
        fields[field.apiName] = rollupValue(field, read.children, record.fields, times);
        continue;
      }
      const known = fieldsByName(rollupSource(rollup, bundleFor(rollup.module).metadata.fields));
      const { criteria } = rollup;
      const children: RecordData["fields"][] = [];
      if (rollup.subform) {
        for (const row of subformRows(record.fields[rollup.field]))
          if (!criteria || matches({ id: record.id, fields: row }, criteria, asStored, known))
            children.push(row);
        fields[field.apiName] = rollupValue(field, children, record.fields, times);
        continue;
      }
      for (const row of namedIn(rollup.module, rollup.field, module, record.id)) {
        if (viewer && !viewer.visible(rollup.module, row.fields)) continue;
        if (masked && options?.canReadRecord?.(rollup.module, row.id) === false) continue;
        if (rollup.function === "count" && !criteria) {
          children.push(row.fields);
          continue;
        }
        const child = resolveRead(rollup.module, row, now, masked, false);
        if (!criteria || matches(child, criteria, runtime, known)) children.push(child.fields);
      }
      sharedRows?.set(field.apiName, { source, children });
      fields[field.apiName] = rollupValue(field, children, record.fields, times);
    }
    return fields;
  };
  /** The columns of a subform that are worked out from the others, row by row. */
  const withRowFormulas = (
    module: string,
    record: RecordData,
    field: FieldDefinition,
    now: Date,
  ): RecordData => {
    const rows = subformRows(record.fields[field.apiName]);
    if (!rows.length) return record;
    const formulas = formulasOf(subformColumns(field), module);
    const options = { now: now.getTime(), timeZone: orgTimeZone };
    return {
      ...record,
      fields: {
        ...record.fields,
        [field.apiName]: rows.map((row) => withFormulas(row, formulas, options)) as FieldValue,
      },
    };
  };
  /** An unmasked record as this reader sees it. */
  const shownRecord = (module: string, record: RecordData) =>
    withCalculated(
      module,
      mask(
        module,
        withScores(
          module,
          withNames(module, record, (of, id, name) => partialName(of, id) ?? name),
        ),
      ),
      clock(),
      true,
    );
  // An empty value in a history was not recorded, or is kept from this reader.
  const storedCheckboxes = (module: string): { stored?: true } =>
    isPicklistHistoryModule(module) ? {} : { stored: true };
  /** The checkboxes of a module, which hold false where nothing is stored. */
  const checkboxesOf = (module: string): readonly string[] =>
    isPicklistHistoryModule(module) ? [] : checkboxNames(bundleFor(module).metadata.fields);
  const withStoredCheckboxes = (module: string, record: RecordData): RecordData => {
    const fields = withCheckboxes(record.fields, checkboxesOf(module));
    return fields === record.fields ? record : { ...record, fields };
  };
  /** Whoever saves a record leaves no checkbox empty in it, also one that was before. */
  const settleCheckboxes = (bundle: EffectiveBundle, fields: Record<string, FieldValue>) => {
    for (const name of checkboxNames(bundle.metadata.fields)) fields[name] ??= false;
  };
  /** Records from before the second currency are amounts in the home currency. */
  const currencyBefore = (bundle: EffectiveBundle): Record<string, FieldValue> =>
    bundle.metadata.fields.some((field) => field.apiName === CURRENCY_FIELD && !field.custom)
      ? {
          [CURRENCY_FIELD]: currenciesOf(state.currencies).home.isoCode,
          [EXCHANGE_RATE_FIELD]: 1,
        }
      : {};
  /** An amount is unreadable without its currency, so the currency travels with it. */
  const withCurrency = (bundle: EffectiveBundle, names: readonly string[]): readonly string[] =>
    currencyBefore(bundle)[CURRENCY_FIELD] &&
    bundle.metadata.fields.some(
      (field) => field.dataType === "currency" && names.includes(field.apiName),
    )
      ? [...new Set([...names, CURRENCY_FIELD, EXCHANGE_RATE_FIELD])]
      : names;
  /**
   * Gives a record its currency and the rate of this moment. The rate stays with the record until
   * its currency changes, so neither a new rate nor another edit revalues it.
   */
  const settleCurrency = (
    bundle: EffectiveBundle,
    fields: Record<string, FieldValue>,
    before: Readonly<Record<string, FieldValue>> | undefined,
  ) => {
    const initial = currencyBefore(bundle);
    const home = initial[CURRENCY_FIELD];
    if (typeof home !== "string") return;
    const code = fields[CURRENCY_FIELD] ?? home;
    fields[CURRENCY_FIELD] = code;
    if (before && (before[CURRENCY_FIELD] ?? home) === code) {
      fields[EXCHANGE_RATE_FIELD] = before[EXCHANGE_RATE_FIELD] ?? 1;
      return;
    }
    const currency = state.currencies.get(String(code));
    if (!currency?.isActive)
      throw new ValidationError({
        [CURRENCY_FIELD]: [
          errorText("currencyInactive", "This currency is not active. Choose another one."),
        ],
      });
    fields[EXCHANGE_RATE_FIELD] = currency.exchangeRate;
  };
  /** Drops the required flag from fields a module hook declares optional for this record. */
  const relaxRequired = (
    bundle: FixtureModuleBundle,
    fields: Readonly<Record<string, FieldValue>>,
    options?: RecordWriteOptions,
  ) => {
    const optional = bundle.optionalFields?.(fields);
    const allowEmptyLines = options?.allowEmptyLines === true;
    const sourceImages = options?.sourceImages;
    return optional?.length || allowEmptyLines || sourceImages?.length
      ? bundle.metadata.fields.map((f) => {
          if (
            (allowEmptyLines && f.dataType === "subform") ||
            (isImageField(f) && sourceImages?.includes(f.apiName))
          ) {
            return { ...f, required: false };
          }
          return optional?.includes(f.apiName) &&
            moduleBundle(bundle.metadata.apiName).metadata.fields.find(
              (base) => base.apiName === f.apiName,
            )?.required === f.required
            ? { ...f, required: false }
            : f;
        })
      : bundle.metadata.fields;
  };
  const validateReferences = (module: string, input: RecordInput) => {
    const bundle = bundleFor(module);
    resolveRecordReferences({ id: "", fields: input }, bundle.metadata.fields, referenceModules, {
      requireRegisteredTargets: true,
    });
  };
  /**
   * A write naming a record the caller cannot read is answered exactly like one naming a
   * missing record, so existence does not leak (audit leads 16/20/11).
   */
  const concealUnreadable = (
    module: string,
    input: RecordInput,
    /** The record that is changed or copied: a mask sent back means what this record holds. */
    source?: { fields: Readonly<Record<string, FieldValue>>; mode: "update" | "clone" },
  ): RecordInput =>
    reader
      ? concealHiddenRefs(
          withoutMasks(input, reader.shownMasks(module), source),
          referenceFieldNames(bundleFor(module).metadata.fields),
          hiddenTarget,
        )
      : input; // system actor
  const validateUsers = async (module: string, input: RecordInput) => {
    const chosen = bundleFor(module).added.filter(
      (field) => field.dataType === "ownerlookup" && input[field.apiName] != null,
    );
    const people = { [SERVICES]: "Members", [PROJECTS]: "Members", [TIME_LOGS]: "Member" }[module];
    if (people && input[people] != null)
      chosen.push(...bundleFor(module).metadata.fields.filter((f) => f.apiName === people));
    const rowsWithUsers = bundleFor(module).added.filter(
      (field) =>
        input[field.apiName] != null &&
        subformColumns(field).some(({ dataType }) => dataType === "ownerlookup"),
    );
    if (!Object.hasOwn(input, "Owner") && !chosen.length && !rowsWithUsers.length) return;
    const members = options?.listMemberIds ? await options.listMemberIds() : [...state.memberIds];
    const refuse = (name: string) =>
      new ValidationError({
        [name]: [errorText("chooseMember", "Choose a member of this organization.")],
      });
    if (
      Object.hasOwn(input, "Owner") &&
      (typeof input.Owner !== "string" || !members.includes(input.Owner))
    )
      throw refuse("Owner");
    for (const { apiName } of chosen)
      if (![input[apiName]].flat().every((id) => members.includes(String(id))))
        throw refuse(apiName);
    const errors = rowsWithUsers.map((field) =>
      checkRows(field, input[field.apiName], (cells, columns) => {
        for (const { apiName, dataType } of columns)
          if (dataType === "ownerlookup" && cells[apiName] != null)
            if (!members.includes(String(cells[apiName]))) throw refuse(apiName);
      }),
    );
    const wrong = Object.assign({}, ...errors);
    if (Object.keys(wrong).length) throw new ValidationError(wrong);
  };
  const uploads = new Map<string, RecordFile>();
  /** Reads what the caller uploaded, as a write itself runs without waiting. */
  const loadUploads = async (module: string, input: RecordInput, forImport?: boolean) => {
    const ids = filesOf(bundleFor(module).metadata.fields, input).map((file) => file.id);
    const loaded = ids.length
      ? await options?.uploadedFiles?.([...new Set(ids)], forImport)
      : undefined;
    for (const file of loaded ?? []) uploads.set(file.id, file);
    return loaded ?? [];
  };
  /** The files of a record in the fields the caller may see. */
  const shownFiles = (module: string, fields: RecordData["fields"]) => {
    const hidden = reader?.hiddenFields(module);
    return filesOf(
      bundleFor(module).metadata.fields.filter(({ apiName }) => !hidden?.has(apiName)),
      fields,
    );
  };
  /** The records that hold a file, also in the recycle bin. */
  const holdersOf = (id: string) =>
    [...state.modules].flatMap(([module, { records, deletedRecords }]) =>
      [records, deletedRecords].flatMap((rows) =>
        rows
          ? indexedRows(rows, "record-files", recordFileIds, id).map((row) => ({ module, row }))
          : [],
      ),
    );
  /**
   * Whether the caller may name a file they uploaded: no record holds it yet, or they see it in
   * one. What a hidden field took over is not theirs to show again.
   */
  const mayName = (id: string) => {
    if (!reader) return true;
    const holders = holdersOf(id);
    return (
      !holders.length ||
      holders.some(
        ({ module, row }) =>
          registered(module) &&
          !hiddenTarget(module, row.id) &&
          reader?.visible(module, row.fields) &&
          shownFiles(module, row.fields).some((file) => file.id === id),
      )
    );
  };
  /**
   * The files of the input: uploaded by the caller, or in a field of `sources` that the caller may
   * see. The values of `carried` fields were taken from the sources by the server itself.
   */
  const withFiles = (
    module: string,
    input: RecordInput,
    sources: readonly { module: string; fields: RecordData["fields"] }[] = [],
    stored?: RecordData["fields"],
    loaded?: readonly RecordFile[],
    carried?: ReadonlySet<string>,
  ): RecordInput => {
    const { fields } = bundleFor(module).metadata;
    if (!fields.some((field) => isFileField(field) || isImageField(field) || isSubform(field)))
      return input;
    const known = new Map<string, RecordFile>();
    for (const source of sources)
      for (const file of shownFiles(source.module, source.fields)) known.set(file.id, file);
    for (const file of loaded ?? uploads.values())
      if (!known.has(file.id) && mayName(file.id)) known.set(file.id, file);
    if (!carried?.size) return settledFiles(fields, input, known, stored);
    const all = new Map(
      sources.flatMap((source) =>
        filesOf(bundleFor(source.module).metadata.fields, source.fields).map(
          (file) => [file.id, file] as const,
        ),
      ),
    );
    const part = (own: boolean) => fields.filter(({ apiName }) => carried.has(apiName) !== own);
    return settledFiles(part(false), settledFiles(part(true), input, known, stored), all, stored);
  };
  /** Check the unit's current rows, including earlier rows of the same import and the recycle bin. */
  const assertUnusedImages = (names: readonly string[], input: RecordInput) => {
    const errors: Record<string, ReturnType<typeof errorText>[]> = Object.create(null);
    const seen = new Set<string>();
    for (const name of names) {
      for (const { id } of recordFiles(input[name])) {
        if (seen.has(id) || holdersOf(id).length)
          errors[name] = [errorText("imageInUse", "This image is already in use.")];
        else seen.add(id);
      }
    }
    if (Object.keys(errors).length) throw new ValidationError(errors);
  };
  const assertModuleWritable = (module: string) => {
    if (bundleFor(module).readOnly) throw new ForbiddenError("This module is read-only.");
  };
  let bookingCalendar = DEFAULT_BOOKING_CALENDAR;
  let bookingMembers: ReadonlySet<string> | undefined;
  const readBookingCalendar = async (from: Date) =>
    (await (options?.bookingCalendar?.(from) ?? storedBookingCalendar(ctx, from))) ??
    DEFAULT_BOOKING_CALENDAR;
  /** Reads the calendar that the synchronous rules of these modules check a write against. */
  const loadBooking = async (
    module: string,
    input: RecordInput = {},
    ids: readonly string[] = [],
  ) => {
    if (module !== SERVICES && module !== APPOINTMENTS) return;
    const starts = [
      input.Appointment_Start_Time,
      ...ids.map((id) => moduleStore(module).records.get(id)?.fields.Appointment_Start_Time),
    ].flatMap((value) => {
      const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
      return Number.isFinite(at) ? [at] : [];
    });
    bookingCalendar = await readBookingCalendar(new Date(Math.min(clock().getTime(), ...starts)));
    if (options?.listMemberIds) bookingMembers = new Set(await options.listMemberIds());
  };
  /** Completing, moving and cancelling an appointment are permissions of their own. */
  const assertAppointmentAction = (
    module: string,
    input: RecordInput,
    stored: Readonly<Record<string, FieldValue>>,
    acc: RecordAccessChecker | undefined,
  ) => {
    if (module !== APPOINTMENTS || !acc) return;
    const { Appointment_Start_Time: start, Status: status } = input;
    const shown = appointmentStatus(stored, clock(), bookingPreferences());
    const refused =
      (start !== undefined &&
        !sameValue(start, stored.Appointment_Start_Time) &&
        !acc.appointment("reschedule")) ||
      (status === "Cancelled" && shown !== status && !acc.appointment("cancel")) ||
      (status === "Completed" && shown !== status && !acc.appointment("complete"));
    if (refused) throw new ForbiddenError(undefined, "permission_denied");
  };
  const hookContext: FixtureHookContext = {
    moduleStore: hookModuleStore,
    replacingStore: moduleStore,
    rows: liveRows,
    get registeredModules() {
      return moduleNamesOf(state.made);
    },
    timeZone,
    orgTimeZone,
    now: clock,
    taxes: taxList,
    cpq: () => ({
      rules: state.cpqRules,
      runtime: { userId: ctx.userId, now: clock(), timeZone: orgTimeZone, fiscalYear },
      fields: (module) => bundleFor(module).metadata.fields,
    }),
    amountDecimals: () => currenciesOf(state.currencies).home.decimalPlaces,
    unitPriceHidden: () => reader?.hiddenFields("Products").has("Unit_Price") === true,
    booking: () => ({
      records: (module) => moduleStore(module).records,
      now: clock(),
      imported: options?.layoutRules === false,
      preferences: bookingPreferences(),
      calendar: bookingCalendar,
      isMember: (userId) => !bookingMembers || bookingMembers.has(userId),
    }),
    priceBookProducts: (bookId) => linkedIds(state.links, "Price_Books", bookId, "Products"),
    fieldOptions: (module, apiName) =>
      bundleFor(module).metadata.fields.find((field) => field.apiName === apiName)?.picklist,
  };
  const observer = options?.writeObserver;
  const assertUnlocked = async (
    module: string,
    ids: readonly string[],
    operation: "update" | "delete",
    fields?: readonly string[],
  ) => {
    await recordRestrictions()?.assertEditable(ctx, { module, ids });
    if (observer)
      await observer.assertEditable({ module, ids, operation, ...(fields ? { fields } : {}) });
  };
  /** Stops the trial of a write that reaches further than its records; nothing of it stays. */
  class ReachingWrite extends Error {
    constructor(readonly writes: readonly ObservedWrite[]) {
      super("The write reaches further than its records.");
    }
  }
  type ObservedWrite = {
    module: string;
    kind: "create" | "edit";
    record: RecordData;
    previous: RecordData | undefined;
    merged?: readonly string[];
    conversion?: RecordWriteEvent["conversion"];
  };
  /** The state before an observed commit and the module map that commit produced. */
  type ObservedCommit = {
    before: RecordState;
    after: RecordState;
  };
  const snapshot = (): RecordState => ({
    modules: state.modules,
    history: state.history,
    sequence: state.sequence,
    deletions: state.deletions,
    kanban: state.kanban,
    customization: state.customization,
    globalSets: state.globalSets,
    made: state.made,
    views: state.views,
    currencies: state.currencies,
    links: state.links,
    taxes: state.taxes,
    locking: state.locking,
    locks: state.locks,
    recordShares: state.recordShares,
    booking: state.booking,
    scoringRules: state.scoringRules,
    segmentations: state.segmentations,
    abm: state.abm,
    abmSegments: state.abmSegments,
    territories: state.territories,
    territorySettings: state.territorySettings,
    territoryRun: state.territoryRun,
    dealTeamSettings: state.dealTeamSettings,
    preferredTeams: state.preferredTeams,
    dealTeamsLeft: state.dealTeamsLeft,
    thresholds: state.thresholds,
    cpqRules: state.cpqRules,
    tallies: state.tallies,
    blueprints: state.blueprints,
    blueprintRecords: state.blueprintRecords,
    unitMarks: state.unitMarks,
    events: state.events,
  });
  /** Imports carry source times and never submit approvals; only `complete` observers hear them. */
  const isQuiet = (writeOptions?: RecordWriteOptions) =>
    Boolean(writeOptions?.sourceTimes || writeOptions?.allowEmptyLines);
  const observes = (writeOptions?: RecordWriteOptions) =>
    observer && (observer.complete || !isQuiet(writeOptions)) ? observer : undefined;
  /** The deleted records themselves, read before they go, when an observer needs them. */
  const deletedSet = (module: string, records: readonly RecordData[]): RecordSet => ({
    module,
    ids: records.map((record) => record.id),
    ...(observer?.complete
      ? {
          eventId: randomUUID(),
          // Rules run as the system: they get the stored links, not the writer's view of them.
          records: records.map((record) => copy(resolveRead(module, record, clock(), false))),
        }
      : {}),
  });
  /**
   * Runs one atomic write and tells the observer about it and about the records it `moved`. A
   * stored write keeps the events in its commit (store.ts); in plain memory the observer hears
   * of them here, after the write.
   */
  const observedAtomic = async <T>(
    operation: FixtureHistoryOperation,
    write: () => T,
    writesOf: (result: T) => readonly ObservedWrite[],
    writeOptions?: RecordWriteOptions,
    moved: () => RecordMoves = () => ({ deleted: [], restored: [] }),
  ): Promise<T> => {
    // Whoever hears of a write gets the record as it is read; nothing stored is no change to false.
    const observed = (result: T): readonly ObservedWrite[] =>
      writesOf(result).map((one) => ({
        ...one,
        record: withStoredCheckboxes(one.module, one.record),
        previous: one.previous && withStoredCheckboxes(one.module, one.previous),
      }));
    const once = (companion?: CompanionStore<T>) =>
      observedWrite(operation, write, observed, writeOptions, moved, companion);
    try {
      return await once();
    } catch (error) {
      if (!(error instanceof ReachingWrite)) throw error;
    }
    // Once more as one unit with what goes along: every way of writing a record ends up here, so
    // none of them gets past the writer's rights to the other records.
    return atomically(async () => {
      const forget = state.trial();
      try {
        // The records may have changed until this unit began.
        return await once();
      } catch (error) {
        if (!(error instanceof ReachingWrite) || !observer?.companion) throw error;
        forget();
        const { remove, store } = await observer.companion(error.writes, writerRights);
        let stored: StoredCompanion | undefined;
        try {
          const result = await once(async (written) => {
            const found = store?.(observed(written));
            if (found && state.persistence) state.alsoInCommit(found.alongside, found.undo);
            else await found?.alone();
            stored = found;
          });
          for (const { module, ids } of remove)
            for (const id of ids)
              if (moduleStore(module).records.has(id)) await service.delete(module, [id]);
          return result;
        } catch (error) {
          if (!state.persistence) await stored?.alone(true);
          throw error;
        }
      }
    });
  };
  const observedWrite = async <T>(
    operation: FixtureHistoryOperation,
    write: () => T,
    observed: (result: T) => readonly ObservedWrite[],
    writeOptions: RecordWriteOptions | undefined,
    moved: () => RecordMoves,
    companion: CompanionStore<T> | undefined,
  ): Promise<T> => {
    const listener = observes(writeOptions);
    const checkCall =
      operation.module === "Calls" ? await recordRestrictions()?.callGuard(ctx) : undefined;
    const activity = RELATED_ACTIVITIES.has(operation.module) || operation.module === "Notes";
    const checked = () => {
      const result = write();
      for (const written of checkCall ? observed(result) : [])
        if (written.module === "Calls") checkCall?.(written);
      // Asked for the writes of an import too, which are told to nobody afterwards.
      if (!companion && observer?.reaches) {
        const reaching = observed(result).filter((written) => observer.reaches?.(written));
        if (reaching.length) throw new ReachingWrite(reaching);
      }
      return result;
    };
    let finishBookkeeping: (() => void) | undefined;
    const { result, events, moves, commit } = await state.transact(() => {
      const before = snapshot();
      const result = atomicNow(
        {
          ...operation,
          afterSettling(result) {
            const mapped = writeOptions?.sourceTimes?.lastActivityTime;
            const writes = activity || mapped ? observed(result) : [];
            const touches = activity ? parentTouches(writes, writeOptions?.sourceTimes) : [];
            if (movedTasks.length)
              append(touches, parentTouches(withMovedTasks(writes).slice(writes.length)));
            if (!mapped && !touches.length) return;
            const apply = () => {
              if (mapped)
                for (const { module, record } of writes)
                  state.preferSourceActivity({ module, id: record.id });
              state.touchActivityParents(touches);
            };
            // In memory the observer may reject one row of a unit that goes on with the others.
            if (!state.persistence && state.inLongUnit && listener?.submit)
              finishBookkeeping = apply;
            else apply();
          },
        },
        checked,
      );
      const events = listener
        ? withWorkedOut(before.modules, withMovedTasks(observed(result))).map((write) => ({
            ...writeEvent(write),
            ...(isQuiet(writeOptions) ? { quiet: true as const } : {}),
          }))
        : [];
      const moves = moved();
      const news = events.length + moves.deleted.length + moves.restored.length > 0;
      const told = !listener || !news || state.announce(listener, ctx, events, moves);
      return {
        result,
        events,
        moves: told ? undefined : moves,
        commit: { before, after: snapshot() },
      };
    });
    // Stored before anybody hears of the write.
    await companion?.(result);
    if (!listener || !moves) return result;
    try {
      await listener.submit?.(events, moves);
      finishBookkeeping?.();
    } catch (error) {
      rollback(commit);
      throw error;
    }
    const attempt = async (work: () => Promise<void> | undefined) => {
      try {
        await work();
      } catch (error) {
        console.error("Record write observer failed", error);
      }
    };
    for (const event of events) await attempt(() => listener.afterWrite(event));
    for (const deletion of moves.deleted) await attempt(() => listener.afterDelete?.(deletion));
    return result;
  };
  const parentTouches = (
    writes: readonly ObservedWrite[],
    source?: RecordWriteOptions["sourceTimes"],
  ) => {
    const touches: ActivityTouch[] = [];
    const supported = new Map<string, boolean>();
    for (const { module, record } of writes) {
      const parents =
        module === "Notes"
          ? ["Parent_Id"]
          : RELATED_ACTIVITIES.has(module)
            ? ["What_Id", "Who_Id"]
            : [];
      if (!parents.length) continue;
      const stored = state.modules.get(module)?.records.get(record.id);
      if (!stored) continue;
      const time = source?.modifiedTime ?? source?.createdTime ?? stored.fields.Modified_Time;
      if (typeof time !== "string") continue;
      for (const field of parents) {
        const parent = attachmentParent(stored.fields[field]);
        if (!parent || !state.modules.get(parent.module)?.records.has(parent.id)) continue;
        let hasTime = supported.get(parent.module);
        if (hasTime === undefined) {
          hasTime = registered(parent.module) && hasActivityTime(bundleFor(parent.module));
          supported.set(parent.module, hasTime);
        }
        if (hasTime) touches.push({ ...parent, time });
      }
    }
    return touches;
  };
  const withMovedTasks = (writes: readonly ObservedWrite[]): readonly ObservedWrite[] => {
    const known = new Set(
      writes.flatMap(({ module, record }) => (module === "Tasks" ? [record.id] : [])),
    );
    return [
      ...writes,
      ...movedTasks
        .filter(({ record }) => !known.has(record.id))
        .map((moved) => ({ module: "Tasks", kind: "edit" as const, ...moved })),
    ];
  };
  /** Whether reading a record of the module works values out that are not stored. */
  const worksOut = (module: string, { metadata: { fields }, readRecord }: EffectiveBundle) =>
    readRecord !== undefined ||
    formulasOf(fields, module).length > 0 ||
    rollupsOf(fields).length > 0 ||
    calculatedRowsOf(fields).length > 0;
  /**
   * Both sides of every edit with the values that are worked out while reading: by the same
   * definitions and at the same moment, so that only what the write changed differs. The record
   * from `before` the write is read among the records of that time, but with the moment of this
   * write: a formula counts from the last save, and time that passed is no change. Modules that
   * work nothing out cost nothing.
   */
  const withWorkedOut = (
    before: RecordState["modules"],
    writes: readonly ObservedWrite[],
  ): readonly ObservedWrite[] => {
    const now = clock();
    const bundles = new Map<string, EffectiveBundle>();
    const after = state.modules;
    const among = <T>(modules: RecordState["modules"], read: () => T): T => {
      state.modules = modules;
      try {
        return read();
      } finally {
        state.modules = after;
      }
    };
    const readAmong = (modules: RecordState["modules"], module: string, record: RecordData) =>
      among(modules, () => resolveRead(module, record, now, false).fields);
    return writes.map((write) => {
      const { module, kind, record, previous } = write;
      if (kind !== "edit" || !previous) return write;
      const bundle = bundles.get(module) ?? bundleFor(module);
      bundles.set(module, bundle);
      const old = { ...currencyBefore(bundle), ...previous.fields };
      // A link to a deleted record is read as none, on both sides; each among its own records.
      const linked = (modules: RecordState["modules"], fields: RecordData["fields"]) =>
        among(
          modules,
          () =>
            resolveRecordReferences(
              { id: record.id, fields },
              bundle.metadata.fields,
              referenceModules,
            ).fields,
        );
      if (!worksOut(module, bundle))
        return {
          ...write,
          record: { ...record, fields: linked(after, record.fields) },
          previous: { ...previous, fields: linked(before, old) },
        };
      sharedRows = new Map();
      try {
        const stored = after.get(module)?.records.get(record.id) ?? record;
        const moments = (fields: RecordData["fields"]) =>
          Object.fromEntries(
            ["Modified_Time", LAST_ACTIVITY_TIME].flatMap((name) =>
              Object.hasOwn(previous.fields, name) ? [[name, fields[name] ?? null]] : [],
            ),
          );
        const then = { ...previous, fields: { ...previous.fields, ...moments(stored.fields) } };
        // The server's own marks stay for `writeEvent`, which reads them.
        const was = {
          ...old,
          ...readAmong(before, module, then),
          ...moments(previous.fields),
        };
        const is = { ...record.fields, ...readAmong(after, module, stored) };
        return {
          ...write,
          record: { ...record, fields: is },
          previous: { ...previous, fields: was },
        };
      } finally {
        sharedRows = undefined;
      }
    });
  };
  const writeEvent = ({
    module,
    kind,
    record,
    previous,
    merged,
    conversion,
  }: ObservedWrite): RecordWriteEvent => ({
    eventId: randomUUID(),
    occurredAt: clock().toISOString(),
    ...(conversion ? { conversion } : {}),
    module,
    kind,
    record: copy(withScores(module, withStoredCheckboxes(module, record))),
    previous: previous && withScores(module, withStoredCheckboxes(module, previous), true),
    ...(merged ? { merged } : {}),
    ...(options?.transition && takesTransition(module, record.id)
      ? { transition: options.transition.event }
      : {}),
    label: String(record.fields[bundleFor(module).displayNameField] ?? ""),
  });
  /**
   * Undoes an observed commit in plain memory. Without a later commit the whole state goes back,
   * history included. Otherwise only the rows this commit changed and nobody changed since revert,
   * as a recorded rollback, and only its own recycle-bin entries disappear. Ids stay used.
   */
  const rollback = ({ before, after: committed }: ObservedCommit) => {
    if (state.modules === committed.modules) {
      const { modules, deletions, links, locks, history, sequence, tallies } = undone(
        before,
        committed,
      );
      state.locks = locks;
      state.recordShares = before.recordShares;
      state.tallies = tallies;
      state.links = links;
      state.modules = modules;
      state.deletions = deletions;
      state.history = history;
      state.sequence = sequence;
      state.blueprintRecords = before.blueprintRecords;
      return;
    }
    const [firstModule] = committed.modules.keys();
    atomicNow({ module: firstModule ?? "Leads", mechanism: "rollback" }, () => {
      for (const [name, after] of committed.modules) {
        const prior = before.modules.get(name);
        if (prior === after) continue;
        const ids = new Set([...after.records.keys(), ...(prior?.records.keys() ?? [])]);
        for (const id of ids) {
          const was = prior?.records.get(id);
          const now = after.records.get(id);
          if (was === now || state.modules.get(name)?.records.get(id) !== now) continue;
          const store = moduleStore(name);
          if (!was) store.records.delete(id);
          else {
            store.records.set(id, was);
            if (store.deletedRecords?.has(id)) {
              store.deletedRecords = new Map(store.deletedRecords);
              store.deletedRecords.delete(id);
            }
          }
        }
      }
      state.links = revertLinks(state.links, before.links, committed.links);
      // Only this commit's manifests: a delete that committed meanwhile keeps its bin entry.
      for (const id of committed.deletions.keys())
        if (!before.deletions.has(id)) state.deletions.delete(id);
    });
  };
  const atomically = <T>(work: () => Promise<T>): Promise<T> =>
    state.startUnit(work) ?? state.startMemoryUnit(work) ?? work();
  const markUnit = async (key: string, days: number): Promise<void> => {
    const at = clock().toISOString();
    const oldest = new Date(Date.parse(at) - days * 86_400_000).toISOString();
    await state.transact(() => {
      state.unitMarks = new Map([...state.unitMarks].filter(([, time]) => time > oldest)).set(
        key,
        at,
      );
    });
  };
  /**
   * The cascade deletes related records, so it needs what deleting them directly needs: no write
   * lock, no open approval and the deleter's delete right on each one. Any refusal stops the
   * whole delete before anything changes (MEP-1518). Notes, files and other rows of a record
   * follow the record itself.
   */
  const assertCascadeDeletable = async (
    trees: readonly (readonly CascadeRow[])[],
    oneByOne = false,
  ) => {
    const related = rowsByModule(trees.map((tree) => tree.slice(1)));
    const sizes = trees.map((tree) => tree.length - 1);
    const total = sizes.reduce((sum, size) => (oneByOne ? Math.max(sum, size) : sum + size), 0);
    if (total > CASCADE_LIMIT)
      throw new ValidationError(
        {
          ids: [
            errorText(
              "cascadeLimit",
              `${total} related records would be deleted too. One delete can take ${CASCADE_LIMIT} along; delete some of them first.`,
              { count: String(total), limit: String(CASCADE_LIMIT) },
            ),
          ],
        },
        undefined,
        "limit",
      );
    const own = [...related].filter(([name]) => !dependentModule(name));
    const acc = await accessFor();
    // Rights first: the refusals below may name a record, which only a reader of it may learn.
    if (acc)
      for (const [name, rows] of own)
        if (
          !acc.can(name, "delete") ||
          rows.some(({ fields }) => acc.level(name, fields) !== "read_write_delete")
        )
          throw new ForbiddenError(
            errorText(
              "relatedNotDeletable",
              "This record has related records that you are not allowed to delete.",
            ),
            "permission_denied",
          );
    try {
      for (const [name, rows] of own) {
        for (const row of rows) assertRelatedWritable(name, row);
        await assertUnlocked(
          name,
          rows.map((row) => row.id),
          "delete",
        );
      }
    } catch (error) {
      if (!(error instanceof RecordLockedForApprovalError)) throw error;
      throw new RecordLockedForApprovalError(
        errorText(
          "relatedAwaitsApproval",
          "A related record that would be deleted too is waiting for approval.",
        ),
      );
    }
  };
  /** Everything that can refuse a delete once the member may delete the chosen records. */
  const assertDeletable = async (
    module: string,
    ids: readonly string[],
    trees: readonly (readonly CascadeRow[])[],
    importJobId?: string,
    /** Each record is deleted on its own, so the limit holds for each. */
    oneByOne = false,
  ) => {
    for (const id of ids)
      assertWritable(module, recordFor(module, id), "delete", undefined, importJobId);
    await assertUnlocked(module, ids, "delete");
    await assertCascadeDeletable(trees, oneByOne);
  };
  /** Why a delete would be refused, in the words of the refusal. */
  const refusalOf = async (check: () => Promise<void>): Promise<ErrorText | undefined> => {
    try {
      await check();
      return undefined;
    } catch (error) {
      if (!isAppError(error)) throw error;
      const [reason] = error instanceof ValidationError ? (error.fieldErrorTexts?.ids ?? []) : [];
      return (
        reason ??
        errorText(error.messageKey ?? "forbidden", error.message, { ...error.messageValues })
      );
    }
  };
  /** The profile's own gate, which a route asks for the action it was called for. */
  const assertCan = async (module: string, action: "create" | "delete") => {
    const acc = await accessFor();
    if (acc && !acc.can(module, action)) throw new ForbiddenError(undefined, "permission_denied");
  };
  const writerRights: WriterRights = {
    async assertDeletable(module, ids) {
      if (ids.length) await assertCan(module, "delete");
      await assertRecordLevel(module, ids, "delete");
      const trees = ids.map((id) =>
        cascadeTrees(state.modules, module, [recordFor(module, id)], picklistRelations),
      );
      for (const [at, id] of ids.entries()) await assertDeletable(module, [id], trees[at] ?? []);
    },
    assertCreatable: (module) => assertCan(module, "create"),
  };
  const assertRelatedWritable = (module: string, record: RecordData) => {
    try {
      assertWritable(module, record, "delete");
    } catch (error) {
      if (!(error instanceof RecordLockedError)) throw error;
      const name = String(record.fields[bundleFor(module).displayNameField] ?? "");
      throw new RecordLockedError(
        errorText(
          "relatedLocked",
          `The related record "${name}" is locked and would be deleted too.`,
          { name },
        ),
      );
    }
  };
  /** `input` tells which fields an update writes; a lock can leave some of them open. */
  const assertWritable = (
    module: string,
    record: RecordData,
    operation: LockedWrite = "update",
    input?: RecordInput,
    importJobId?: string,
  ) => {
    if (state.awaitsApproval(record.id)) throw new RecordLockedForApprovalError();
    if (
      record.fields[LOCK_FIELD] === true &&
      !(importJobId && recordLocking.ownsImportLock(module, record.id, importJobId))
    )
      recordLocking.assertWrite(module, record, operation, input);
    if (operation !== "delete" && record.fields.Converted__s === true)
      throw new ConflictError(
        errorText("leadConverted", "This lead is converted and can no longer be changed."),
      );
  };
  /** New work belongs to the contact, account or deal, never to the closed lead. */
  /**
   * Product Name is unique in the reference metadata (A7-6): a new or renamed product may not take
   * another product's name, and services are chosen by name too. Names already shared before this
   * rule stay editable.
   */
  const assertUniqueName = (
    module: string,
    id: string | undefined,
    input: RecordInput,
    /** A restored record competes for the name it already has. */
    restored = false,
  ) => {
    const unique = UNIQUE_NAMES[module];
    const wanted = unique && input[unique.field];
    if (!unique || typeof wanted !== "string") return;
    const key = foldCase(wanted.trim());
    const records = moduleStore(module).records;
    const current = id === undefined ? undefined : records.get(id)?.fields[unique.field];
    if (!restored && typeof current === "string" && foldCase(current.trim()) === key) return;
    const rows = indexedRows(
      records,
      `name ${unique.field}`,
      ({ fields }) => {
        const name = fields[unique.field];
        return typeof name === "string" ? [foldCase(name.trim())] : [];
      },
      key,
    );
    for (const record of rows) {
      const name = record.fields[unique.field];
      if (record.id !== id && typeof name === "string" && foldCase(name.trim()) === key)
        throw new ValidationError(
          { [unique.field]: [unique.message] },
          undefined,
          "invalid",
          unique.field,
        );
    }
  };
  /** An account may not be its own parent, directly or through its own child accounts. */
  const assertNoParentLoop = (module: string, id: string, input: RecordInput) => {
    if (module !== "Accounts" || !Object.hasOwn(input, "Parent_Account")) return;
    const records = moduleStore("Accounts").records;
    const seen = new Set<string>();
    let current = attachmentParent(input.Parent_Account)?.id;
    while (current !== undefined && !seen.has(current)) {
      if (current === id)
        throw new ValidationError({
          Parent_Account: [
            errorText(
              "parentAccountLoop",
              "An account cannot be its own parent or the parent of its parent accounts.",
            ),
          ],
        });
      seen.add(current);
      current = attachmentParent(records.get(current)?.fields.Parent_Account)?.id;
    }
  };
  const assertNoConvertedLead = (
    module: string,
    input: RecordInput,
    stored?: RecordData["fields"],
  ) => {
    for (const field of bundleFor(module).metadata.fields) {
      if (field.lookup?.module !== "Leads" && field.dataType !== "lookup") continue;
      const value = input[field.apiName];
      const known = new Set(linkedRefs(stored?.[field.apiName]).map((ref) => ref.id));
      const refs = isMultiLookup(field)
        ? linkedRefs(value).filter((ref) => !known.has(ref.id))
        : field.dataType === "lookup"
          ? [attachmentParent(value)]
          : [];
      if (
        refs.some(
          (ref) =>
            ref?.module === "Leads" &&
            moduleStore("Leads").records.get(ref.id)?.fields.Converted__s === true,
        )
      )
        throw new ValidationError(
          {
            [field.apiName]: [
              errorText(
                "chooseConvertedContact",
                "This lead is converted. Choose its contact instead.",
              ),
            ],
          },
          errorText(
            "chooseConvertedContact",
            "This lead is converted. Choose its contact instead.",
          ),
        );
    }
  };
  /** The multi-select lookups of an edit as the record keeps them; refuses links it cannot have. */
  const settleLinks = (
    module: string,
    id: string,
    input: RecordInput,
    stored: RecordData["fields"],
    sent?: RecordInput,
  ): RecordInput => {
    const { fields } = bundleFor(module).metadata;
    const settled = settledLinks(
      fields,
      withHiddenLinks(
        fields,
        input,
        stored,
        (target, targetId) => !isLive(target, targetId) && isRecoverable(target, targetId),
        (field, row) =>
          subformRows(sent?.[field]).some(({ id, _delete }) => id === row && _delete === null),
      ),
      stored,
      isLive,
      isRecoverable,
    );
    for (const field of fields.filter(isMultiLookup)) {
      const before = new Set(linkedRefs(stored[field.apiName]).map((ref) => ref.id));
      const added = linkedRefs(settled[field.apiName]).flatMap((ref) =>
        before.has(ref.id) ? [] : [ref.id],
      );
      assertOneDirection(field, module, id, added, (other) =>
        state.modules.get(module)?.records.get(other),
      );
    }
    return settled;
  };
  /** Open and closed activities of every record of a module, as far as the reader may see them. */
  const linkedActivities = (
    module: string,
    now: Date,
    reader: Awaited<ReturnType<typeof accessFor>>,
  ) => {
    const result = new Map<string, LinkedActivity[]>();
    if (!isActivityParent(module)) return result;
    for (const [activityModule, rule] of Object.entries(activityRules)) {
      if (!registered(activityModule)) continue;
      const { readRecord } = bundleFor(activityModule);
      for (const record of moduleStore(activityModule).records.values()) {
        const ids = activityParentIds(module, record);
        if (!ids.length || reader?.visible(activityModule, record.fields) === false) continue;
        const computed = readRecord?.(record, now, readSettings()) ?? record;
        for (const id of ids) {
          const items = result.get(id) ?? [];
          items.push({
            kind: rule.kind,
            activityId: record.id,
            date: activityDate(activityModule, record),
            state: activityState(activityModule, computed, now, timeZone),
          });
          result.set(id, items);
        }
      }
    }
    return result;
  };
  /**
   * What `options.outside` answered. A list that is read page by page asks once, and the number
   * of the answer stands in the key of a scan, which no commit of this store would renew.
   */
  const answers = new Map<string, { at: number; id: number; ids: Promise<ReadonlySet<string>> }>();
  let answered = 0;
  const outsideAnswer = (
    question: readonly unknown[],
    ask: (source: OutsideRecordFilters) => Promise<ReadonlySet<string>>,
  ) => {
    const source = options?.outside;
    if (!source)
      throw new ValidationError({
        filters: [
          errorText(
            "unusableEmailCadenceFilters",
            "E-mail and cadence filters cannot be used here.",
          ),
        ],
      });
    const key = JSON.stringify(question);
    const at = clock().getTime();
    const known = answers.get(key);
    if (known && at >= known.at && at - known.at < SCAN_AGE_MS) return known;
    const answer = { at, id: ++answered, ids: ask(source) };
    answers.delete(key);
    answers.set(key, answer);
    for (const oldest of answers.keys()) {
      if (answers.size <= SCANS_KEPT) break;
      answers.delete(oldest);
    }
    // A failure is not an answer: the next reader asks again.
    answer.ids.catch(() => answers.delete(key));
    return answer;
  };
  const outsideSet = (...input: Parameters<typeof outsideAnswer>) => outsideAnswer(...input).ids;
  /** Which records the last conditions on related records found, kept like `scans`. */
  const relatedSets = new Map<
    string,
    { basis: readonly unknown[]; at: number; parents: ReadonlySet<string> }
  >();
  /**
   * Builds a per-parent predicate for `relatedModules` conditions (EXISTS / NOT EXISTS). Only
   * children the viewer can read count, on fields the viewer can see: a hidden record must look
   * the same as no record.
   */
  const relatedModuleMatcher = async (
    module: string,
    rows: readonly RelatedModuleFilter[],
    /** A saved view goes on filtering by what its viewer may not read, as `viewCriteria` does. */
    ofView = false,
  ) => {
    validateRelatedModules(rows);
    const offered = new Set(
      relatedFilterRowsOf(module).flatMap(({ relation }) => (relation ? [relation] : [])),
    );
    const acc = await accessFor();
    const now = clock();
    const runtimeCtx = { userId: ctx.userId, now, timeZone, fiscalYear };
    const readable = (childModule: string, record: RecordData | undefined) =>
      record !== undefined &&
      options?.canReadRecord?.(childModule, record.id) !== false &&
      (!acc || acc.visible(childModule, record.fields));
    const parentsOf = async (row: RelatedModuleFilter): Promise<ReadonlySet<string>> => {
      const relation = relatedFilterRelations[row.module];
      if (!offered.has(row.module) || !(relation.outside || registered(relation.module)))
        throw new ValidationError({
          relatedModules: [errorText("validRelatedModule", "Choose a valid related module.")],
        });
      if (relation.outside) {
        for (const criterion of row.criteria) validateCriteria(criterion, EMAIL_FIELDS);
        return outsideSet(["emails", module, row.criteria], async (source) => {
          if (!row.criteria.length) return source.emailed(module);
          const asked = [...new Set(row.criteria.map((criterion) => criterion.field))];
          const found = new Set<string>();
          for (const { recordId, fields } of await source.sentEmails(module, asked)) {
            const email = { id: recordId, fields } as RecordData;
            if (
              !found.has(recordId) &&
              row.criteria.every((c) => matches(email, c, runtimeCtx, EMAIL_FIELDS))
            )
              found.add(recordId);
          }
          return found;
        });
      }
      const childFields = new Map(
        bundleFor(relation.module).metadata.fields.map((field) => [field.apiName, field]),
      );
      for (const criterion of row.criteria) {
        validateCriteria(criterion, childFields);
        if (!ofView) acc?.assertCriteria(relation.module, criterion);
      }
      const hidden = acc?.hiddenFields(relation.module);
      const links = relation.links.filter((field) => !hidden?.has(field));
      // A list and its count ask the same. `canReadRecord` may answer differently next time.
      const key = options?.canReadRecord
        ? undefined
        : JSON.stringify([module, row.module, row.criteria]);
      const basis = scanBasis(relation.module);
      const before = key === undefined ? undefined : relatedSets.get(key);
      const age = before ? now.getTime() - before.at : 0;
      if (
        before &&
        age >= 0 &&
        age < SCAN_AGE_MS &&
        before.basis.every((part, i) => part === basis[i])
      )
        return before.parents;
      // Reading a record as a whole costs far more than comparing what is stored as it is shown.
      const plain = plainFields(relation.module);
      const asStored = row.criteria.every(({ field }) => plain.has(field));
      const runtime = asStored
        ? { ...runtimeCtx, ...storedCheckboxes(relation.module) }
        : runtimeCtx;
      const parents = new Set<string>();
      for (const child of moduleStore(relation.module).records.values()) {
        const parentIds = links.flatMap((field) => relatedParentIds(module, child.fields[field]));
        if (!parentIds.length || !readable(relation.module, child)) continue;
        if (relation.module === "Notes" && !noteParentVisible(child.fields)) continue;
        if (
          relation.joins &&
          !relation.links.every((field) => {
            const ref = attachmentParent(child.fields[field]);
            return ref && readable(ref.module, moduleStore(ref.module).records.get(ref.id));
          })
        )
          continue;
        if (row.criteria.length) {
          if (parentIds.every((id) => parents.has(id))) continue;
          const resolved = asStored ? child : resolveRead(relation.module, child, now);
          if (!row.criteria.every((c) => matches(resolved, c, runtime, childFields))) continue;
        }
        for (const id of parentIds) parents.add(id);
      }
      if (key !== undefined) {
        relatedSets.delete(key);
        relatedSets.set(key, { basis, at: now.getTime(), parents });
        for (const oldest of relatedSets.keys()) {
          if (relatedSets.size <= SCANS_KEPT) break;
          relatedSets.delete(oldest);
        }
      }
      return parents;
    };
    const linked: { presence: "with" | "without"; parents: ReadonlySet<string> }[] = [];
    for (const row of rows) linked.push({ presence: row.presence, parents: await parentsOf(row) });
    return (id: string) =>
      linked.every(({ presence, parents }) => (presence === "with") === parents.has(id));
  };
  const scans = new RecentScans();
  /** Every commit replaces these collections, so what was found on the same ones is still right. */
  const scanBasis = (module: string): readonly unknown[] => [
    state.modules,
    state.recordShares,
    state.history,
    state.currencies,
    state.booking,
    state.scoringRules,
    state.segmentations,
    state.abm,
    state.abmSegments,
    // Changed rules can end an assignment before the run over the stored records has reached it.
    state.territories,
    state.territorySettings,
    state.territoryRun,
    state.dealTeamSettings,
    bundleFor(module).metadata,
    ...rollupsOf(bundleFor(module).metadata.fields).flatMap(({ rollup }) =>
      rollup ? [state.modules.get(rollup.module), bundleFor(rollup.module).metadata] : [],
    ),
  ];
  /** What a full name is sorted by for this reader; undefined where the text itself counts. */
  const nameKey = (module: string) =>
    ctx.format ? personSortKey(state, module, ctx.format.nameSort, partsHiddenIn) : undefined;
  /** What an order by `field` goes by where that is not the value itself. */
  const orderNames = async (
    module: string,
    field: FieldDefinition | undefined,
  ): Promise<NameKey | undefined> => {
    const names = field?.dataType === "ownerlookup" ? await options?.userNames?.() : undefined;
    if (!names) return nameKey(module);
    return (name, { fields }) => names.get(String(fields[name]));
  };
  /** The fields `names` of a stored record as `resolveRead` gives them, without the others. */
  const partReader = (module: string, part: RecordPart, now: Date) => {
    const bundle = bundleFor(module);
    const { links, formulas } = part;
    const linking = referenceFieldNames(links);
    const tagged = moduleStore(module);
    const missing: Record<string, FieldValue> = {
      ...Object.fromEntries(bundle.added.map((field) => [field.apiName, null])),
      ...currencyBefore(bundle),
    };
    const checkboxes = checkboxesOf(module).filter((name) => part.names.has(name));
    const skip = reader?.hiddenFields(module);
    const calculation = { now: now.getTime(), timeZone: orgTimeZone, ...(skip ? { skip } : {}) };
    const legible = legibleIn(module);
    return (row: RecordData): RecordData => {
      const { id, fields: stored } = legible(row);
      const fields: Record<string, FieldValue> = {};
      for (const name of part.names)
        if (Object.hasOwn(stored, name)) fields[name] = stored[name] as FieldValue;
        else if (Object.hasOwn(missing, name)) fields[name] = missing[name] as FieldValue;
      for (const name of checkboxes) fields[name] ??= false;
      let record: RecordData = { id, fields };
      if (part.tags) record = projectTags(tagged, record);
      if (links.length)
        record = maskRestrictedRefs(resolveRecordReferences(record, links, shownModules), linking, {
          hidden: hiddenTarget,
          label: hiddenName,
          renamed: legibleName,
        });
      return formulas.length
        ? { id, fields: withFormulas(record.fields, formulas, calculation) }
        : record;
    };
  };
  /**
   * Work over many records as they are read: it takes its turn among such reads, and lets others
   * work meanwhile when the caller keeps one state. What the system does by itself can wait.
   */
  const throughAll = <T>(count: number, work: (pause: Pause) => Promise<T>): Promise<T> =>
    state.steady && count > FEW_RECORDS
      ? heavyRead(
          ctx.orgId,
          () => work(turnTaker(HEAVY_TURN_MS)),
          options?.access ? undefined : Number.POSITIVE_INFINITY,
        )
      : work(() => undefined);
  /** One page of what was found, reading no more of the other records than their order needs. */
  const pageOf = async (
    module: string,
    found: FoundRecords,
    sort: SortSpec,
    query: Pick<ListQuery, "page" | "perPage">,
    fields: ReadonlyMap<string, FieldDefinition>,
    now: Date,
  ): Promise<RecordData[]> => {
    const acc = await accessFor();
    const plain = sortsAsStored(module, sort.field, acc);
    const names = await orderNames(module, fields.get(sort.field));
    const turn = () => found.page(sort, query, fields, plain, names);
    if (plain || !found.unread(sort.field)) return turn();
    const needed = acc?.hiddenFields(module).has(sort.field)
      ? undefined
      : partFor(bundleFor(module), module, [sort.field]);
    const part = needed && partReader(module, needed, now);
    const shown = part && acc ? (stored: RecordData) => acc.project(module, part(stored)) : part;
    // Thousands of contacts name the same few accounts, whose name and visibility are asked once.
    const alone = needed?.links.length === 1 && needed.names.size === 1 && !needed.tags;
    const once = shown && alone ? onceForLink(sort.field, shown) : shown;
    return throughAll(found.size, async (pause) => {
      await found.prepare(sort.field, once, pause);
      return turn();
    });
  };
  /** `pageOf` for an order by a field of the record that a lookup leads to. */
  const joinedPageOf = async (
    found: FoundRecords,
    sort: SortSpec,
    { field, through }: SortedField & Required<Pick<SortedField, "through">>,
    query: Pick<ListQuery, "page" | "perPage">,
    now: Date,
  ): Promise<RecordData[]> => {
    const { lookup, module } = through;
    const part = partFor(bundleFor(module), module, [field.apiName]);
    const read = part
      ? partReader(module, part, now)
      : (record: RecordData) => resolveRead(module, record, now);
    const names = await orderNames(module, field);
    const readable = linkedRows.readable(module);
    const known = new Map<string, FieldValue>();
    const linkedValue = (id: string): FieldValue => {
      const target = moduleStore(module).records.get(id);
      if (!target || !readable(target)) return null;
      const record = read(target);
      return names?.(field.apiName, record) || (record.fields[field.apiName] ?? null);
    };
    const linked = ({ id, fields }: RecordData): RecordData => {
      const link = fields[lookup];
      const target = isJsonObject(link) && typeof link.id === "string" ? link.id : undefined;
      if (target !== undefined && !known.has(target)) known.set(target, linkedValue(target));
      return { id, fields: { [sort.field]: target ? (known.get(target) ?? null) : null } };
    };
    const rows = found.apart();
    return throughAll(rows.size, async (pause) => {
      await rows.prepare(sort.field, linked, pause);
      const fields = new Map([[sort.field, { ...field, apiName: sort.field }]]);
      return rows.page(sort, query, fields, false);
    });
  };
  /**
   * What an order leads to, for every kind of list: a saved order is checked against the same
   * rule. Refuses a field that the reader may not see, here or in the record that a lookup leads to.
   */
  const orderOf = (
    module: string,
    sort: SortSpec,
    acc: RecordAccessChecker | undefined,
  ): SortedField | undefined => {
    const order = sortedField(module, sort.field, (name) =>
      acc && name !== module && !acc.canView(name) ? undefined : bundleFor(name).metadata.fields,
    );
    const { through } = order ?? {};
    if (order && through) {
      acc?.assertCriteria(module, undefined, { ...sort, field: through.lookup });
      acc?.assertCriteria(through.module, undefined, { ...sort, field: order.field.apiName });
    } else acc?.assertCriteria(module, undefined, sort);
    return order;
  };
  const orderedPageOf = (
    module: string,
    found: FoundRecords,
    sort: SortSpec,
    order: SortedField | undefined,
    query: Pick<ListQuery, "page" | "perPage">,
    fields: ReadonlyMap<string, FieldDefinition>,
    now: Date,
  ): Promise<RecordData[]> =>
    order?.through
      ? joinedPageOf(found, sort, { ...order, through: order.through }, query, now)
      : pageOf(module, found, sort, query, fields, now);
  /**
   * What a list query asks of one stored record, and the record as the reader sees it. `reads`
   * tells that some condition needs the record as it is read, not only as it is stored.
   */
  const listReader = async (
    module: string,
    query: Pick<
      ListQuery,
      | "viewId"
      | "filters"
      | "search"
      | "activityFilter"
      | "campaignFilter"
      | "systemFilters"
      | "relatedModules"
    >,
    applyView = true,
    now = clock(),
    found?: (record: RecordData) => boolean,
  ): Promise<ListReader> => {
    const bundle = bundleFor(module);
    const acc = await accessFor();
    if (historyDefinition(module)) assertModuleView(acc, module);
    acc?.assertCriteria(module, query.filters);
    if (query.systemFilters !== undefined)
      validateSystemFilters(query.systemFilters, {
        module,
        memberIds: options?.listMemberIds ? await options.listMemberIds() : [...state.memberIds],
        relatedModules: [
          ...(isNoteParent(module) ? ["Notes"] : []),
          ...(isAttachmentParent(module) ? ["Attachments"] : []),
          ...(isActivityParent(module) ? Object.keys(activityRules) : []),
        ],
      });
    const systemFilters =
      query.systemFilters && Object.keys(query.systemFilters).length
        ? query.systemFilters
        : undefined;
    const systemEvents = new Map<string, RecordHistoryEvent[]>();
    if (systemFilters && asksHistory(systemFilters))
      for (const event of state.history.values()) {
        if (
          event.stream.module !== module ||
          options?.canReadRecord?.(event.subject.module, event.subject.recordId) === false
        )
          continue;
        const own = systemEvents.get(event.stream.recordId);
        if (own) own.push(event);
        else systemEvents.set(event.stream.recordId, [event]);
      }
    const { latestEmail, cadences } = systemFilters ?? {};
    const [emailed, enrolled] = await Promise.all([
      latestEmail
        ? outsideSet(["latestEmail", module, latestEmail], (source) =>
            source.latestEmail(module, latestEmail),
          )
        : undefined,
      cadences
        ? outsideSet(["cadences", module, cadences], (source) =>
            source.cadences(
              module,
              cadences.standing === "not_in" ? "in_progress" : cadences.standing,
              cadences.cadenceIds?.length ? cadences.cadenceIds : undefined,
            ),
          )
        : undefined,
    ]);
    const viewFilter = applyView ? viewCriteria(module, query.viewId, acc) : null;
    const viewRelated = applyView ? viewRelatedModules(module, query.viewId, acc) : undefined;
    const shareView = applyView ? shareViewOf(query.viewId) : undefined;
    const fieldMap = withLineItemFilterFields(
      new Map(bundle.metadata.fields.map((field) => [field.apiName, field])),
    );
    if (query.filters) validateCriteria(query.filters, fieldMap);
    if (query.activityFilter !== undefined) {
      validateActivityFilter(query.activityFilter);
      if (!isActivityParent(module))
        throw new ValidationError({
          activityFilter: [errorText("chooseParentModule", "Choose a parent record module.")],
        });
    }
    let campaignMembers: Set<string> | undefined;
    if (query.campaignFilter !== undefined) {
      validateCampaignFilter(query.campaignFilter);
      if (module !== "Leads" && module !== "Contacts")
        throw new ValidationError({
          campaignFilter: [errorText("chooseLeadsOrContacts", "Choose Leads or Contacts.")],
        });
      campaignMembers = new Set<string>();
      const filter = query.campaignFilter;
      // Both stores belong to the caller's organization, like ordinary record reads.
      const campaigns = moduleStore("Campaigns").records;
      for (const membership of moduleStore("Campaign_Members").records.values()) {
        const campaign = membership.fields.Campaign;
        const parent: FieldValue | undefined =
          membership.fields[module === "Leads" ? "Lead" : "Contact"];
        if (
          isJsonObject(campaign) &&
          campaign.module === "Campaigns" &&
          typeof campaign.id === "string" &&
          campaigns.has(campaign.id) &&
          filter.campaignIds.includes(campaign.id) &&
          isJsonObject(parent) &&
          parent.module === module &&
          typeof parent.id === "string" &&
          (!filter.memberStatuses ||
            filter.memberStatuses.includes(String(membership.fields.Member_Status)))
        )
          campaignMembers.add(parent.id);
      }
    }
    const relatedRows = [
      ...(query.relatedModules?.length
        ? [await relatedModuleMatcher(module, query.relatedModules)]
        : []),
      ...(viewRelated?.length ? [await relatedModuleMatcher(module, viewRelated, true)] : []),
    ];
    const activities = query.activityFilter ? linkedActivities(module, now, acc) : undefined;
    const runtimeCtx = { userId: ctx.userId, now, timeZone, fiscalYear };
    const storedCtx = { ...runtimeCtx, ...storedCheckboxes(module) };
    const hiddenFields = acc?.hiddenFields(module);
    // A search that found records by a hidden value would tell what the value is.
    const searched = listSearchMatcher(
      query.search,
      bundle.searchFields.filter((name) => !hiddenFields?.has(name)),
    );
    // `found` and `canReadRecord` are the caller's own code and may answer differently next time.
    const key =
      found || options?.canReadRecord
        ? undefined
        : JSON.stringify([
            module,
            viewFilter,
            shareView,
            query.filters,
            query.search,
            query.activityFilter,
            query.campaignFilter,
            query.systemFilters,
            query.relatedModules,
            viewRelated,
            // What was asked outside is not in the basis of a scan; its answer is.
            [...answers].map(([asked, { id }]) => [asked, id]),
          ]);
    const legible = legibleIn(module);
    const inShareView =
      shareView && viewer
        ? shareViewTest({
            shares: state.recordShares,
            view: shareView,
            viewer: viewer.snapshot,
            module,
            fields: bundle.metadata.fields,
            isOpen: (fields) =>
              !Object.hasOwn(activityRules, module) ||
              activityState(module, { id: "", fields }, clock(), timeZone) === "open",
          })
        : undefined;
    const plain = plainFields(module);
    const ofView = splitCriteria(viewFilter, plain, fieldMap);
    const ofQuery = splitCriteria(query.filters, plain, fieldMap);
    const shownFilters = [ofView.shown, ofQuery.shown].filter((criteria) => criteria !== undefined);
    const fits = (record: RecordData, criteria: Criteria | undefined, runtime = runtimeCtx) =>
      !criteria || matches(record, criteria, runtime, fieldMap);
    /** Everything that is known without reading the record, which costs far more. */
    const fitsStored = (stored: RecordData) =>
      !(
        (inShareView && !inShareView(stored)) ||
        (acc && !acc.visible(module, stored.fields)) ||
        !historyParentVisible(module, stored) ||
        (module === "Notes" && !noteParentVisible(stored.fields)) ||
        (module === "Attachments" && stored.fields.$state !== "ready") ||
        (emailed && !emailed.has(stored.id)) ||
        (enrolled && enrolled.has(stored.id) === (cadences?.standing === "not_in")) ||
        relatedRows.some((holds) => !holds(stored.id)) ||
        (systemFilters &&
          !matchesSystemFilters(
            module,
            stored,
            systemFilters,
            systemEvents.get(stored.id) ?? [],
          )) ||
        (searched && !searched(legible(stored))) ||
        (found && !found(legible(stored))) ||
        ((systemFilters || relatedRows.length > 0) &&
          options?.canReadRecord?.(module, stored.id) === false) ||
        !fits(stored, ofView.stored, storedCtx) ||
        !fits(stored, ofQuery.stored, storedCtx) ||
        (campaignMembers && !campaignMembers.has(stored.id)) ||
        (query.activityFilter &&
          !matchesActivityFilter(
            activities?.get(stored.id) ?? [],
            query.activityFilter,
            now,
            timeZone,
          ))
      );
    const show = (record: RecordData) => (acc ? acc.project(module, record) : record);
    const reads = shownFilters.length > 0 || Boolean(bundle.readRecord && !bundle.readFields);
    const compared = reads ? comparedFields(shownFilters, fieldMap) : undefined;
    const part = compared && partFor(bundle, module, compared);
    const partOf = part && partReader(module, part, now);
    const fitsShown = (record: RecordData) =>
      shownFilters.every((criteria) => fits(record, criteria));
    const fitsPart = partOf && ((stored: RecordData) => fitsShown(partOf(stored)));
    const once = part && fitsPart && onceForSame(part, fitsPart);
    // Two rows with the same stored values may still show something different.
    const fitsSame =
      once && definitionsBindingIn(module).length
        ? (stored: RecordData) => once(legible(stored))
        : once;
    // Whoever reads without keeping one state may meet a linked record that changed meanwhile.
    const fitsRead = state.steady ? fitsSame : fitsPart;
    return {
      key,
      viewFilter,
      // A module that does not tell what it works out is read as a whole.
      reads,
      fitsStored,
      ...(fitsSame ? { fitsPart: fitsSame } : {}),
      show: (stored) => show(resolveRead(module, stored, now)),
      read(stored) {
        if (!fitsStored(stored)) return;
        if (fitsRead && !fitsRead(stored)) return;
        const record = resolveRead(module, stored, now);
        return fitsRead || fitsShown(record) ? show(record) : undefined;
      },
    };
  };
  const storedInOrder = (module: string) => {
    const rows = [...moduleStore(module).records.values()];
    bundleFor(module).orderRows?.(rows);
    return rows;
  };
  /** The records that the conditions of a view and of a query can match; most often a few. */
  const rowsToCompare = (module: string, criteria: readonly (Criteria | null | undefined)[]) =>
    candidatesFor(
      {
        module: bundleFor(module),
        plain: plainFields(module),
        rows: moduleStore(module).records,
        target: (name) => {
          // The index has the stored names; other names have to be compared.
          const target = partsHiddenIn(name).length ? undefined : referenceModules.get(name);
          const rows = state.modules.get(name)?.records;
          return target && rows && { ...target, rows };
        },
        hiddenName,
      },
      { groupOperator: "and", group: criteria.flatMap((part) => part ?? []) },
    ) ?? storedInOrder(module);
  const findRecords = async (...input: Parameters<typeof listReader>): Promise<FoundRecords> => {
    const [module, query, applyView = true, now = clock(), found] = input;
    const reader = await listReader(module, query, applyView, now, found);
    return scans.once(
      reader.key,
      () => scanBasis(module),
      now,
      async () => {
        const rows = rowsToCompare(module, [query.filters, reader.viewFilter]);
        const { reads, fitsStored, fitsPart } = reader;
        const kept = (fits: (stored: RecordData) => boolean) => async (pause: Pause) =>
          FoundRecords.stored(
            await eachRow(rows, pause, (stored) => (fits(stored) ? stored : undefined)),
            reader.show,
          );
        if (!reads) return kept(fitsStored)(state.steady ? turnTaker() : () => undefined);
        return throughAll(
          rows.length,
          fitsPart
            ? kept((stored) => fitsStored(stored) && fitsPart(stored))
            : async (pause) => FoundRecords.read(await eachRow(rows, pause, reader.read)),
        );
      },
    );
  };
  const allOf = async (found: FoundRecords): Promise<RecordData[]> => {
    if (found.unread("id"))
      await throughAll(found.size, (pause) => found.prepare("id", undefined, pause));
    return found.all();
  };
  /** Shared between callers: the result and its records are read, never changed. */
  const matching = async (...input: Parameters<typeof listReader>): Promise<RecordData[]> =>
    allOf(await findRecords(...input));
  /**
   * The records that fit with at least the fields `names`: charts and totals look at a few fields
   * of very many records, and working out the others takes most of the time.
   */
  const matchingParts = async (
    names: Iterable<string>,
    ...input: Parameters<typeof listReader>
  ): Promise<RecordData[]> => {
    const [module, query, applyView = true, now = clock(), found] = input;
    const records = await findRecords(module, query, applyView, now, found);
    const acc = await accessFor();
    const part = partFor(bundleFor(module), module, names);
    if (!part) return allOf(records);
    const read = partReader(module, part, now);
    const shown = acc ? (stored: RecordData) => acc.project(module, read(stored)) : read;
    return throughAll(records.size, (pause) => records.parted(shown, pause));
  };
  /** Whether the stored value of a field orders records like the value that the reader gets. */
  const sortsAsStored = (module: string, name: string, acc: RecordAccessChecker | undefined) =>
    name === "id" || (plainFields(module).has(name) && !acc?.hiddenFields(module).has(name));
  const validateIds = (ids: readonly string[]) => {
    if (ids.length < 1 || ids.length > MAX_SELECTED_RECORDS)
      throw new ValidationError(
        { ids: [errorText("selectionLimit", "Choose between 1 and 500 records.")] },
        undefined,
        "limit",
      );
  };
  /** Resolves once the write is stored; plain memory stays synchronous. */
  type EngineOperation<T> = FixtureHistoryOperation & {
    territories?: { module: string; ids: readonly string[] };
    afterSettling?: (result: T) => void;
  };
  const atomic = <T>(operation: EngineOperation<T>, write: () => T): T | Promise<T> =>
    state.transact(() => atomicNow(operation, write));
  const atomicNow = <T>(operation: EngineOperation<T>, write: () => T): T =>
    schema.commit(ctx.orgId, () => atomicWrite(operation, write));
  /** Moves the records of this commit through their blueprints, or refuses the commit. */
  const settleBlueprints = (
    previous: ReadonlyMap<string, FixtureModuleStore>,
    { mechanism }: FixtureHistoryOperation,
  ): readonly BlueprintEvent[] => {
    const now = clock();
    const changes: RecordChange[] = [];
    for (const [module, current] of state.modules) {
      const prior = previous.get(module);
      if (prior === current || !isAutomationModule(module)) continue;
      for (const id of changedKeys(prior?.records, current.records) ??
        new Set([...(prior?.records.keys() ?? []), ...current.records.keys()])) {
        const before = prior?.records.get(id);
        const after = current.records.get(id);
        if (before !== after)
          changes.push({ module, id, before, after, recoverable: hasDeleted(current, id) });
      }
      // A purge takes records out of the recycle bin, where they are no rows any more.
      for (const id of leftBin(prior, current))
        if (!current.records.has(id))
          changes.push({ module, id, before: undefined, after: undefined, recoverable: false });
    }
    if (!changes.length) return [];
    const { records, events } = settleProcesses({
      state,
      changes,
      mechanism,
      manual: followsRules,
      transition: options?.transition,
      fieldsOf: (module) =>
        new Map(bundleFor(module).metadata.fields.map((field) => [field.apiName, field])),
      read: (module, record) => resolveRead(module, record, now, false),
      runtime: { userId: ctx.userId, now, timeZone: orgTimeZone },
    });
    state.blueprintRecords = records;
    return events;
  };
  /** What the last commit moved besides the records that were written. */
  let movedTasks: readonly { record: RecordData; previous: RecordData }[] = [];
  const atomicWrite = <T>(operation: EngineOperation<T>, write: () => T): T => {
    const previous = state.modules;
    const previousDeletions = state.deletions;
    const previousLinks = state.links;
    const previousLocks = state.locks;
    const previousLocking = state.locking;
    const previousShares = state.recordShares;
    const previousTallies = state.tallies;
    const previousMembers = state.blueprintRecords;
    const previousTeams = state.dealTeamSettings;
    const previousPreferred = state.preferredTeams;
    const previousLeft = state.dealTeamsLeft;
    const previousTerritories = state.territories;
    movedTasks = [];
    state.deletions = state.fork(previousDeletions);
    const staged = new Map(previous);
    state.modules = staged;
    transactionOriginal = previous;
    hookCopies = new Set();
    stagedScans = 0;
    try {
      const result = write();
      for (const [module, current] of state.modules) {
        const prior = previous.get(module);
        if (prior === current || !registered(module)) continue;
        const { constrained } = bundleFor(module);
        if (!constrained.length) continue;
        for (const id of changedKeys(prior?.records, current.records) ?? current.records.keys()) {
          const record = current.records.get(id);
          // A restored record brings its values along and changes none of them.
          const before = prior?.records.get(id) ?? prior?.deletedRecords?.get(id);
          if (!record || before === record) continue;
          // Only what this commit changed: a hook must not fail on an older value beside it.
          validateSchemaRecord(
            constrained.filter(
              ({ apiName }) =>
                !sameValue(before?.fields[apiName] ?? null, record.fields[apiName] ?? null),
            ),
            record,
          );
        }
      }
      // Before the history, which tells of the tasks that moved with the ones they wait for.
      const schedule = {
        before: previous,
        after: state.modules,
        writable: (module: string) => moduleStore(module).records,
      };
      const stamp = { Modified_By: ctx.userId, Modified_Time: clock().toISOString() };
      if (operation.mechanism !== "rollback") movedTasks = settleSchedule(schedule, stamp);
      // Before the history too, which tells of the new demand of a product.
      settleDemand({
        before: previous,
        after: state.modules,
        store: moduleStore,
        fork: (rows) => state.fork(rows),
        stamp,
      });
      // Before the history, which tells the territories a record came to or left.
      territories.settle({
        before: previous,
        writable: (module) => moduleStore(module).records,
        ...(operation.territories ? { again: operation.territories } : {}),
      });
      settleLinkCaps({
        before: previous,
        after: state.modules,
        links: linksToCap,
        most: mostThroughLink,
        writable: (module) => moduleStore(module).records,
      });
      assertMembersFree(previous);
      settleOwners(
        ...([previous, state.modules, () => moduleStore(DEAL_TEAM_MODULE).records] as const),
        bundleFor(DEAL_TEAM_MODULE).own?.has(DEAL_TEAM_FIELD),
      );
      const commit = {
        sequence: state.sequence + 1,
        occurredAt: clock().toISOString(),
        actor:
          options?.actor?.kind === "webform"
            ? {
                id: options.actor.formId,
                name: webformFormName ?? options.actor.formName ?? options.actorName ?? "Webform",
              }
            : options?.actor?.kind === "cadence"
              ? {
                  id: options.actor.id,
                  name: options.actorName ?? "Cadence",
                }
              : portalActor
                ? { id: portalActor.identityId, name: options?.actorName ?? "Portal user" }
                : options?.source === "automation"
                  ? { id: "system", name: options.actorName ?? "System" }
                  : { id: ctx.userId, name: options?.actorName ?? ctx.userId },
        source:
          options?.actor?.kind === "webform"
            ? ("webform" as const)
            : options?.actor?.kind === "cadence"
              ? ("cadence" as const)
              : portalActor
                ? ("portal" as const)
                : (options?.source ?? ("manual" as const)),
      };
      const operationId = operation.operationId ?? randomUUID();
      const events = historyBatch(
        previous,
        state.modules,
        Object.fromEntries(
          moduleNamesOf(state.made).map((name) => [
            name,
            withFormerNames(bundleFor(name), territories.settings()),
          ]),
        ),
        { ...operation, operationId },
        commit,
      );
      teamHistory(
        previous,
        state.modules,
        state.dealTeamSettings.get(TEAM_SETTINGS),
        events,
        (id) => ({
          ...{ id: randomUUID(), schemaVersion: 1, kind: "fields_updated", ...commit, operationId },
          ...{ stream: { module: DEAL_TEAM_MODULE, recordId: id } },
          ...{ subject: { module: DEAL_TEAM_MODULE, recordId: id }, payload: null, changes: [] },
          ...{ ordinal: events.length, mechanism: operation.mechanism },
        }),
      );
      const notes = noteHistory(state.history);
      append(
        events,
        relatedFilterHistory(previous, state.modules, events, commit, operationId).filter(
          (event) => event.kind !== "note_added" || !notes.of(event.subject.recordId).length,
        ),
      );
      // The filter above can leave a gap, so counting the events would use a number twice.
      const nextOrdinal = () =>
        events.reduce((next, event) => Math.max(next, event.ordinal + 1), 0);
      append(
        events,
        lookupRelationHistory(
          previous,
          state.modules,
          events,
          Object.fromEntries(moduleNamesOf(state.made).map((name) => [name, bundleFor(name)])),
          commit,
          operationId,
          nextOrdinal(),
        ),
      );
      if (operation.mechanism === "link")
        append(events, linkHistory(previousLinks, state.links, commit, operationId, nextOrdinal()));
      const settling = {
        before: previous,
        after: state.modules,
        fieldsOf: (module: string) => bundleFor(module).metadata.fields,
        writable: (module: string) => moduleStore(module).records,
      };
      settleProjects(schedule);
      // Before the locks and the blueprints, whose conditions may ask for a score.
      const known = state.history;
      settleScores({
        ...settling,
        history: (people) => [...submissionsOf(known, people), ...events],
        rules: state.scoringRules,
      });
      // After the scores, which a locking rule may ask for.
      const lockChanges = recordLocking.settle(
        { modules: previous, locks: previousLocks },
        operation.mechanism,
      );
      const lockOrdinal = nextOrdinal();
      const shareChanges = settleShares(state, {
        modules: previous,
        recordShares: previousShares,
      });
      append(
        events,
        [...lockChanges, ...shareChanges].map(({ module, id, kind, payload }, index) => ({
          id: randomUUID(),
          schemaVersion: 1 as const,
          stream: { module, recordId: id },
          subject: { module, recordId: id },
          kind,
          ...commit,
          operationId,
          ordinal: lockOrdinal + index,
          mechanism: operation.mechanism,
          changes: [],
          payload: { ...payload },
        })),
      );
      if (operation.mechanism !== "rollback" && !LOCK_MECHANISMS.has(operation.mechanism))
        for (const { module, recordId, payload } of settleBlueprints(previous, operation)) {
          const ref = { module, recordId };
          events.push({
            id: randomUUID(),
            schemaVersion: 1,
            stream: ref,
            subject: ref,
            kind: "blueprint_action",
            ...commit,
            source: "blueprint",
            operationId,
            ordinal: nextOrdinal(),
            mechanism: "blueprint",
            changes: [],
            payload,
          });
        }
      const priorStages = previous.get("DealHistory")?.records;
      const nextStages = state.modules.get("DealHistory")?.records;
      if (nextStages && priorStages !== nextStages && operation.mechanism !== "restore") {
        const details = stageHistoryDetails(bundleFor("Deals").metadata.fields);
        for (const id of changedKeys(priorStages, nextStages) ?? nextStages.keys()) {
          const row = nextStages.get(id);
          if (!row || priorStages?.has(id)) continue;
          const parent = attachmentParent(row.fields.Potential_Name);
          const deal = parent && state.modules.get("Deals")?.records.get(parent.id);
          if (!deal || !parent) continue;
          const imported =
            options?.source === "import" && !previous.get("Deals")?.records.has(parent.id);
          if (!imported && !details.followed.length) continue;
          const snapshot = details.followed.length
            ? resolveRead("Deals", deal, clock(), false)
            : deal;
          nextStages.set(id, {
            ...row,
            fields: {
              ...row.fields,
              ...followedValues(details, snapshot, fieldsForAccess),
              ...(imported ? { $historySeed: true } : {}),
            },
          });
        }
      }
      if (operation.mechanism !== "rollback") {
        for (const [name, definition] of historyDefinitions(state.customization)) {
          if (!definition.enabled || definition.retired) continue;
          const prior = previous.get(definition.parent);
          const current = state.modules.get(definition.parent);
          if (prior === current || !current) continue;
          const history = historyOf(name);
          if (!history) continue;
          for (const id of changedKeys(prior?.records, current.records) ?? current.records.keys()) {
            const record = current.records.get(id);
            if (!record) continue;
            const before = prior?.records.get(id) ?? prior?.deletedRecords?.get(id);
            if (before === record) continue;
            appendPicklistHistory(
              history,
              () => moduleStore(name),
              record,
              before,
              options?.source === "import",
              () => resolveRead(definition.parent, record, clock(), false),
              fieldsForAccess,
            );
          }
        }
      }
      const nextHistory = state.fork(state.history);
      if (events.length) options?.beforeHistoryAppend?.(copy(events));
      fixtureHistoryStore(nextHistory).appendBatch(events);
      // The entry of a note follows the note, which only a commit that writes notes can move.
      const oldNotes = previous.get("Notes")?.records;
      const newNotes = state.modules.get("Notes")?.records;
      if (oldNotes !== newNotes)
        for (const event of noteHistory(nextHistory).all(changedKeys(oldNotes, newNotes))) {
          const parent = attachmentParent(newNotes?.get(event.subject.recordId)?.fields.Parent_Id);
          if (
            parent &&
            (event.stream.module !== parent.module || event.stream.recordId !== parent.id)
          )
            nextHistory.set(event.id, {
              ...event,
              stream: { module: parent.module, recordId: parent.id },
            });
        }
      state.history = nextHistory;
      if (events.length) state.sequence++;
      state.tallies = settleAssignments({
        ...settling,
        thresholds: state.thresholds,
        tallies: state.tallies,
        mechanism: operation.mechanism,
        now: clock(),
        calendar: { timeZone: orgTimeZone, weekStartsOn: DEFAULT_WEEK_START, fiscalYear },
      });
      operation.afterSettling?.(result);
      return result;
    } catch (error) {
      state.modules = previous;
      state.deletions = previousDeletions;
      state.links = previousLinks;
      state.locks = previousLocks;
      state.locking = previousLocking;
      state.recordShares = previousShares;
      state.tallies = previousTallies;
      state.blueprintRecords = previousMembers;
      state.dealTeamSettings = previousTeams;
      state.preferredTeams = previousPreferred;
      state.dealTeamsLeft = previousLeft;
      state.territories = previousTerritories;
      throw error;
    } finally {
      transactionOriginal = undefined;
      for (const module of hookCopies) {
        const records = state.modules.get(module)?.records;
        if (records) settleRows(records);
      }
    }
  };
  /** Adding or removing a tag writes the Tag field. */
  const assertTagsWritable = async (module: string) => {
    const writer = await accessFor();
    if (writer?.hiddenFields(module).has("Tag") || writer?.readOnlyFields(module).has("Tag"))
      throw new ForbiddenError(undefined, "field_forbidden");
  };
  const tags = fixtureTagService({
    ctx,
    now: clock,
    moduleStore,
    async assertModule(module, write) {
      assertKnown(await accessFor(), module);
      const bundle = bundleFor(module);
      if (!bundle.metadata.fields.some((field) => field.apiName === "Tag"))
        throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
      if (write) assertModuleWritable(module);
    },
    assertRecord(module, id, write) {
      const record = recordFor(module, id);
      if (write) assertWritable(module, record, "tags");
    },
    atomic: (module, write) => atomic({ module, mechanism: "tags" }, write),
  });
  const linkStore = {
    get: () => state.links,
    set: (links: typeof state.links) => {
      state.links = links;
    },
  };
  /**
   * The record with every mask that its reader meets, also those that they may lift: a list of
   * linked records is a screen, and a program has none to lift (ADR 0053).
   */
  const covered = (module: string, record: RecordData): RecordData => {
    const masks = reader?.shownMasks(module);
    return masks?.size ? { ...record, fields: withMasks(record.fields, masks) } : record;
  };
  /** What every list of linked records does with the rows that its links lead to. */
  const linkedRows: LinkedRows = {
    readable(module, search) {
      const hidden = reader?.hiddenFields(module);
      const found = listSearchMatcher(
        search,
        bundleFor(module).searchFields.filter((name) => !hidden?.has(name)),
      );
      const legible = legibleIn(module);
      return (record) =>
        options?.canReadRecord?.(module, record.id) !== false &&
        reader?.visible(module, record.fields) !== false &&
        (!found || found(legible(record)));
    },
    async page(module, rows, { page, perPage, sort }) {
      const now = clock();
      const show = (stored: RecordData) => {
        const record = resolveRead(module, stored, now);
        return reader ? reader.project(module, record) : record;
      };
      const start = (page - 1) * perPage;
      const fields = new Map(
        bundleFor(module).metadata.fields.map((field) => [field.apiName, field]),
      );
      const order = sort && orderOf(module, sort, reader);
      // Found and put in order by the real values, like every list.
      const records = sort
        ? await orderedPageOf(
            module,
            FoundRecords.stored(rows, show),
            sort,
            order,
            { page, perPage },
            fields,
            now,
          )
        : rows.slice(start, start + perPage).map(show);
      return copy({
        records: records.map((record) => covered(module, record)),
        total: rows.length,
        page,
        perPage,
        moreRecords: start + perPage < rows.length,
      });
    },
  };
  const links = fixtureLinkService({
    userId: ctx.userId,
    now: clock,
    links: linkStore,
    record: recordFor,
    nameField: (module) => bundleFor(module).displayNameField,
    access: accessFor,
    assertModuleView,
    covered,
    lists: linkedRows,
    assertWritable: (module, record) => assertWritable(module, record, "link"),
    assertUnlocked: (module, ids) => assertUnlocked(module, ids, "update"),
    atomic,
  });
  const recordLocking = fixtureRecordLocking({
    ctx,
    now: clock,
    state,
    moduleStore,
    fields: (module) => bundleFor(module).metadata.fields,
    managed: (module) => bundleFor(module).managedFields,
    record: recordFor,
    read: (module, record, now) => resolveRead(module, record, now, false),
    // A lock holds for everybody, so its days are those of the organization.
    runtime: (now) => ({ userId: ctx.userId, now, timeZone: orgTimeZone, fiscalYear }),
    access: accessFor,
    loaded: () => reader,
    assertLevel: (module, id, operation) => assertRecordLevel(module, [id], operation),
    unbound:
      !followsRules ||
      (options?.system === true && !isWebformActor && options.source !== "webform"),
    member: followsRules && !options?.system && !isWebformActor && !portalActor,
    profileIds: options?.listProfileIds,
    atomic,
  });
  const sharing = fixtureRecordSharing({
    ctx,
    system: options?.system === true,
    now: clock,
    state,
    record: recordFor,
    access: async () => {
      const all = await accessFor();
      return all && viewer ? { all, ...viewer } : undefined;
    },
    assertReadable: (module, id) => assertRecordLevel(module, [id], "read"),
    known: {
      user: options?.listMemberIds,
      role: options?.listRoleIds,
      group: options?.listGroupIds,
    },
    atomic,
  });
  const takesTransition = (module: string, id: string) =>
    options?.transition?.recordId === id && options.transition.module === module;
  /** The record a write returned, with the lock that its commit set or took away. */
  const withLock = (module: string, record: RecordData): RecordData => {
    // A module without a lock, such as Calls, answers without the field.
    if (!Object.hasOwn(record.fields, LOCK_FIELD)) return record;
    const locked = state.modules.get(module)?.records.get(record.id)?.fields[LOCK_FIELD];
    return locked == null || locked === record.fields[LOCK_FIELD]
      ? record
      : { ...record, fields: { ...record.fields, [LOCK_FIELD]: locked } };
  };
  const historyImportAccess = async (module: string) => {
    const acc = await accessFor();
    if (acc && !acc.admin("dataManagement"))
      throw new ForbiddenError(undefined, "permission_denied");
    assertModuleView(acc, module);
    const metadata = bundleFor(module).metadata;
    if (!metadata.picklistHistory) throw new ForbiddenError(undefined, "permission_denied");
    return { acc, history: metadata.picklistHistory };
  };
  // History imports have their own record receipt and never submit parent writes or automation.
  const writeHistory = <T>(work: () => T) =>
    state.transact(() => {
      const old = state.modules;
      state.modules = new Map(old);
      transactionOriginal = old;
      try {
        return work();
      } catch (error) {
        state.modules = old;
        throw error;
      } finally {
        transactionOriginal = undefined;
      }
    });
  const dependentModule = (module: string) =>
    DEPENDENT_MODULES.has(module) || isPicklistHistoryModule(module);
  const picklistRelations = (module: string) =>
    [...historyDefinitions(state.customization)].flatMap(([name, definition]) =>
      definition.parent === module ? [{ module: name, fields: [HISTORY_PARENT] }] : [],
    );
  const recycleDependencies = {
    picklistRelations,
    context: ctx,
    now: clock,
    modules: () => state.modules,
    manifests: () => state.deletions,
    links: linkStore,
    moduleStore,
    fork: <K, V>(map: Map<K, V>) => state.fork(map),
    bundle: bundleFor,
  };
  /** Why a record is not there, as far as this reader may know. */
  const missingRecord = async (module: string, id: string) => {
    const acc = await accessFor();
    const row = moduleStore(module).deletedRecords?.get(id);
    const entry = row && deletionOf(recycleDependencies, module, id);
    if (
      !row ||
      !entry ||
      portalActor ||
      // Notes and files have no page of their own; their readers are those of the record.
      module === "Notes" ||
      module === "Attachments" ||
      (acc && !acc.visible(module, row.fields)) ||
      options?.canReadRecord?.(module, id) === false
    )
      return new NotFoundError(errorText("recordNotFound", "Record not found."));
    const manager = acc ? acc.admin("dataManagement") : ctx.role === "admin";
    return new RecordDeletedError(
      manager || (entry.deletedBy === ctx.userId && (!acc || acc.can(entry.module, "delete"))),
    );
  };
  const recycleBin = fixtureRecycleBinService({
    ...recycleDependencies,
    sourceLinks: Object.values(CONVERTED_BY),
    userNames: options?.userNames,
    partialName,
    atomic,
    access: accessFor,
    restoring: (operation, restored, write) =>
      observedAtomic(
        operation,
        write,
        () => [],
        undefined,
        () => ({ deleted: [], restored }),
      ),
    awaitsApproval: (id) => state.awaitsApproval(id),
    async validateOwners(records) {
      const members = options?.listMemberIds ? await options.listMemberIds() : [...state.memberIds];
      for (const record of records) {
        const owner = record.fields.Owner;
        if (owner != null && (typeof owner !== "string" || !members.includes(owner)))
          throw new ValidationError({
            Owner: [errorText("chooseMember", "Choose a member of this organization.")],
          });
      }
    },
    validate(module, record) {
      const bundle = bundleFor(module);
      if (!bundle.readOnly) assertModuleWritable(module);
      if (options?.canReadRecord?.(module, record.id) === false)
        throw new ValidationError({
          permission: [errorText("restorePermission", "You cannot restore this record.")],
        });
      if (record.fields.Locked__s === true && !recordLocking.configured(module, record.id))
        throw new ValidationError({
          Locked__s: [errorText("recordIsLocked", "The record is locked.")],
        });
      // The values come back as they were stored: nobody enters them now, so they are not checked.
      // A record returns even when one it only links to is gone; a row of a record cannot.
      const history = bundle.metadata.picklistHistory;
      if (history) {
        validateReferences(module, {
          [history.parentField]: record.fields[history.parentField] ?? null,
        });
      } else if (dependentModule(module))
        validateReferences(module, liveLinks(module, record.fields));
      assertNoteParentVisible(module, record.fields);
      if (module === "Attachments") attachmentUltimateParent(record.fields, hookContext);
      if (module === APPOINTMENTS && record.fields.Status !== "Cancelled")
        assertMemberFree(record, moduleStore(module).records);
      if (module === SERVICES) assertUniqueName(module, record.id, record.fields, true);
    },
  });
  /** The mark is written like an entered value; the end of the commit turns it into territories. */
  const territoryRecords = fixtureTerritoryRecords({
    engine: territories,
    state,
    system: options?.system === true,
    access: accessFor,
    userId: ctx.userId,
    now: clock,
    record: recordFor,
    assertReadable: async (module, id) => {
      await service.get(module, id);
    },
    assertEditable: async (module, ids) => {
      assertWebformCanMutate();
      if (isCadenceActor || isJourneyActor)
        throw new ForbiddenError(undefined, "permission_denied");
      validateIds(ids);
      await assertRecordLevel(module, ids, "edit");
      await assertOwnEdit(module, ids);
      await assertUnlocked(module, ids, "update");
    },
    write: (module, ids, marks) =>
      writeBatch(module, ids, (record) => ({ [TERRITORY_KEY]: marks(record) }), "territories"),
    editsAlone: (module, record) => editsAlone(module, record.fields),
    settle: (module, ids) =>
      atomic({ module, mechanism: "territory_rules", territories: { module, ids } }, () => {}),
    writable: (module, record) => {
      try {
        assertWritable(module, record);
        return true;
      } catch (error) {
        if (!isAppError(error)) throw error;
        return false;
      }
    },
  });
  const dealTeams = fixtureDealTeams({
    state,
    system: options?.system === true,
    administrator: ctx.role === "admin",
    access: accessFor,
    userId: ctx.userId,
    now: clock,
    memberIds: async () =>
      options?.listMemberIds ? await options.listMemberIds() : [...state.memberIds],
    layoutIds: () => schema.read(ctx.orgId, DEAL_TEAM_MODULE).layouts.map(({ id }) => id),
    nameTaken: () => {
      const { own, retired } = bundleFor(DEAL_TEAM_MODULE);
      return own?.has(DEAL_TEAM_FIELD) === true || retired.has(DEAL_TEAM_FIELD);
    },
    record: (id) => recordFor(DEAL_TEAM_MODULE, id),
    assertPerson: () => {
      assertWebformCanMutate();
      if (isCadenceActor || isJourneyActor || portalActor)
        throw new ForbiddenError(undefined, "permission_denied");
    },
    assertReadable: async (id) => {
      await service.get(DEAL_TEAM_MODULE, id);
    },
    // While everybody may change deals nobody shares one, and a place in a team gives no more.
    mayShare: async (id) => [null, "open"].includes(await sharing.refusal(DEAL_TEAM_MODULE, id)),
    assertEditable: async (id) => {
      await assertRecordLevel(DEAL_TEAM_MODULE, [id], "edit");
      await assertUnlocked(DEAL_TEAM_MODULE, [id], "update", [DEAL_TEAM_KEY]);
    },
    writable: (record) => {
      try {
        // Any other team than the stored one: a lock looks at what a write would change.
        assertWritable(DEAL_TEAM_MODULE, record, "update", { [DEAL_TEAM_KEY]: [{}] });
        return true;
      } catch (error) {
        if (!isAppError(error)) throw error;
        return false;
      }
    },
    write: (id, team) =>
      writeBatch(
        DEAL_TEAM_MODULE,
        [id],
        (record) => ({ [DEAL_TEAM_KEY]: team(record) }),
        "deal_team",
      ),
    commit: (mechanism, write) => atomic({ module: DEAL_TEAM_MODULE, mechanism }, write),
    records: () => moduleStore(DEAL_TEAM_MODULE).records,
    projects: () => moduleStore(PROJECTS),
  });
  const writeBatch = (
    module: string,
    ids: readonly string[],
    /** The same for every record, or worked out from each one. */
    change: RecordInput | ((record: RecordData) => RecordInput),
    mechanism = "update",
  ) => {
    let previous: RecordData[] = [];
    return observedAtomic(
      { module, mechanism },
      () => {
        // Resolve every target after asynchronous membership checks, before any write.
        const bundle = bundleFor(module);
        const records = [...new Set(ids)].map((id) => recordFor(module, id));
        const inputOf = (record: RecordData) =>
          typeof change === "function" ? change(record) : change;
        for (const record of records) assertWritable(module, record, "update", inputOf(record));
        previous =
          observer || RELATED_ACTIVITIES.has(module) || module === "Notes" ? records.map(copy) : [];
        const stamp = clock().toISOString();
        const moduleState = moduleStore(module);
        const overrides = new Map<string, Record<string, FieldValue>>();
        const updates = records.map((record) => {
          const input = inputOf(record);
          const fields: Record<string, FieldValue> = {
            ...copy(record.fields),
            ...input,
            Modified_By: ctx.userId,
            ...editTimes(bundle, record, stamp),
          };
          settleCurrency(bundle, fields, record.fields);
          settleChoices(module, fields, record.fields, input);
          bundle.applyRules?.(fields, input, copy(record.fields), hookContext);
          settleCheckboxes(bundle, fields);
          fields[bundle.displayNameField] = bundle.fullName(fields);
          assertRules(module, { id: record.id, fields }, record);
          overrides.set(record.id, fields);
          return { id: record.id, fields };
        });
        assertUniqueOverrides(bundle.metadata.fields, moduleState.records, overrides);
        for (const record of updates) {
          bundle.afterWrite?.(record, copy(moduleState.records.get(record.id)), hookContext);
          moduleState.records.set(record.id, record);
        }
      },
      () =>
        previous.map((before) => ({
          module,
          kind: "edit" as const,
          record: recordFor(module, before.id),
          previous: before,
        })),
    );
  };

  const batchWithObserver = async (
    module: string,
    ids: readonly string[],
    input: RecordInput,
    mechanism: string,
    /** What the engine keeps for itself and writes along. */
    marks: RecordInput = {},
  ) => {
    const unique = [...new Set(ids)];
    await assertUnlocked(module, unique, "update", Object.keys(input));
    await loadBooking(module, input, unique);
    await writeBatch(module, ids, { ...input, ...marks }, mechanism);
  };

  const linkedLists = fixtureLinkedLists({
    fields: (module) => bundleFor(module).metadata.fields,
    modules: () => schema.metadata.customizedModules(ctx.orgId),
    access: accessFor,
    assertModuleView,
    record: recordFor,
    namedIn,
    lists: linkedRows,
    async write(module, ids, field, change) {
      assertModuleWritable(module);
      if (reader?.readOnlyFields(module).has(field.apiName))
        throw new ForbiddenError(undefined, "field_forbidden");
      await assertUnlocked(module, ids, "update", [field.apiName]);
      await writeBatch(module, ids, (record) => {
        const input = { [field.apiName]: change(record) };
        assertNoConvertedLead(module, input, record.fields);
        settleLinks(module, record.id, input, record.fields);
        return input;
      });
    },
  });
  const placeOwner = (
    module: string,
    record: RecordData,
    assignment: NonNullable<RecordWriteOptions["assignment"]>,
    members: readonly string[],
  ) => {
    const placed = placeWithinThreshold({
      assignment,
      thresholds: state.thresholds,
      tallies: state.tallies,
      module,
      record,
      records: moduleStore(module).records,
      fields: new Map(bundleFor(module).metadata.fields.map((field) => [field.apiName, field])),
      now: clock(),
      members,
      writerId: ctx.userId,
    });
    if (placed === "refused")
      throw new ConflictError(
        errorText("thresholdReached", "This person has reached their assignment threshold."),
      );
    if (!placed) return;
    record.fields = {
      ...record.fields,
      Owner: placed.Owner,
      ...(placed.overflow ? { [OVERFLOW_KEY]: overflowValue(placed.overflow) } : {}),
    };
  };
  const membersFor = async (writeOptions: RecordWriteOptions | undefined) =>
    writeOptions?.assignment
      ? options?.listMemberIds
        ? await options.listMemberIds()
        : [...state.memberIds]
      : [];

  /** Synchronous insert shared by create and the conversion coordinator; callers validate first. */
  const insertRecord = (
    module: string,
    normalized: Record<string, FieldValue>,
    options?: RecordWriteOptions,
    copiedLines?: readonly unknown[],
    members: readonly string[] = [],
    /** The values that came along from another record without anybody choosing them. */
    unchosen?: ReadonlySet<string>,
  ): RecordData => {
    const bundle = bundleFor(module);
    const moduleState = moduleStore(module);
    const id = String(moduleState.nextId++);
    const fields: Record<string, FieldValue> = {
      ...Object.fromEntries(bundle.metadata.fields.map((field) => [field.apiName, null])),
      ...newCheckboxes(bundle.metadata.fields),
    };
    const stamp = clock().toISOString();
    Object.assign(fields, normalized, bundle.createDefaults(stamp, normalized), {
      id,
      ...(bundle.metadata.fields.some((field) => field.apiName === "Owner")
        ? { Owner: normalized.Owner ?? ctx.userId }
        : {}),
      Created_By: options?.sourceActors?.createdBy ?? recordAuthor,
      Modified_By: options?.sourceActors?.modifiedBy ?? recordAuthor,
    });
    const sourceTimes = options?.sourceTimes;
    if (sourceTimes?.createdTime && "Created_Time" in fields)
      fields.Created_Time = sourceTimes.createdTime;
    if (sourceTimes?.modifiedTime && "Modified_Time" in fields)
      fields.Modified_Time = sourceTimes.modifiedTime;
    if (sourceTimes?.lastActivityTime && hasActivityTime(bundle))
      fields[LAST_ACTIVITY_TIME] = sourceTimes.lastActivityTime;
    if (bundle.autoNumberField) assignAutoNumber(moduleState, bundle.autoNumberField, fields);
    assignAddedAutoNumbers(
      moduleState,
      bundle.added,
      fields,
      new Date(stamp),
      orgTimeZone,
      options?.sourceAutoNumbers?.values,
    );
    settleCurrency(bundle, fields, undefined);
    const cleared = settleChoices(module, fields, undefined, normalized, unchosen);
    const context = copiedLines ? { ...hookContext, copiedLines } : hookContext;
    if (options !== undefined) {
      bundle.applyRules?.(fields, normalized, undefined, context, options);
    } else {
      bundle.applyRules?.(fields, normalized, undefined, context);
    }
    assertNoteParentVisible(module, fields);
    settleCheckboxes(bundle, fields);
    fields[bundle.displayNameField] = bundle.fullName(fields);
    const record = { id, fields };
    if (options?.assignment) placeOwner(module, record, options.assignment, members);
    assertRules(module, record, undefined, cleared);
    assertUniqueOverrides(bundle.metadata.fields, moduleState.records, new Map([[id, fields]]));
    moduleState.records.set(id, record);
    bundle.afterWrite?.(record, undefined, hookContext);
    // The record still goes through the full write. The importer only needs its receipt.
    if (options?.importIdOnly)
      return observes(options) ? resolveRead(module, record, clock(), false) : record;
    return copy(resolveRead(module, record, clock(), false));
  };

  /**
   * The first merge after a start looks through all records and the whole history. It does so here,
   * where others can go on, and not in the write. What it may write is checked after that.
   */
  const prepareMerge = async (module: string) => {
    const pause = turnTaker(HEAVY_TURN_MS);
    await prepareHistory(state.history, pause);
    await prepareUnique(bundleFor(module).metadata.fields, moduleStore(module).records, pause);
    for (const { records } of [...state.modules.values()]) await prepareNaming(records, pause);
  };
  const assertMergeable = (module: string) => {
    if (!canMergeRecords(module))
      throw new ForbiddenError(
        errorText("mergeUnsupported", "Records of this module cannot be merged."),
      );
  };
  const merge = async (module: string, input: MergeInput): Promise<RecordData> => {
    assertWebformCanMutate();
    if (isCadenceActor || isJourneyActor)
      throw new ForbiddenError(
        isJourneyActor
          ? "Journey actor cannot merge records"
          : "Cadence actor cannot merge records",
        "permission_denied",
      );
    assertModuleWritable(module);
    assertMergeable(module);
    await prepareMerge(module);
    const bundle = bundleFor(module);
    const ids = [...input.duplicateIds];
    const mergeAccess = await accessFor();
    if (mergeAccess) {
      // ADR 0017 §4.7: findAndMerge + RW on the master + RWD on the others.
      if (!mergeAccess.tool("findAndMerge", module))
        throw new ForbiddenError(undefined, "permission_denied");
      await assertRecordLevel(module, [input.masterId], "edit");
      await assertRecordLevel(module, ids, "delete");
    }
    if (
      ids.length < 1 ||
      ids.length > 2 ||
      new Set(ids).size !== ids.length ||
      ids.includes(input.masterId)
    )
      throw new ValidationError({
        duplicateIds: [
          errorText(
            "chooseMergeDuplicates",
            "Choose one or two distinct duplicates, excluding the master.",
          ),
        ],
      });
    // Values taken over from a merged record are copied here, so the client never has to send
    // (or know) a link it cannot see.
    const group = [input.masterId, ...ids];
    if (mergeAccess) await assertRecordLevel(module, group, "edit");
    await assertHandOver(module, group);
    if (options?.access) await accessFor();
    for (const name of bundle.mergeFixedFields ?? [])
      if (Object.hasOwn(input.sources ?? {}, name))
        throw new ValidationError({
          [name]: [errorText("mergeFixedField", "This value always comes from the master record.")],
        });
    const sourced: Record<string, FieldValue> = {};
    for (const [name, sourceId] of Object.entries(input.sources ?? {})) {
      const field = bundle.metadata.fields.find((candidate) => candidate.apiName === name);
      if (!field || field.readOnly || bundle.managedFields.has(name) || !group.includes(sourceId))
        throw new ValidationError({
          sources: [errorText("chooseMergeSource", "Choose a field of one of the merged records.")],
        });
      const { fields } = recordFor(module, sourceId);
      // A field that was added after the chosen record is empty there, and chosen as that.
      sourced[name] = copy((field.subform ? liveLinks(module, fields) : fields)[name] ?? null);
    }
    const values = restoreRefs(
      module,
      concealUnreadable(module, input.values ?? {}, {
        fields: recordFor(module, input.masterId).fields,
        mode: "update",
      }),
      input.masterId,
      "update",
    ).input;
    const entered = normalizeInput(
      { ...values, ...sourced },
      stringFieldNames(bundle),
      bundle.metadata.fields,
      { ...recordFor(module, input.masterId).fields, ...sourced },
    );
    await loadUploads(module, entered);
    const normalized = withFiles(
      module,
      entered,
      group.map((id) => ({ module, fields: recordFor(module, id).fields })),
      recordFor(module, input.masterId).fields,
      undefined,
      new Set(Object.keys(sourced)),
    );
    validateInput(normalized, true, bundle.metadata.fields, bundle.managedFields);
    validateReferences(module, normalized);
    await validateUsers(module, normalized);
    if (Object.hasOwn(normalized, "Owner"))
      await assertOwnerFree(module, [input.masterId], normalized.Owner ?? null);
    // The same field-level check as an update of the master: unwritable fields keep its value.
    mergeAccess?.assertWrite(module, normalized, recordFor(module, input.masterId).fields);
    // Nobody chose these: they follow from a value that was checked above.
    Object.assign(
      normalized,
      copy(
        bundle.mergeValues?.(recordFor(module, input.masterId).fields, (field) => {
          const id = input.sources?.[field];
          return id && id !== input.masterId ? recordFor(module, id).fields : undefined;
        }) ?? {},
      ),
    );
    await loadBooking(module, normalized, group);
    // The approval lock covers the master (edited) and the duplicates (deleted) (MEP-1518).
    await assertUnlocked(module, [input.masterId], "update");
    await assertUnlocked(module, ids, "delete");
    let previous: RecordData | undefined;
    let duplicates: RecordSet = { module, ids };
    const operationId = randomUUID();
    const merged = await observedAtomic(
      {
        module,
        recordId: input.masterId,
        kind: "records_merged",
        mechanism: "merge",
        operationId,
      },
      () => {
        // Resolve again after the asynchronous membership check, then commit without yielding.
        const master = recordFor(module, input.masterId);
        previous = copy(master);
        const group = [master, ...ids.map((id) => recordFor(module, id))];
        for (const record of group) {
          assertWritable(module, record, "merge");
          const refusal = bundle.mergeRefusal?.(record, hookContext);
          if (refusal) throw refusal;
        }
        duplicates = deletedSet(module, group.slice(1));
        const oldest = [...group].sort((a, b) =>
          String(a.fields.Created_Time).localeCompare(String(b.fields.Created_Time)),
        )[0] as RecordData;
        const fields: Record<string, FieldValue> = {
          ...copy(master.fields),
          ...normalized,
          Created_By: oldest.fields.Created_By ?? null,
          Created_Time: oldest.fields.Created_Time ?? null,
          Modified_By: ctx.userId,
          ...editTimes(bundle, master, clock().toISOString()),
        };
        if (bundle.metadata.fields.some(isCommentList)) mergeComments(fields, group);
        settleCurrency(bundle, fields, master.fields);
        settleChoices(module, fields, master.fields, normalized);
        bundle.applyRules?.(fields, normalized, copy(master.fields), hookContext);
        if (bundle.metadata.fields.some((field) => field.apiName === "Email_Opt_Out"))
          keepOptOut(fields, group);
        settleCheckboxes(bundle, fields);
        fields[bundle.displayNameField] = bundle.fullName(fields);
        const removed = new Set(ids);
        for (const { apiName } of bundle.metadata.fields.filter(isMultiLookup))
          fields[apiName] = storedLinks(group.flatMap((row) => linkedRefs(row.fields[apiName])));
        const updated = { id: master.id, fields };
        assertRules(module, updated, master);
        // Only the rows that name one of the group are written: a copy of every record of the
        // organization would hold the process for seconds, and every later step would compare it.
        for (const id of ids) moduleStore(module).records.delete(id);
        bundle.transferMergedRecords?.(ids, master.id, {
          registeredModules: hookContext.registeredModules,
          moduleStore,
        });
        const mergeRelated = new Map(
          [
            ...(bundle.mergeRelatedRecords ?? []),
            ...picklistRelations(module).map(({ module }) => ({
              module,
              field: HISTORY_PARENT,
            })),
          ].map(({ module, field }) => [module, field]),
        );
        for (const [name, store] of [...state.modules]) {
          if (!registered(name)) continue;
          const named = [...rowsNaming(store.records, removed)];
          const rows =
            name === module ? [...named.filter(({ id }) => id !== master.id), updated] : named;
          const written = new Map<string, Record<string, FieldValue>>();
          // The history tells of them in the order in which they were made.
          for (const record of sortById(rows)) {
            const parentField = mergeRelated.get(name);
            if (parentField && pointsAtGroupMember(record.fields[parentField], module, removed)) {
              moduleStore(name).records.delete(record.id);
              continue;
            }
            if (isPicklistHistoryModule(name)) continue;
            const nextFields = { ...record.fields };
            for (const field of bundleFor(name).metadata.fields) {
              const value = nextFields[field.apiName];
              if (isMultiLookup(field))
                nextFields[field.apiName] = relinked(
                  value,
                  module,
                  removed,
                  master.id,
                  name === module ? record.id : undefined,
                );
              else if (field.subform)
                nextFields[field.apiName] = relinkedRows(field, value, module, removed, master.id);
              else if (name === "Events" && field.apiName === "Participants")
                nextFields[field.apiName] = mergedGuests(
                  value,
                  module,
                  removed,
                  master.id,
                ) as FieldValue;
              else if (Array.isArray(value))
                nextFields[field.apiName] = mergedRows(value, module, removed, master.id);
              else if (
                (field.dataType === "lookup" || field.dataType === "multi_module_lookup") &&
                typeof value === "object" &&
                value !== null &&
                "module" in value &&
                "id" in value &&
                value.module === module &&
                typeof value.id === "string" &&
                removed.has(value.id)
              )
                nextFields[field.apiName] =
                  name === module && record.id === master.id
                    ? null
                    : {
                        module,
                        id: master.id,
                        name: String(fields[bundle.displayNameField]),
                      };
            }
            written.set(record.id, nextFields);
          }
          if (!written.size) continue;
          const target = moduleStore(name).records;
          assertUniqueOverrides(bundleFor(name).metadata.fields, target, written);
          for (const [id, next] of written) target.set(id, { id, fields: next });
        }
        state.links = mergeLinks(state.links, module, ids, master.id);
        mergeTags(moduleStore(module), ids, master.id);
        // Merged-away duplicates go to the recycle bin like a delete (MEP-1518).
        retainDeletions(
          recycleDependencies,
          group.slice(1).map((record) => [{ module, record }]),
          operationId,
        );
        bundle.afterWrite?.(recordFor(module, master.id), copy(master), hookContext);
        return copy(resolveRead(module, recordFor(module, master.id), clock(), false));
      },
      (merged) => [{ module, kind: "edit", record: merged, previous, merged: ids }],
      undefined,
      () => ({ deleted: [duplicates], restored: [] }),
    );
    const shown = shownRecord(module, merged);
    return mergeAccess ? mergeAccess.project(module, shown) : shown;
  };
  /** Groups with their links unmasked, for the server's own use; answers go through `shownGroups`. */
  const storedDuplicateGroups = async (
    module: string,
    fields: readonly string[],
  ): Promise<readonly DuplicateGroup[]> => {
    assertWebformCanRead();
    const bundle = bundleFor(module);
    if (bundle.childModule) return [];
    // A hidden field must not be usable as a duplicate-match key (ADR 0017 §4.5).
    const dupAccess = await accessFor();
    for (const field of fields)
      if (dupAccess?.hiddenFields(module).has(field))
        throw new ForbiddenError(undefined, "field_forbidden");
    const groups = duplicateGroups(
      // Converted leads are closed: they cannot be merged, so they are no duplicates either.
      (await matching(module, { viewId: "" }, false)).filter(
        (record) =>
          record.fields.Converted__s !== true && !bundle.mergeRefusal?.(record, hookContext),
      ),
      fields,
      bundle.metadata.fields,
      bundle.managedFields,
    );
    const masked = dupAccess ? [...dupAccess.masksOf(module).keys()] : [];
    if (!masked.length) return copy(groups);
    // Two values can look the same behind a mask. Merging them without asking would lose one.
    const maskedFields = bundle.metadata.fields.filter((field) => masked.includes(field.apiName));
    return copy(
      groups.map((group) => {
        const unlike = maskedFields.filter(
          (field) =>
            new Set(
              group.records.flatMap(({ id }) => {
                const key = fieldValueKey(recordFor(module, id).fields[field.apiName], field);
                return key === null ? [] : [key];
              }),
            ).size > 1,
        );
        return {
          ...group,
          conflictFields: [
            ...new Set([...group.conflictFields, ...unlike.map(({ apiName }) => apiName)]),
          ],
        };
      }),
    );
  };

  /** Links the caller cannot see look restricted; `matching` already dropped hidden fields. */
  const shownGroups = (module: string, groups: readonly DuplicateGroup[]) =>
    groups.map((group) => ({
      ...group,
      records: group.records.map((row) => shownRecord(module, row)),
    }));
  const findDuplicateGroups = async (
    module: string,
    fields: readonly string[],
  ): Promise<readonly DuplicateGroup[]> =>
    shownGroups(module, await storedDuplicateGroups(module, fields));

  const ownerIdOf = (owner: unknown): string | null =>
    typeof owner === "string"
      ? owner
      : isJsonObject(owner) && typeof owner.id === "string"
        ? owner.id
        : null;
  const attachmentLifecycle = fixtureAttachmentLifecycle(hookContext);
  /**
   * The form of a conversion starts with what its reader sees of the lead. A mask that comes back
   * is left out, so the new record takes the value of the lead and a reused one keeps its own.
   */
  const withoutShownMasks = (input: ConvertLeadInput): ConvertLeadInput => {
    const leadMasks = reader?.shownMasks("Leads");
    if (!reader) return input;
    const copies = conversionCopies(
      "Leads",
      (module) => bundleFor(module).metadata.fields,
      bundleFor("Leads").conversionMapping,
    );
    const cleaned = <T extends ConvertLeadInput["account"] | ConvertLeadInput["deal"]>(
      module: string,
      target: T,
    ): T => {
      if (!target) return target;
      const masks = new Map(reader?.shownMasks(module));
      for (const copy of copies) {
        const mask = copy.module === module && leadMasks?.get(copy.from);
        if (mask) masks.set(copy.to, mask);
      }
      if (!masks.size) return target;
      const without = (values: RecordInput) =>
        Object.fromEntries(
          Object.entries(values).filter(([name, value]) => {
            const mask = masks.get(name);
            return !mask || !looksMasked(mask.type, value);
          }),
        );
      return "reuseId" in target
        ? { ...target, ...(target.update ? { update: without(target.update) } : {}) }
        : { ...target, create: without(target.create) };
    };
    return {
      ...input,
      ...(input.account ? { account: cleaned("Accounts", input.account) } : {}),
      ...(input.contact ? { contact: cleaned("Contacts", input.contact) } : {}),
      ...(input.deal ? { deal: cleaned("Deals", input.deal) } : {}),
    };
  };
  /** Restores masked links inside the account/contact/deal values of a conversion. */
  const convertLead = async (leadId: string, given: ConvertLeadInput) => {
    assertWebformCanMutate();
    if (isCadenceActor || isJourneyActor)
      throw new ForbiddenError(
        isJourneyActor
          ? "Journey actor cannot convert leads"
          : "Cadence actor cannot convert leads",
        "permission_denied",
      );
    assertModuleWritable("Leads");
    const sourceLead = recordFor("Leads", leadId);
    if (options?.access) await accessFor();
    const input = withoutShownMasks(given);
    const assertNotConverted = (lead: RecordData) => {
      if (lead.fields.Converted__s === true)
        throw new ValidationError(
          { Converted__s: [errorText("leadAlreadyConverted", "This lead is already converted.")] },
          errorText("leadAlreadyConverted", "This lead is already converted."),
        );
    };
    const convertAccess = await accessFor();
    if (convertAccess) {
      // ADR 0017 §4.7: tools.convert + RW on the lead + create on created / read on reused targets.
      if (!convertAccess.tool("convert", "Leads"))
        throw new ForbiddenError(undefined, "permission_denied");
      await assertRecordLevel("Leads", [leadId], "edit");
      for (const [targetModule, target] of [
        ["Accounts", input.account],
        ["Contacts", input.contact],
        ["Deals", input.deal],
      ] as const) {
        if (!target) continue;
        if ("reuseId" in target) {
          // Reused targets are modified (links, explicit updates): they must be editable.
          await assertRecordLevel(targetModule, [target.reuseId], "edit");
          await assertHandOver(targetModule, [target.reuseId]);
          const stored = moduleStore(targetModule).records.get(target.reuseId);
          // The notes and files of the lead move there, so another owner would get the lead.
          await assertOwnerFree(
            "Leads",
            [leadId],
            target.update?.Owner ?? stored?.fields.Owner ?? null,
          );
          if (
            target.update &&
            Object.hasOwn(target.update, "Owner") &&
            target.update.Owner !== ownerIdOf(stored?.fields.Owner) &&
            !convertAccess.tool("changeOwner", targetModule)
          )
            throw new ForbiddenError(undefined, "permission_denied");
          if (target.update) {
            if (Object.hasOwn(target.update, "Owner"))
              await assertOwnerFree(targetModule, [target.reuseId], target.update.Owner ?? null);
            convertAccess.assertWrite(targetModule, target.update, stored?.fields);
          }
        } else {
          if (!convertAccess.can(targetModule, "create"))
            throw new ForbiddenError(undefined, "permission_denied");
          if (target.create.Owner !== undefined)
            await assertOwnerFree("Leads", [leadId], target.create.Owner);
          // The typed values only; the lead's mapped values are the server's own.
          convertAccess.assertWrite(targetModule, target.create);
        }
      }
    }
    assertNotConverted(sourceLead);
    if (!input.contact)
      throw new ValidationError({
        contact: [
          errorText("chooseConversionContact", "Choose or create a contact to convert into."),
        ],
      });
    const targets = [
      ["Accounts", input.account, "Converted_Account", "accountId"],
      ["Contacts", input.contact, "Converted_Contact", "contactId"],
      ["Deals", input.deal, "Converted_Deal", "dealId"],
    ] as const;
    const lookup = (module: string, id: string, name?: FieldValue): FieldValue => ({
      module,
      id,
      ...(typeof name === "string" ? { name } : {}),
    });
    /** Explicit input wins over the mapped lead values; links are added by the caller. */
    const explicitInput = (
      module: "Accounts" | "Contacts" | "Deals",
      lead: RecordData,
      target: NonNullable<(typeof targets)[number][1]>,
    ): RecordInput => {
      if ("reuseId" in target) return target.update ?? {};
      const bundle = bundleFor(module);
      const defaults: Record<string, FieldValue> = {};
      const mapping = {
        ...leadConvertMapping[module],
        ...bundleFor("Leads").conversionMapping?.[module],
      };
      const partner = inheritedPartner(lead.fields, bundle.metadata, hookContext);
      for (const [to, from] of Object.entries(mapping)) {
        if (!from) continue;
        if (from === to && (to === PARTNER_FIELD || to === PARTNER_CONTACT_FIELD)) {
          if (partner[to] != null) defaults[to] = partner[to];
          // Under these names an organization can have older fields of its own.
          if (Object.hasOwn(partner, to) || isJsonObject(lead.fields[from])) continue;
        }
        const value = liveLinks("Leads", lead.fields)[from];
        if (value != null && bundle.metadata.fields.some((field) => field.apiName === to))
          defaults[to] = value;
      }
      // Amounts come along unchanged, so their currency does too.
      const currency = recordCurrency(resolveRead("Leads", lead, clock(), false).fields);
      if (currency && currencyBefore(bundle)[CURRENCY_FIELD]) defaults[CURRENCY_FIELD] = currency;
      return { ...defaults, Owner: lead.fields.Owner ?? ctx.userId, ...target.create };
    };
    const convertedFiles = (
      module: string,
      entered: RecordInput,
      lead: RecordData,
      typed: RecordInput | undefined,
      existing?: RecordData,
    ) =>
      withFiles(
        module,
        entered,
        [
          { module: "Leads", fields: lead.fields },
          ...(existing ? [{ module, fields: existing.fields }] : []),
        ],
        existing?.fields,
        undefined,
        new Set(Object.keys(entered).filter((name) => !Object.hasOwn(typed ?? {}, name))),
      );
    const linkFields = (
      module: "Accounts" | "Contacts" | "Deals",
      account: FieldValue | undefined,
      contact: FieldValue | undefined,
    ): Record<string, FieldValue> => ({
      ...(module !== "Accounts" && account ? { Account_Name: account } : {}),
      ...(module === "Deals" && contact ? { Contact_Name: contact } : {}),
    });
    // Validate like create/update before staging anything (async work stays outside atomic).
    for (const [module, target] of targets) {
      if (!target) continue;
      assertModuleWritable(module);
      const bundle = bundleFor(module);
      const stringFields = stringFieldNames(bundle);

      if ("reuseId" in target) {
        const existing = recordFor(module, target.reuseId);
        if (!target.update) continue;
        const entered = normalizeInput(
          concealUnreadable(module, target.update, { fields: existing.fields, mode: "update" }),
          stringFields,
          bundle.metadata.fields,
        );
        await loadUploads(module, entered);
        const normalized = convertedFiles(module, entered, sourceLead, target.update, existing);
        validateInput(
          normalized,
          true,
          relaxRequired(bundle, { ...existing.fields, ...normalized }),
          bundle.managedFields,
          existing.fields,
        );
        validateReferences(module, normalized);
        await validateUsers(module, normalized);
        continue;
      }
      const entered = normalizeInput(
        // Only what the caller typed: links the lead itself holds come along unseen.
        explicitInput(module, sourceLead, { create: concealUnreadable(module, target.create) }),
        stringFields,
        bundle.metadata.fields,
      );
      await loadUploads(module, entered);
      const normalized = convertedFiles(module, entered, sourceLead, target.create);
      const linked = {
        ...linkFields(
          module,
          input.account ? lookup("Accounts", "0") : undefined,
          input.contact ? lookup("Contacts", "0") : undefined,
        ),
        ...normalized,
      };
      validateInput(linked, false, relaxRequired(bundle, linked), bundle.managedFields);
      validateReferences(module, normalized);
      await validateUsers(module, normalized);
    }
    // The approval lock covers the converted lead and every reused record (MEP-1518). Converting
    // ends the lead, so it needs the delete lock: an approver may edit it, not convert it.
    await assertUnlocked("Leads", [leadId], "delete");
    const linkWriter = await accessFor();
    /** A reused record's link field the caller may not write is left as it is. */
    const mayLink = (module: string, name: string) =>
      !linkWriter?.hiddenFields(module).has(name) && !linkWriter?.readOnlyFields(module).has(name);
    for (const [module, target] of targets)
      if (target && "reuseId" in target) await assertUnlocked(module, [target.reuseId], "update");
    let observed: ObservedWrite[] = [];
    return observedAtomic(
      { module: "Leads", recordId: leadId, kind: "record_converted", mechanism: "convert" },
      () => {
        observed = [];
        const lead = recordFor("Leads", leadId);
        // Checked again without yielding: of two parallel requests only one gets past this.
        assertNotConverted(lead);
        assertWritable("Leads", lead, "convert");
        const stamp = clock().toISOString();
        const created = lead.fields.Created_Time;
        const conversionDays =
          typeof created === "string"
            ? Math.max(0, calendarDays(created, stamp, orgTimeZone))
            : null;
        const refs: Record<string, FieldValue> = {};
        const ids: Record<string, string | null> = {};
        let account: FieldValue | undefined;
        let contact: FieldValue | undefined;
        for (const [module, target, leadField, resultKey] of targets) {
          ids[resultKey] = null;
          if (!target) continue;
          const bundle = bundleFor(module);
          const moduleState = moduleStore(module);
          const links = linkFields(module, account, contact);
          let record: RecordData;
          if ("reuseId" in target) {
            const existing = recordFor(module, target.reuseId);
            // A reused contact keeps an account it already has.
            const newLinks = Object.fromEntries(
              Object.entries(links).filter(
                ([name]) => existing.fields[name] == null && mayLink(module, name),
              ),
            );
            const normalized = convertedFiles(
              module,
              normalizeInput(
                { ...newLinks, ...explicitInput(module, lead, target) },
                stringFieldNames(bundle),
                bundle.metadata.fields,
              ),
              lead,
              target.update,
              existing,
            );
            assertWritable(module, existing, "update", normalized);
            const fields: Record<string, FieldValue> = {
              ...copy(existing.fields),
              ...normalized,
              Modified_By: ctx.userId,
              ...editTimes(bundle, existing, stamp),
            };
            settleCurrency(bundle, fields, existing.fields);
            settleChoices(module, fields, existing.fields, normalized);
            bundle.applyRules?.(fields, normalized, copy(existing.fields), hookContext);
            fields[bundle.displayNameField] = bundle.fullName(fields);
            if (sameValue(fields, existing.fields)) record = existing;
            else {
              settleCheckboxes(bundle, fields);
              assertUniqueOverrides(
                bundle.metadata.fields,
                moduleState.records,
                new Map([[existing.id, fields]]),
              );
              record = { id: existing.id, fields };
              assertRules(module, record, existing);
              bundle.afterWrite?.(record, copy(existing), hookContext);
              moduleState.records.set(record.id, record);
              observed.push({ module, kind: "edit", record, previous: copy(existing) });
            }
          } else {
            const normalized = convertedFiles(
              module,
              normalizeInput(
                { ...links, ...explicitInput(module, lead, target) },
                stringFieldNames(bundle),
                bundle.metadata.fields,
              ),
              lead,
              target.create,
            );
            record = insertRecord(module, normalized);
            if (module === "Deals" && conversionDays !== null) {
              // The deal remembers how long its lead took (its sales summary adds it up).
              record = {
                ...record,
                fields: { ...record.fields, Lead_Conversion_Time: conversionDays },
              };
              moduleState.records.set(record.id, record);
            }
            const raw = moduleState.records.get(record.id) ?? record;
            observed.push({ module, kind: "create", record: raw, previous: undefined });
          }
          ids[resultKey] = record.id;
          const ref = lookup(module, record.id, record.fields[bundle.displayNameField]);
          refs[leadField] = ref;
          if (module === "Accounts") account = ref;
          if (module === "Contacts") contact = ref;
        }
        if (ids.dealId && ids.contactId && input.contactRole)
          insertRecord("Contact_Roles", {
            Deal: lookup("Deals", ids.dealId),
            Contact: lookup("Contacts", ids.contactId),
            Contact_Role: input.contactRole,
          });
        transferLeadRelations(
          leadId,
          {
            account: ids.accountId ?? null,
            contact: ids.contactId as string,
            deal: ids.dealId ?? null,
          },
          hookContext,
        );
        state.links = convertLinks(state.links, leadId, [
          { module: "Accounts", id: ids.accountId ?? null },
          { module: "Contacts", id: ids.contactId ?? null },
          { module: "Deals", id: ids.dealId ?? null },
        ]);
        const convertedLead = {
          id: leadId,
          fields: {
            ...copy(lead.fields),
            ...refs,
            Converted__s: true,
            Converted_Date_Time: stamp,
            ...(conversionDays === null ? {} : { Lead_Conversion_Time: conversionDays }),
            Modified_By: ctx.userId,
            ...editTimes(bundleFor("Leads"), lead, stamp),
          },
        };
        moduleStore("Leads").records.set(leadId, convertedLead);
        observed.unshift({
          module: "Leads",
          kind: "edit",
          record: convertedLead,
          previous: copy(lead),
          conversion: targets.flatMap(([module, , , resultKey]) => {
            const id = ids[resultKey];
            return id ? [{ module, id }] : [];
          }),
        });
        return {
          accountId: ids.accountId ?? null,
          contactId: ids.contactId ?? null,
          dealId: ids.dealId ?? null,
        };
      },
      () =>
        observed.map((write) => ({
          ...write,
          record: copy(resolveRead(write.module, write.record, clock(), false)),
        })),
    );
  };
  const conversionsOf = (source: string): readonly ConversionTarget[] =>
    (Object.hasOwn(DOCUMENT_CONVERSIONS, source)
      ? Object.keys(DOCUMENT_CONVERSIONS[source as ConvertibleModule])
      : []) as ConversionTarget[];
  /** Live documents made from this one. A deleted one no longer counts, so it can be made again. */
  const convertedTo = (source: ConvertibleModule, id: string): readonly ConversionTarget[] => {
    const { module, field } = CONVERTED_BY[source];
    for (const record of state.modules.get(module)?.records.values() ?? []) {
      const link = record.fields[field];
      if (isJsonObject(link) && link.id === id) return [module];
    }
    return [];
  };
  const copyRestrictions = async (): Promise<FieldRestrictions> => {
    if (options?.fieldRestrictions) return options.fieldRestrictions();
    const snapshot = await options?.access?.();
    if (!snapshot) return { masked: undefined, hidden: [] };
    const { profileId, profileKind, fieldAccess, masking } = snapshot;
    const fields = profileKind === "administrator" ? [] : [...fieldAccess];
    return {
      masked: masking?.fields,
      hidden: fields.flatMap(([module, own]) =>
        [...own].flatMap(([field, mode]) =>
          mode === "hidden" ? [{ module, field, profileId }] : [],
        ),
      ),
    };
  };
  /**
   * Adds the values of the organization's own fields that both documents have, and answers their
   * names. What the new document does not accept, such as an option only the source offers or a
   * link to a deleted record, stays empty there.
   */
  const copyOwnValues = (
    source: ConvertibleModule,
    target: ConversionTarget,
    fields: RecordData["fields"],
    input: Record<string, FieldValue>,
    keeps: (from: string, to: string) => boolean,
    refused: ReadonlySet<string>,
  ): ReadonlySet<string> => {
    const { metadata } = bundleFor(target);
    const live = liveLinks(source, fields);
    const copied = new Set<string>();
    for (const field of sharedOwnFields(bundleFor(source).metadata.fields, metadata.fields)) {
      const name = field.apiName;
      if (refused.has(name)) continue;
      if (!keeps(name, name)) continue;
      const stored = live[name];
      const value =
        Array.isArray(stored) && field.picklist
          ? stored.filter((item) => field.picklist?.some((option) => option.storedValue === item))
          : stored;
      if (value == null) continue;
      try {
        validateInput({ [name]: value }, true, [field], new Set());
        validateReferences(target, { [name]: value });
      } catch (error) {
        if (!(error instanceof ValidationError)) throw error;
        continue;
      }
      input[name] = copy(value);
      copied.add(name);
    }
    return copied;
  };
  /**
   * The ones among `names` that caused a refusal of the new document: those that the broken rules
   * read, or the named ones and those that the named ones depend on.
   */
  const blamed = (
    target: ConversionTarget,
    error: ValidationError,
    names: ReadonlySet<string>,
    /** More fields behind the refusal than the rules read. */
    behind: Iterable<string> = [],
  ): readonly string[] => {
    const named = Object.keys(error.fieldErrors);
    const { fieldDependencies = [] } = bundleFor(target).metadata;
    const causes = readByRules.get(error) ?? [
      ...named,
      ...fieldDependencies.flatMap(({ parent, child }) => (named.includes(child) ? [parent] : [])),
    ];
    return [...causes, ...behind].filter((name) => names.has(name));
  };
  /**
   * One atomic write that returns the new id; the source is not changed (ADR 0022 §3). Whether the
   * source was converted before is checked inside the write, so two at once give one document.
   */
  const convertDocument = async (
    source: ConvertibleModule,
    id: string,
    target: ConversionTarget,
  ): Promise<string> => {
    assertWebformCanMutate();
    if (isCadenceActor || isJourneyActor)
      throw new ForbiddenError("This actor cannot convert records.", "permission_denied");
    if (!conversionsOf(source).includes(target))
      throw new ValidationError({
        target: [errorText("conversionTarget", "This record cannot be converted to that module.")],
      });
    const conversion = DOCUMENT_CONVERSIONS[source][target] as DocumentConversion;
    assertModuleWritable(target);
    const acc = await accessFor();
    if (acc && !acc.can(target, "create")) throw new ForbiddenError(undefined, "permission_denied");
    await assertRecordLevel(source, [id], "read");
    const { masked, hidden } = await copyRestrictions();
    const restrictions = {
      masked,
      // Who may not see an address sees none of its parts.
      hidden: hidden.flatMap((row) => [
        row,
        ...addressFields(row.module, row.field).map((field) => ({ ...row, field })),
      ]),
    };
    const absent = reader?.absentFields(source);
    const absentThere = reader?.absentFields(target);
    /** Whether nobody may read the value better in the new document, whoever converts. */
    const keeps = (from: string, to: string) =>
      copyKeeps(restrictions, [source, from], [target, to]) &&
      // The way out that is used can withhold more than the settings of the profiles.
      (!absent?.has(from) || absentThere?.has(to) === true);
    const { metadata, displayNameField } = bundleFor(target);
    const needed = new Set([
      ...[...INDISPENSABLE_DOCUMENT_FIELDS, displayNameField],
      ...metadata.fields.flatMap(({ apiName, required }) => (required ? [apiName] : [])),
    ]);
    let rows: readonly unknown[] = [];
    const refused = new Set<string>();
    let copied: ReadonlySet<string> = new Set();
    let withheld = new Set<string>();
    const make = () =>
      observedAtomic(
        { module: target, mechanism: conversion.mechanism },
        () => {
          // Read here: a write that was waiting before this one may have changed the source.
          const { fields } = recordFor(source, id);
          if (convertedTo(source, id).length)
            throw new ConflictError(
              errorText("alreadyConverted", "This record has already been converted."),
            );
          const input: Record<string, FieldValue> = {};
          withheld = new Set();
          for (const [from, to] of [
            ...COPIED_DOCUMENT_FIELDS.map((name) => [name, name] as const),
            ...Object.entries(conversion.fields),
          ]) {
            if (fields[from] == null) continue;
            if (needed.has(to) || keeps(from, to)) input[to] = copy(fields[from]);
            else withheld.add(to);
          }
          copied = copyOwnValues(source, target, fields, input, keeps, refused);
          input.Header_Tax_Rates = headerTaxRates(fields).map((tax) => ({ ...tax }));
          input.Status = "Created";
          if (conversion.link)
            input[conversion.link] = {
              module: source,
              id,
              name: String(fields[bundleFor(source).displayNameField] ?? ""),
            };
          if (target === "Invoices") input.Invoice_Date = zonedDay(clock(), timeZone);
          rows = Array.isArray(fields[conversion.items[0]])
            ? (fields[conversion.items[0]] as readonly unknown[])
            : [];
          // Rows drop their ids and every computed value; the rules recompute them.
          input[conversion.items[1]] = rows.map((row) => {
            const { id: _id, ...rest } = row as Record<string, FieldValue>;
            return copy(rest);
          });
          validateReferences(target, input);
          return insertRecord(target, input, undefined, rows, [], copied);
        },
        (record) => [{ module: target, kind: "create", record, previous: undefined }],
        // The copied lines were checked on the source; like before, no approval request follows.
        { allowEmptyLines: true },
      );
    // The values that come along must not stop the conversion, and neither must who may read what.
    // A refusal first brings back the standard values it concerns, and starts over with them. One
    // that concerns none leaves out the own values that caused it. If that is no way out, all that
    // is held back returns. Each round brings a value back or leaves one more out, so it ends, and
    // only a document that holds nothing back is refused: as it was the first time in that state.
    let first: unknown;
    for (;;)
      try {
        return (await make()).id;
      } catch (error) {
        first ??= error;
        if (!(error instanceof ValidationError)) throw first;
        const missed = blamed(target, error, withheld, clearedBy.get(error));
        const names = missed.length ? [] : blamed(target, error, copied);
        for (const name of names) refused.add(name);
        if (names.length) continue;
        if (!withheld.size) throw first;
        for (const name of missed.length ? missed : withheld) needed.add(name);
        refused.clear();
        first = undefined;
      }
  };
  /**
   * Decides about a registered deal in one write (ADR 0047): a rejection, or the deal of the
   * partner with a new or existing account. Who may decide is checked by the caller, which acts
   * for the organization; what it saw has to be what is decided about.
   */
  const decideRegistration = async (
    id: string,
    verdict: RegistrationVerdict,
  ): Promise<{ dealId: string | null }> => {
    if (!options?.system) throw new ForbiddenError(undefined, "permission_denied");
    assertModuleWritable(DEAL_REGISTRATIONS);
    const placeholder = { module: "Accounts", id: "0" };
    const prepared = async (module: string, input: RecordInput, linked: RecordInput = {}) => {
      assertModuleWritable(module);
      const bundle = bundleFor(module);
      const normalized = normalizeInput(input, stringFieldNames(bundle), bundle.metadata.fields);
      const whole = { ...linked, ...normalized };
      validateInput(whole, false, relaxRequired(bundle, whole), bundle.managedFields);
      validateReferences(module, normalized);
      await validateUsers(module, normalized);
      return normalized;
    };
    const approved = "deal" in verdict;
    const stage = bundleFor("Deals")
      .metadata.fields.find((field) => field.apiName === "Stage")
      ?.picklist?.find((option) => option.stage?.category === "Open")?.storedValue;
    const deal = approved
      ? await prepared(
          "Deals",
          { ...verdict.deal, ...(stage ? { Stage: stage } : {}) },
          { Account_Name: placeholder },
        )
      : null;
    const account =
      approved && "create" in verdict.account
        ? await prepared("Accounts", verdict.account.create)
        : null;
    await assertUnlocked(DEAL_REGISTRATIONS, [id], "update");
    let observed: ObservedWrite[] = [];
    return observedAtomic(
      { module: DEAL_REGISTRATIONS, recordId: id, mechanism: "registration" },
      () => {
        observed = [];
        const before = recordFor(DEAL_REGISTRATIONS, id);
        if (before.fields.Status !== REGISTRATION_STATUSES[0])
          throw new ConflictError(
            errorText("registrationDecided", "A decided deal registration can no longer change."),
          );
        if (String(before.fields.Modified_Time ?? "") !== verdict.seen)
          throw new ConflictError(
            errorText(
              "registrationChanged",
              "This deal registration has changed. Look at it again before you decide.",
            ),
          );
        assertWritable(DEAL_REGISTRATIONS, before, "update", {});
        // An amount means nothing without its currency.
        const currency = recordCurrency(
          resolveRead(DEAL_REGISTRATIONS, before, clock(), false).fields,
        );
        const inherited = (module: string): Record<string, FieldValue> => {
          const bundle = bundleFor(module);
          return copy({
            ...inheritedPartner(before.fields, bundle.metadata, hookContext),
            ...(currency && currencyBefore(bundle)[CURRENCY_FIELD]
              ? { [CURRENCY_FIELD]: currency }
              : {}),
          });
        };
        const insert = (module: string, input: RecordInput) => {
          const { id: made } = insertRecord(module, input as Record<string, FieldValue>);
          const record = recordFor(module, made);
          observed.push({ module, kind: "create", record, previous: undefined });
          const name = record.fields[bundleFor(module).displayNameField];
          return { module, id: made, ...(typeof name === "string" ? { name } : {}) };
        };
        let accountRef: FieldValue = null;
        let dealRef: ReturnType<typeof insert> | null = null;
        if (approved && deal) {
          if ("create" in verdict.account)
            accountRef = insert("Accounts", { ...account, ...inherited("Accounts") });
          else {
            const found = recordFor("Accounts", verdict.account.id);
            accountRef = {
              module: "Accounts",
              id: found.id,
              name: String(found.fields.Account_Name ?? ""),
            };
          }
          dealRef = insert("Deals", {
            ...deal,
            ...inherited("Deals"),
            Account_Name: accountRef,
          });
        }
        const stamp = clock().toISOString();
        const record: RecordData = {
          id,
          fields: {
            ...copy(before.fields),
            Status: approved ? "Approved" : "Rejected",
            Reject_Reason: approved ? null : verdict.reason,
            Review_Comment: verdict.comment || null,
            Reviewed_By: ctx.userId,
            Reviewed_Time: stamp,
            Registered_Account: accountRef,
            Registered_Deal: dealRef,
            Modified_By: ctx.userId,
            ...editTimes(bundleFor(DEAL_REGISTRATIONS), before, stamp),
          },
        };
        moduleStore(DEAL_REGISTRATIONS).records.set(id, record);
        observed.push({
          module: DEAL_REGISTRATIONS,
          kind: "edit",
          record,
          previous: copy(before),
        });
        return { dealId: dealRef?.id ?? null };
      },
      () =>
        observed.map((write) => ({
          ...write,
          record: copy(resolveRead(write.module, write.record, clock(), false)),
        })),
    );
  };
  const submissionPayload = (options?: RecordWriteOptions) =>
    options?.webformSubmission ? { payload: { webform: options.webformSubmission.formName } } : {};
  const portalDenied = () =>
    new ForbiddenError("Portal actor cannot perform this operation", "permission_denied");
  /** `A`: the linked Contact's current Account, read from the live row. */
  const portalContactAccount = (): string | null => {
    const contact =
      portalActor && state.modules.get("Contacts")?.records.get(portalActor.contactId);
    const account = contact?.fields.Account_Name;
    return isJsonObject(account) && typeof account.id === "string" ? account.id : null;
  };
  /** Case create (ADR 0019a §4.3): projected `edit` keys plus server-set relationship. */
  const assertPortalFields = (
    module: string,
    input: RecordInput,
    server: readonly string[] = [],
  ) => {
    const allowed = new Set([...(portalActor?.editableFields[module] ?? []), ...server]);
    for (const key of Object.keys(input))
      if (!allowed.has(key))
        throw new ForbiddenError(`Portal actor cannot write field '${key}'`, "field_forbidden");
  };
  /** The company of the signed-in partner contact, read from the live rows (ADR 0047). */
  const partnerCompany = (): string => {
    const company =
      portalActor?.contactModule === PARTNER_CONTACTS
        ? partnerCompanyOf(
            (name, id) => state.modules.get(name)?.records.get(id),
            portalActor.contactId,
          )
        : null;
    if (!company) throw new NotFoundError(errorText("recordNotFound", "Record not found."));
    return company;
  };
  /** A partner registers a deal for its own company and in its own name, nothing else. */
  const portalRegistrationInput = (module: string, input: RecordInput): RecordInput => {
    if (!portalActor || module !== DEAL_REGISTRATIONS) throw portalDenied();
    const company = partnerCompany();
    assertPortalFields(module, input, ["Owner"]);
    return {
      ...input,
      [PARTNER_FIELD]: { module: PARTNER_COMPANIES, id: company },
      [PARTNER_CONTACT_FIELD]: { module: PARTNER_CONTACTS, id: portalActor.contactId },
    };
  };
  const portalCreateInput = (module: string, input: RecordInput): RecordInput =>
    portalActor?.contactModule === PARTNER_CONTACTS
      ? portalRegistrationInput(module, input)
      : portalCaseInput(module, input);
  /** Of its company's records a partner edits all but the contacts, of which only its own. */
  const assertPartnerEdit = (module: string, id: string, input: RecordInput) => {
    const record = state.modules.get(module)?.records.get(id);
    if (
      !record ||
      !ownedByPartner(module, record, partnerCompany()) ||
      (module === PARTNER_CONTACTS && id !== portalActor?.contactId)
    )
      throw new NotFoundError(errorText("recordNotFound", "Record not found."));
    assertPortalFields(module, input);
  };
  const portalCaseInput = (module: string, input: RecordInput): RecordInput => {
    if (!portalActor || module !== "Cases") throw portalDenied();
    if (!state.modules.get("Contacts")?.records.has(portalActor.contactId))
      throw new NotFoundError(errorText("recordNotFound", "Record not found."));
    assertPortalFields(module, input, ["Owner"]);
    const account = portalContactAccount();
    return {
      ...PORTAL_CASE_START,
      ...input,
      Related_To: { module: "Contacts", id: portalActor.contactId },
      Account_Name: account ? { module: "Accounts", id: account } : null,
    };
  };
  const assertPortalEdit = (module: string, id: string, input: RecordInput) => {
    if (portalActor?.contactModule === PARTNER_CONTACTS)
      return assertPartnerEdit(module, id, input);
    if (!portalActor || module !== "Contacts" || id !== portalActor.contactId) throw portalDenied();
    assertPortalFields(module, input);
  };
  const portalSelect = (query: PortalSelectQuery): PortalSelectResult => {
    if (!portalActor) throw portalDenied();
    if (!portalReadable(query.module, portalActor.contactModule))
      throw new NotFoundError("Not found.");
    const fieldsOf = (module: string) =>
      new Map(bundleFor(module).metadata.fields.map((field) => [field.apiName, field]));
    const projected = fieldsOf(query.module);
    if (query.filters)
      validateCriteria(
        query.filters,
        new Map([...projected].filter(([name]) => query.columns.includes(name))),
      );
    const runtime = { userId: ctx.userId, now: clock(), timeZone, fiscalYear };
    return copy(
      evaluatePortalSelect(
        {
          rows: (module) => state.modules.get(module)?.records.values() ?? [],
          get: (module, id) =>
            registered(module) ? state.modules.get(module)?.records.get(id) : undefined,
          displayName: (module, record) => {
            const name = record.fields[bundleFor(module).displayNameField];
            return typeof name === "string" ? name : "";
          },
          fields: fieldsOf,
          matches: (record, criteria, fields) => matches(record, criteria, runtime, fields),
          sort: (records, sort, fields) => sortRecords(records, sort, fields),
        },
        portalActor.contactId,
        query,
        portalActor.contactModule,
      ),
    );
  };
  /** Whoever fills in the lines of a document may ask what goes into them. */
  const assertMayFillLines = async (module: string) => {
    assertWebformCanRead();
    assertModuleWritable(module);
    if (!isCpqModule(module))
      throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
    const acc = await accessFor();
    if (acc && !acc.can(module, "create") && !acc.can(module, "edit"))
      throw new ForbiddenError(undefined, "permission_denied");
  };
  const service: FixtureRecordService = {
    atomically,
    markUnit,
    othersWait: () => state.othersWait,
    storeWithUnit(work, undo) {
      if (!state.persistence || !state.inUnit) return false;
      state.alsoInCommit(work, undo);
      return true;
    },
    async unitStored(key) {
      return state.unitMarks.has(key);
    },
    convertLead,
    convertQuoteToInvoice: (id) => convertDocument("Quotes", id, "Invoices"),
    convertDocument,
    decideRegistration,
    async conversionTargets(source, id) {
      assertWebformCanRead();
      const acc = await accessFor();
      await assertRecordLevel(source, [id], "read");
      recordFor(source, id);
      return conversionsOf(source).filter(
        (target) => acc?.can(target, "create") !== false && !convertedTo(source, id).length,
      );
    },
    async previewLines(module, { id, cloneFrom, input }) {
      assertWebformCanMutate();
      assertModuleWritable(module);
      if (!isCpqModule(module))
        throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
      const bundle = bundleFor(module);
      const acc = await accessFor();
      if (id !== undefined) await assertRecordLevel(module, [id], "edit");
      else if (acc && !acc.can(module, "create"))
        throw new ForbiddenError(undefined, "permission_denied");
      if (cloneFrom !== undefined) await assertRecordLevel(module, [cloneFrom], "read");
      const stored = id === undefined ? undefined : recordFor(module, id).fields;
      acc?.assertWrite(module, input, stored);
      const source = id ?? cloneFrom;
      const shown =
        source === undefined
          ? concealUnreadable(module, input)
          : restoreRefs(
              module,
              concealUnreadable(module, input, {
                fields: recordFor(module, source).fields,
                mode: id === undefined ? "clone" : "update",
              }),
              source,
              id === undefined ? "clone" : "update",
            ).input;
      const fields = {
        ...copy(stored ?? {}),
        ...dropIgnored(
          bundle,
          normalizeInput(shown, stringFieldNames(bundle), bundle.metadata.fields),
        ),
      };
      validateReferences(module, fields);
      // Prices depend on the lines, not on the discount of a document that is still being filled in.
      for (const name of ["Discount", "Discount_Percentage", "Adjustment"]) fields[name] = null;
      let configured: Configured | undefined;
      const hooks = {
        ...hookContext,
        configured: (result: Configured) => {
          configured = result;
        },
      };
      bundle.applyRules?.(fields, input, stored && copy(stored), hooks, {
        allowEmptyLines: true,
        ...(cloneFrom === undefined ? {} : { cloneFrom }),
      });
      return {
        lines: copy(fields[LINES_FIELD[module]]) as unknown as LineItemTotals[],
        from: configured?.from ?? [],
        rules: [...state.cpqRules.values()].some((rule) => rule.active && rule.module === module),
        changes: configured?.problems.length ? [] : (configured?.changes ?? []),
        // Somebody who may not see products is not told about others.
        suggestions:
          configured?.problems.length || acc?.can("Products", "view") === false
            ? []
            : (configured?.suggestions ?? []),
      };
    },
    async guidedFlows(module) {
      await assertMayFillLines(module);
      const flows = activeCpqRules(state.cpqRules, "guided", module);
      return flows.map(({ id, name, description, questions }) =>
        copy({ id, name, description, questions }),
      );
    },
    async guidedProducts(module, flowId, answers) {
      await assertMayFillLines(module);
      const flow = activeCpqRules(state.cpqRules, "guided", module).find(({ id }) => id === flowId);
      if (!flow) throw new NotFoundError(errorText("cpqMissing", "This rule no longer exists."));
      return guidedProducts(
        flow,
        answers,
        service,
        async (name) => (await service.getModule(name)).fields,
      );
    },
    async priceBooksOf(productId) {
      assertWebformCanRead();
      const acc = await accessFor();
      await assertRecordLevel("Products", [productId], "read");
      const price = recordFor("Products", productId).fields.Unit_Price;
      const priceHidden = acc?.hiddenFields("Products").has("Unit_Price") === true;
      const listPrice = typeof price === "number" && !priceHidden ? price : null;
      // A price that needs a hidden value is not told, so such a reader has no books to choose.
      const hidden = acc?.hiddenFields("Price_Books");
      const books = [...(state.modules.get("Price_Books")?.records.values() ?? [])]
        .filter(({ id, fields }) => {
          const only = linkedIds(state.links, "Price_Books", id, "Products");
          return (
            fields.Active === true &&
            !priceHidden &&
            !hidden?.has("Pricing_Model") &&
            !hidden?.has("Pricing_Details") &&
            (!only.length || only.includes(productId)) &&
            acc?.visible("Price_Books", fields) !== false
          );
        })
        .map(({ id, fields }) => ({
          id,
          name: String(fields.Price_Book_Name ?? ""),
          Pricing_Model: fields.Pricing_Model as string | null,
          Pricing_Details: (fields.Pricing_Details ??
            []) as unknown as ProductPriceBooks["books"][number]["Pricing_Details"],
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      return copy({ listPrice, books });
    },
    async listTaxes() {
      assertWebformCanRead();
      return copy(taxList());
    },
    async saveTaxes(input) {
      assertWebformCanMutate();
      const acc = await accessFor();
      if (acc ? !acc.admin("manageCurrencies") : ctx.role !== "admin" && !options?.system)
        throw new ForbiddenError(undefined, "permission_denied");
      return state.transact(() => {
        const next = checkedTaxes(input);
        const names = new Set(next.map((tax) => tax.name));
        const used = taxList().find(
          ({ name }) =>
            !names.has(name) &&
            [...(state.modules.get("Products")?.records.values() ?? [])].some(
              ({ fields }) =>
                Array.isArray(fields.Tax) && (fields.Tax as readonly unknown[]).includes(name),
            ),
        );
        if (used)
          throw new ValidationError({
            taxes: [
              errorText("taxInUse", `${used.name} is used by products. Remove it there first.`, {
                tax: used.name,
              }),
            ],
          });
        state.taxes = new Map([["list", next]]);
        return copy(next);
      });
    },
    territories: territoryRecords,
    dealTeams,
    locking: {
      setup: (module) => recordLocking.setup(module),
      configure: (module, input) => recordLocking.configure(module, input),
      remove: (module) => recordLocking.remove(module),
      info: (module, id) => recordLocking.info(module, id),
      lock: (module, id, reason) => recordLocking.lock(module, id, reason),
      unlock: (module, id) => recordLocking.unlock(module, id),
      assertAllowed: (module, id, action) => recordLocking.assertAllowed(module, id, action),
    },
    sharing: {
      info(module, id) {
        assertWebformCanRead();
        return sharing.info(module, id);
      },
      save(module, id, input) {
        assertWebformCanMutate();
        return sharing.save(module, id, input);
      },
      revoke(module, id) {
        assertWebformCanMutate();
        return sharing.revoke(module, id);
      },
      leave(userId) {
        assertWebformCanMutate();
        return sharing.leave(userId);
      },
    },
    async bookingSettings() {
      assertWebformCanRead();
      const { timeZone, hours, holidays, businessAddress } = await readBookingCalendar(clock());
      return copy({
        preferences: bookingPreferences(),
        timeZone,
        hours,
        holidays,
        businessAddress,
      });
    },
    async saveBookingPreferences(input) {
      assertWebformCanMutate();
      const acc = await accessFor();
      if (acc ? !acc.admin("moduleCustomization") : ctx.role !== "admin" && !options?.system)
        throw new ForbiddenError(undefined, "permission_denied");
      const next: BookingPreferences = checkedBookingPreferences(input);
      return state.transact(() => {
        state.booking = new Map([["preferences", next]]);
        return copy(next);
      });
    },
    async bookingTimes(serviceId, { from, to, exceptId }) {
      assertWebformCanRead();
      const range = { start: Date.parse(from), end: Date.parse(to) };
      if (!(range.end > range.start && range.end - range.start <= 31 * 86_400_000))
        throw new ValidationError({
          from: [errorText("range31Days", "Choose a range of at most 31 days.")],
        });
      assertModuleView(await accessFor(), SERVICES);
      const service = recordFor(SERVICES, serviceId).fields;
      await assertRecordLevel(SERVICES, [serviceId], "read");
      const calendar = await readBookingCalendar(new Date(range.start));
      const members = options?.listMemberIds && (await options.listMemberIds());
      const appointments = moduleStore(APPOINTMENTS).records;
      return bookingSlots(
        {
          ...service,
          Members: memberIdsOf(service.Members).filter((id) => !members || members.includes(id)),
        },
        range,
        calendar,
        (memberId) => memberAppointments(appointments, memberId, exceptId),
      );
    },
    async pendingAppointments(serviceId, from) {
      assertWebformCanRead();
      const start = Date.parse(from);
      if (!Number.isFinite(start))
        throw new ValidationError({ from: [errorText("enterValidTime", "Enter a valid time.")] });
      assertModuleView(await accessFor(), SERVICES);
      recordFor(SERVICES, serviceId);
      await assertRecordLevel(SERVICES, [serviceId], "edit");
      return [...moduleStore(APPOINTMENTS).records.values()]
        .filter(
          ({ fields }) =>
            referenceId(fields.Service_Name) === serviceId &&
            Date.parse(String(fields.Appointment_Start_Time)) >= start &&
            appointmentStatus(fields, clock(), bookingPreferences()) === "Scheduled",
        )
        .map(({ id }) => id);
    },
    portalSelect,
    attachmentLifecycle: {
      ...attachmentLifecycle,
      publish(id, data) {
        return atomic(
          { module: "Attachments", recordId: id, mechanism: "attachment_publish" },
          () => attachmentLifecycle.publish(id, data),
        );
      },
      acknowledgeCleanup(id) {
        return atomic(
          { module: "Attachments", recordId: id, mechanism: "attachment_cleanup" },
          () => attachmentLifecycle.acknowledgeCleanup(id),
        );
      },
    },
    // Tagging a record is a record write (ADR 0017 §7.3): invisible → 404, read-only → 403.
    tags: {
      ...tags,
      async createTags(module, inputs) {
        assertWebformCanMutate();
        return tags.createTags(module, inputs);
      },
      async addTags(module, recordId, ids) {
        assertWebformCanMutate();
        recordFor(module, recordId);
        await assertRecordLevel(module, [recordId], "edit");
        await assertTagsWritable(module);
        return tags.addTags(module, recordId, ids);
      },
      async removeTags(module, recordId, ids) {
        assertWebformCanMutate();
        recordFor(module, recordId);
        await assertRecordLevel(module, [recordId], "edit");
        await assertTagsWritable(module);
        return tags.removeTags(module, recordId, ids);
      },
      async listRecordTags(module, recordId) {
        assertWebformCanRead();
        recordFor(module, recordId);
        await assertRecordLevel(module, [recordId], "read");
        if ((await accessFor())?.hiddenFields(module).has("Tag")) return [];
        return tags.listRecordTags(module, recordId);
      },
      async countTagRecords(module, tagId) {
        assertWebformCanRead();
        const acc = await accessFor();
        if (acc && !acc.canView(module)) throw new ForbiddenError(undefined, "permission_denied");
        if (acc?.hiddenFields(module).has("Tag")) {
          // Confirm the module and tag exist before reporting zero for a hidden field.
          await tags.countTagRecords(module, tagId, () => false);
          return 0;
        }
        return tags.countTagRecords(module, tagId, (record) => {
          if (acc && !acc.visible(module, record.fields)) return false;
          if (module === "Notes" && !noteParentVisible(record.fields)) return false;
          if (module === "Attachments" && record.fields.$state !== "ready") return false;
          if (options?.canReadRecord?.(module, record.id) === false) return false;
          return true;
        });
      },
    },
    links: {
      async list(...input) {
        assertWebformCanRead();
        return linkedListOf(input[2]) ? linkedLists.list(...input) : links.list(...input);
      },
      async add(...input) {
        assertWebformCanMutate();
        return linkedListOf(input[2]) ? linkedLists.add(...input) : links.add(...input);
      },
      async remove(...input) {
        assertWebformCanMutate();
        return linkedListOf(input[2]) ? linkedLists.remove(...input) : links.remove(...input);
      },
      async connections(...input) {
        assertWebformCanRead();
        return links.connections(...input);
      },
      async connect(...input) {
        assertWebformCanMutate();
        return links.connect(...input);
      },
      async disconnect(...input) {
        assertWebformCanMutate();
        return links.disconnect(...input);
      },
    },
    recycleBin: {
      list(query) {
        assertWebformCanRead();
        return recycleBin.list(query);
      },
      restore(entryIds) {
        assertWebformCanMutate();
        return recycleBin.restore(entryIds);
      },
      purge(entryIds) {
        assertWebformCanMutate();
        return recycleBin.purge(entryIds);
      },
      empty() {
        assertWebformCanMutate();
        return recycleBin.empty();
      },
    },
    history: guardedHistory(
      fixtureHistoryReader(
        ctx,
        () => fixtureHistoryStore(state.history),
        () => state.sequence,
        (module, id) => {
          recordFor(module, id);
        },
        (module) => registered(module),
        {
          restrictedName: () => hiddenName,
          shownName: legibleName,
          canReadRecord: (module, id) => {
            if (options?.canReadRecord?.(module, id) === false) return false;
            const stored = state.modules.get(module)?.records.get(id);
            return !historyAccess || !stored || historyAccess.visible(module, stored.fields);
          },
          canReadField: (module, apiName) =>
            bundleFor(module).metadata.fields.some((field) => field.apiName === apiName) &&
            (options?.canReadField?.(module, apiName) ?? true) &&
            !historyAccess?.hiddenFields(module).has(apiName) &&
            // Names of the past are kept whole, so they are for those who see all of their parts.
            !(apiName === bundleFor(module).displayNameField && partsHiddenIn(module).length),
        },
        state.cursors,
        (event) => {
          if (event.kind === "note_added") {
            const note = state.modules.get("Notes")?.records.get(event.subject.recordId);
            if (!note || !noteParentVisible(note.fields)) return null;
            return {
              ...(options?.canReadField?.("Notes", "Note_Title") !== false &&
              typeof note.fields.Note_Title === "string"
                ? { name: note.fields.Note_Title }
                : {}),
              payload: {
                body:
                  options?.canReadField?.("Notes", "Note_Content") !== false
                    ? String(note.fields.Note_Content ?? "")
                    : "",
              },
            };
          }
          if (["attachment_added", "attachment_deleted"].includes(event.kind)) {
            const noteId = event.payload?.noteId;
            if (typeof noteId === "string") {
              const note = state.modules.get("Notes")?.records.get(noteId);
              if (
                !note ||
                !noteParentVisible(note.fields) ||
                options?.canReadRecord?.("Notes", noteId) === false
              )
                return null;
            }
          }
          if (
            ["attachment_added", "attachment_deleted"].includes(event.kind) &&
            options?.canReadField?.("Attachments", "File_Name") !== false
          )
            return { name: event.subject.name ?? undefined, payload: null };
          // Links and lookups that make a record related to this one name that record.
          if (
            event.mechanism === "link" ||
            ((event.kind === "related_record_added" || event.kind === "related_record_removed") &&
              typeof event.payload?.field === "string")
          ) {
            const { module, recordId } = event.subject;
            const { displayNameField } = bundleFor(module);
            const row = state.modules.get(module)?.records.get(recordId);
            const name = row && legibleIn(module)(row).fields[displayNameField];
            const readable = !historyAccess?.hiddenFields(module).has(displayNameField);
            return { ...(readable && typeof name === "string" ? { name } : {}), payload: null };
          }
          if (event.kind === "record_locked" || event.kind === "record_unlocked") {
            const { source, rule, reason } = event.payload ?? {};
            return {
              payload: { source: source ?? null, rule: rule ?? null, reason: reason ?? null },
            };
          }
          if (event.kind === "record_shared" || event.kind === "record_share_revoked")
            return { payload: event.payload };
          if (event.kind === "blueprint_action") {
            // The states are values of the field, so they are as hidden as it is.
            const field = event.payload?.field;
            if (
              typeof field !== "string" ||
              historyAccess?.hiddenFields(event.subject.module).has(field)
            )
              return null;
            return { payload: event.payload };
          }
          // Only the reviewed submission's form name; other payloads may hold hidden values.
          const webform = event.payload?.webform;
          return { payload: typeof webform === "string" ? ({ webform } as JsonObject) : null };
        },
      ),
    ),
    merge,
    findDuplicateGroups,
    async deduplicate(module, fields) {
      assertWebformCanMutate();
      assertModuleWritable(module);
      moduleExists(module);
      const dedupAccess = await accessFor();
      // Without an access source only the administrator membership may deduplicate (fail-closed).
      if (dedupAccess ? !dedupAccess.tool("findAndMerge", module) : ctx.role !== "admin")
        throw new ForbiddenError(undefined, "permission_denied");
      assertMergeable(module);
      if (state.deduplicating.has(module))
        throw new ConflictError(
          errorText("dedupRunning", "Deduplication is already running for this module."),
        );
      state.deduplicating.add(module);
      try {
        // Looks at every record, so it keeps one state and lets others go on meanwhile.
        const groups = await state.reading(state.longReader(state.reader()), () =>
          storedDuplicateGroups(module, [...fields]),
        );
        // A field the caller may not write keeps the master's value (hidden ones are not in
        // the groups at all).
        const readOnly = dedupAccess?.readOnlyFields(module);
        const conflicts: DuplicateGroup[] = [];
        let mergedGroups = 0;
        let removedRecords = 0;
        for (const group of groups) {
          if (group.conflictFields.length || group.records.length > 3) {
            conflicts.push(group);
            continue;
          }
          const master = automaticMaster(group.records);
          const memberIds = new Set(group.records.map((record) => record.id));
          const sources: Record<string, RecordId> = {};
          for (const field of bundleFor(module).metadata.fields) {
            if (field.readOnly || bundleFor(module).managedFields.has(field.apiName)) continue;
            if (readOnly?.has(field.apiName)) continue;
            if (bundleFor(module).mergeFixedFields?.includes(field.apiName)) continue;
            if (fieldValueKey(master.fields[field.apiName], field) !== null) continue;
            const from = group.records.find((record) => {
              const candidate = record.fields[field.apiName];
              return (
                fieldValueKey(candidate, field) !== null &&
                !pointsAtGroupMember(candidate, module, memberIds)
              );
            });
            if (from) sources[field.apiName] = from.id;
          }
          try {
            await merge(module, {
              masterId: master.id,
              duplicateIds: group.records
                .filter((record) => record.id !== master.id)
                .map((record) => record.id),
              values: {},
              sources,
            });
          } catch (error) {
            if (!isDeferredMergeRejection(error)) throw error;
            conflicts.push(group);
            continue;
          }
          mergedGroups++;
          removedRecords += group.records.length - 1;
        }
        return { mergedGroups, removedRecords, conflicts: shownGroups(module, conflicts) };
      } finally {
        state.deduplicating.delete(module);
      }
    },
    async search(query) {
      assertWebformCanRead();
      if (typeof query.text !== "string" || query.text.trim().length < 3)
        throw new ValidationError({
          text: [errorText("enterThreeCharacters", "Enter at least three characters.")],
        });
      if (query.scope !== undefined && query.scope !== "all" && query.scope !== "nameOrTags")
        throw new ValidationError({
          scope: [errorText("chooseSearchScope", "Choose a search scope.")],
        });
      const page = query.page ?? 1;
      const perPage = query.perPage ?? 30;
      if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(perPage) || perPage < 1)
        throw new ValidationError({
          page: [errorText("positivePaging", "Choose positive integer paging values.")],
        });
      const sort = query.sort ?? DEFAULT_LIST_SORT;
      const byRelevance = sort.field === SEARCH_RELEVANCE_SORT_FIELD;
      if (byRelevance && sort.order !== "desc")
        throw new ValidationError({
          sort: [errorText("unknownSort", "Unknown sort field or order.")],
        });
      const groups = [];
      const acc = await accessFor();
      for (const module of new Set(
        query.modules ??
          moduleNamesOf(state.made).filter(
            (name) => !bundleFor(name).readOnly && !state.made.get(name)?.hidden,
          ),
      )) {
        const bundle = bundleFor(module);
        // Notes are opt-in: omitted `modules` keeps top-level records only; explicit "Notes" searches notes.
        if (bundle.childModule && !(module === "Notes" && query.modules !== undefined)) continue;
        // Global search spans modules, so the route gate cannot check them: a module the
        // profile cannot view contributes nothing (ADR 0017 §4.1, MEP-1468).
        if (acc && !acc.canView(module)) continue;
        if (
          query.fields?.some(
            (name) => !bundle.metadata.fields.some((field) => field.apiName === name),
          )
        )
          throw new ValidationError({
            fields: [errorText("knownFields", "Choose known field API names.")],
          });
        const fieldMap = new Map(bundle.metadata.fields.map((field) => [field.apiName, field]));
        const targets = shownModules;
        const now = clock();
        const { readRecord } = bundle;
        const hidden = acc?.hiddenFields(module);
        const found =
          module === "Notes"
            ? noteSearchMatcher(
                bundle.metadata.fields.filter(
                  (field) =>
                    (query.scope === "nameOrTags"
                      ? field.apiName === "Note_Title"
                      : field.apiName === "Note_Title" || field.apiName === "Note_Content") &&
                    !hidden?.has(field.apiName),
                ),
                query.text,
              )
            : globalSearchMatcher(
                globalSearchFields(
                  bundle.metadata.fields,
                  query.scope === "nameOrTags" ? bundle.displayNameField : undefined,
                  hidden,
                ),
                query.text,
                (value, field) => {
                  if (!isJsonObject(value) || typeof value.module !== "string") return "";
                  const id = String(value.id);
                  if (hiddenTarget(value.module, id, field.apiName)) return "";
                  const target = targets.get(value.module);
                  if (!target || (field.dataType !== "lookup" && !isMultiLookup(field)))
                    return searchableText(value);
                  return searchableText(target.getRecord(id)?.fields[target.displayNameField]);
                },
                readRecord && ((record) => readRecord(record, now, readSettings())),
              );
        const matched = await findRecords(
          module,
          { viewId: "", filters: query.filters },
          false,
          now,
          found,
        );
        const nameField = module === "Notes" ? "Note_Title" : bundle.displayNameField;
        const score = searchRelevanceScorer(
          hidden?.has(nameField) ? undefined : nameField,
          query.text,
        );
        const scored = (record: RecordData) => score(legibleIn(module)(record));
        const rows = byRelevance
          ? matched.pageByRelevance(scored, !hidden?.has("Modified_Time"), { page, perPage })
          : await pageOf(module, matched, sort, { page, perPage }, fieldMap, now);
        if (!matched.size) continue;
        groups.push({
          module,
          total: matched.size,
          records: rows.map((record) =>
            query.fields === undefined
              ? record
              : {
                  id: record.id,
                  fields: Object.fromEntries(
                    withCurrency(bundleFor(module), query.fields)
                      .filter((name) => !acc?.absentFields(module).has(name))
                      .map((name) => [name, record.fields[name] ?? null]),
                  ),
                },
          ),
        });
      }
      return copy(groups);
    },
    async listKanbanViews(module) {
      assertWebformCanRead();
      assertKnown(await accessFor(), module);
      return kanbanViews.list(module);
    },
    async getKanbanView(module, id) {
      assertWebformCanRead();
      assertKnown(await accessFor(), module);
      return kanbanViews.get(module, id);
    },
    async createKanbanView(module, input) {
      assertWebformCanMutate();
      assertKnown(await accessFor(), module);
      return kanbanViews.create(module, input);
    },
    async updateKanbanView(module, id, input) {
      assertWebformCanMutate();
      assertKnown(await accessFor(), module);
      return kanbanViews.update(module, id, input);
    },
    async getHomeCurrency() {
      assertWebformCanRead();
      const { isoCode, symbol, name, prefixSymbol } = currenciesOf(state.currencies).home;
      return { isoCode, symbol, name, prefixSymbol };
    },
    async getModuleProjection(module) {
      assertWebformCanRead();
      if (isPicklistHistoryModule(module)) {
        const metadata = await service.getModule(module);
        const parent = metadata.picklistHistory?.parent ?? "";
        const snapshot = state.customization.get(parent)?.snapshot;
        return {
          ...metadata,
          revision: `${snapshot?.baselineVersion ?? "v1"}:${snapshot?.revision ?? 0}`,
          layoutId: baselineLayoutId(module),
          views: await service.listViews(module),
          fields: metadata.fields.map((field) => ({
            ...field,
            id: baselineFieldId(field.apiName),
            custom: field.custom ?? false,
          })),
        };
      }
      const { displayNameField } = bundleFor(module);
      const stored = await readFixtureModuleProjection(ctx.orgId, module, schema.metadata);
      const taxes = state.taxes.get("list");
      const acc = await accessFor();
      assertKnown(acc, module);
      const lists = linkedLists.of(module, acc);
      const linkedListDefaultColumns = Object.fromEntries(
        lists.map(({ module: listed, field }) => {
          const view = systemViews(listed, acc).find(({ isDefault }) => isDefault);
          const readable = view && (acc ? viewAs(view, listed, acc) : view);
          return [linkedRelatedColumnKey(listed, field), readable?.columns ?? []];
        }),
      );
      const picklistHistoryLists = historyLists(module, stored.fields, acc);
      const projection = relatedColumnsFor(
        {
          ...stored,
          displayNameField,
          ...(taxes ? { fields: offerTaxes(stored.fields, taxes) } : {}),
          ...(lists.length ? { linkedLists: lists, linkedListDefaultColumns } : {}),
          ...(picklistHistoryLists.length ? { picklistHistoryLists } : {}),
        },
        acc,
      );
      const views = await service.listViews(module);
      if (!acc) return { ...projection, views };
      return {
        ...projectMetadataForViewer(knownTargets(acc, projection), restrictionsOf(module, acc)),
        views,
      };
    },
    async getModule(module, metadataOptions) {
      assertWebformCanRead();
      const acc = await accessFor();
      assertKnown(acc, module);
      if (historyDefinition(module)) assertModuleView(acc, module);
      const raw = relatedColumnsFor(bundleFor(module).metadata, acc);
      const picklistHistoryLists = historyLists(module, raw.fields, acc);
      const metadata = picklistHistoryLists.length ? { ...raw, picklistHistoryLists } : raw;
      if (!acc && options?.sharedMetadata) {
        const known = sharedMetadata.get(metadata) ?? copy(metadata);
        sharedMetadata.set(metadata, known);
        return known;
      }
      return copy(
        acc
          ? projectMetadataForViewer(
              // Lookup shorthand needs the original number of targets, even for a limited reader.
              metadataOptions?.forLookupWrite ? metadata : knownTargets(acc, metadata),
              restrictionsOf(module, acc),
            )
          : metadata,
      );
    },
    async listViews(module) {
      assertWebformCanRead();
      const acc = await accessFor();
      if (historyDefinition(module)) assertModuleView(acc, module);
      else assertKnown(acc, module);
      const system = systemViews(module, acc).map((view) =>
        acc ? viewAs(view, module, acc) : view,
      );
      return [...copy(system), ...customViews.list(module, viewViewer(module, acc))];
    },
    async getView(module, id) {
      assertWebformCanRead();
      const acc = await accessFor();
      if (historyDefinition(module)) assertModuleView(acc, module);
      else assertKnown(acc, module);
      return copy(viewFor(module, id, acc));
    },
    async createView(module, input) {
      assertWebformCanMutate();
      const acc = await accessFor();
      assertKnown(acc, module);
      const viewer = viewViewer(module, acc);
      await assertSharingSubjects(input.sharing);
      return customViews.create(module, input, viewer);
    },
    async updateView(module, id, input) {
      assertWebformCanMutate();
      const acc = await accessFor();
      assertKnown(acc, module);
      const viewer = viewViewer(module, acc);
      await assertSharingSubjects(input.sharing);
      return customViews.update(module, id, input, viewer);
    },
    async deleteView(module, id) {
      assertWebformCanMutate();
      const acc = await accessFor();
      assertKnown(acc, module);
      await customViews.remove(module, id, viewViewer(module, acc));
    },
    async list(module, query) {
      assertWebformCanRead();
      assertCadenceCanAccess(module);
      const bundle = bundleFor(module);
      const viewAcc = await accessFor();
      const view = viewFor(module, query.viewId, viewAcc);
      const errors: FieldErrorInput = {};
      if (!Number.isSafeInteger(query.page) || query.page < 1)
        errors.page = [errorText("positivePage", "Choose a positive integer page.")];
      if (
        !(RECORD_PAGE_SIZES as readonly number[]).includes(query.perPage) &&
        !(query.perPage === FUNCTION_RECORD_PAGE_SIZE && options?.source === "function") &&
        !(query.perPage === WHOLE_READ_PAGE_SIZE && query.fields)
      )
        errors.perPage = [errorText("supportedPageSize", "Choose a supported page size.")];
      if (
        query.fields?.some(
          (name) => !bundle.metadata.fields.some((field) => field.apiName === name),
        )
      )
        errors.fields = [errorText("knownFields", "Choose known field API names.")];
      if (Object.keys(errors).length) throw new ValidationError(errors);
      const fieldMap = new Map(bundle.metadata.fields.map((field) => [field.apiName, field]));
      const applied = query.sort ?? view.sort ?? DEFAULT_LIST_SORT;
      const now = clock();
      const byRelevance = query.sort?.field === SEARCH_RELEVANCE_SORT_FIELD;
      if (byRelevance && (applied.order !== "desc" || !query.search?.trim()))
        throw new ValidationError({
          sort: [errorText("unknownSort", "Unknown sort field or order.")],
        });
      const order = byRelevance ? undefined : orderOf(module, applied, viewAcc);
      const found = await findRecords(module, query, true, now);
      const hidden = viewAcc?.hiddenFields(module);
      const nameField = bundle.displayNameField;
      const rows = byRelevance
        ? found.pageByRelevance(
            searchRelevanceScorer(
              hidden?.has(nameField) ? undefined : nameField,
              query.search ?? "",
              {
                preferExactName: true,
              },
            ),
            !hidden?.has("Modified_Time"),
            query,
          )
        : await orderedPageOf(module, found, applied, order, query, fieldMap, now);
      const activities = query.includeActivitySummary
        ? linkedActivities(module, now, viewAcc)
        : undefined;
      const activitySummaries = Object.fromEntries(
        rows.flatMap((row) => {
          const summary = selectActivitySummary(activities?.get(row.id) ?? []);
          return summary ? [[row.id, summary]] : [];
        }),
      );
      const shared = Object.fromEntries(
        rows.flatMap(({ id }) => {
          const share = state.recordShares.get(shareKey(module, id));
          return share ? [[id, share.type]] : [];
        }),
      );
      return copy({
        ...(query.includeActivitySummary ? { activitySummaries } : {}),
        ...(Object.keys(shared).length ? { shared } : {}),
        records: rows.map((record) =>
          query.fields === undefined
            ? record
            : {
                id: record.id,
                fields: Object.fromEntries(
                  // A requested hidden field is dropped, never echoed as null (ADR 0017 §4.5).
                  ["id", ...withCurrency(bundle, query.fields)]
                    .filter((name) => !viewAcc?.absentFields(module).has(name))
                    .map((name) => [
                      name,
                      name === "id" ? record.id : (record.fields[name] ?? null),
                    ]),
                ),
              },
        ),
        page: query.page,
        perPage: query.perPage,
        moreRecords: query.page * query.perPage < found.size,
        sort: applied,
      });
    },
    async openView(module, query) {
      assertWebformCanRead();
      assertCadenceCanAccess(module);
      const bundle = bundleFor(module);
      const acc = await accessFor();
      const { viewId } = query;
      const sort =
        (viewId === null ? undefined : viewFor(module, viewId, acc).sort) ?? DEFAULT_LIST_SORT;
      acc?.assertCriteria(module, undefined, sort);
      const now = clock();
      const { read, viewFilter } = await listReader(
        module,
        { ...query, viewId: viewId ?? "" },
        viewId !== null,
        now,
      );
      const turn = turnTaker();
      const rows: RecordData[] = [];
      for (const record of rowsToCompare(module, [query.filters, viewFilter])) {
        const row = read(record);
        if (row) rows.push(row);
        const wait = turn();
        if (wait) await wait;
      }
      const fields = new Map(bundle.metadata.fields.map((field) => [field.apiName, field]));
      const names = await orderNames(module, fields.get(sort.field));
      const ordered = sortRecords(rows, sort, fields, names);
      return {
        total: ordered.length,
        async *[Symbol.asyncIterator]() {
          for (const record of ordered) {
            yield record;
            const wait = turn();
            if (wait) await wait;
          }
        },
      };
    },
    async scan(module, { ids } = {}) {
      assertWebformCanRead();
      assertCadenceCanAccess(module);
      bundleFor(module);
      assertModuleView(await accessFor(), module);
      const { read } = await listReader(module, { viewId: "" }, false);
      const { records } = moduleStore(module);
      const wanted = ids ? [...ids] : [...records.keys()];
      wanted.sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
      return {
        *[Symbol.iterator]() {
          for (const id of wanted) {
            const stored = records.get(id);
            yield (stored && read(stored)) ?? null;
          }
        },
      };
    },
    async readAll(module, query) {
      assertWebformCanRead();
      assertCadenceCanAccess(module);
      const { metadata, views } = bundleFor(module);
      const known = new Map(metadata.fields.map((field) => [field.apiName, field]));
      if (query.fields.some((name) => !known.has(name)))
        throw new ValidationError({
          fields: [errorText("knownFields", "Choose known field API names.")],
        });
      const acc = await accessFor();
      const hidden = acc?.hiddenFields(module);
      const absent = acc?.absentFields(module);
      const shown = query.fields.filter((name) => !absent?.has(name));
      const defaultView = views.find((view) => view.isDefault) ?? views[0];
      const usual = defaultView?.sort ?? DEFAULT_LIST_SORT;
      const order = hidden?.has(usual.field) ? DEFAULT_LIST_SORT : usual;
      const rows = (
        await matchingParts(
          [...shown, order.field].filter((name) => name !== "id"),
          module,
          { viewId: query.viewId ?? "", ...(query.filters ? { filters: query.filters } : {}) },
          query.viewId !== undefined,
        )
      ).filter((record) => options?.canReadRecord?.(module, record.id) !== false);
      return sortRecords(rows, order, known, await orderNames(module, known.get(order.field)))
        .slice(0, query.limit)
        .map((record) => ({
          id: record.id,
          fields: Object.fromEntries(
            shown.map((name) => [
              name,
              name === "id" ? record.id : copyValue(record.fields[name] ?? null),
            ]),
          ),
        }));
    },
    async count(module, query) {
      assertWebformCanRead();
      return (await findRecords(module, query)).size;
    },
    async summarize(module, query) {
      assertWebformCanRead();
      const acc = await accessFor();
      acc?.assertCriteria(module, query.filters, undefined, query.groupBy);
      acc?.assertCriteria(module, undefined, undefined, query.sum);
      const metadata = bundleFor(module).metadata;
      const groupField = metadata.fields.find((field) => field.apiName === query.groupBy);
      if (!groupField || !canSummarizeBy(groupField))
        throw new ValidationError({
          groupBy: [
            errorText("chooseGroupingField", "Choose a known picklist, user or date field."),
          ],
        });
      const interval = query.interval ?? "day";
      if (!SUMMARY_INTERVALS.includes(interval))
        throw new ValidationError({
          interval: [errorText("choosePeriod", "Choose a known period.")],
        });
      const aggregate = query.aggregate ?? "sum";
      if (!SUMMARY_AGGREGATES.includes(aggregate))
        throw new ValidationError({
          aggregate: [errorText("chooseFunction", "Choose a known function.")],
        });
      const sumField = metadata.fields.find((field) => field.apiName === query.sum);
      if (query.sum !== undefined && (!sumField || !canSummarizeAmount(sumField)))
        throw new ValidationError({
          sum: [errorText("chooseKnownNumericField", "Choose a known numeric field.")],
        });
      const groups = new Map<string | null, RecordData[]>();
      // Every option of a picklist is a group, also one no record has.
      for (const option of groupField.dataType === "picklist" ? (groupField.picklist ?? []) : [])
        groups.set(option.storedValue, []);
      const fixed = groupField.dataType === "picklist";
      const empty: RecordData[] = [];
      const names = withCurrency(bundleFor(module), [
        query.groupBy,
        ...(sumField ? [sumField.apiName] : []),
      ]);
      for (const row of await matchingParts(names, module, query)) {
        const key = summaryGroupKey(groupField, row.fields[query.groupBy], interval, timeZone);
        if (key === null) empty.push(row);
        else if (groups.has(key)) groups.get(key)?.push(row);
        else groups.set(key, [row]);
      }
      const ordered = [...groups];
      if (!fixed) ordered.sort(([a], [b]) => (String(a) < String(b) ? -1 : 1));
      if (empty.length) ordered.push([null, empty]);
      return ordered.map(([value, members]) => {
        const amount = !sumField
          ? null
          : summaryAmount(
              members.flatMap((row) => {
                const stored = row.fields[sumField.apiName];
                if (stored === null || stored === undefined || stored === "") return [];
                const number = Number(stored);
                if (!Number.isFinite(number)) return [];
                return [sumField.dataType === "currency" ? homeAmount(row.fields, number) : number];
              }),
              aggregate,
            );
        return {
          value,
          count: members.length,
          sum: amount,
        };
      });
    },
    async get(module, id) {
      assertWebformCanRead();
      assertCadenceCanAccess(module);
      assertModuleView(await accessFor(), module);
      if (!moduleStore(module).records.has(id)) throw await missingRecord(module, id);
      const record = recordFor(module, id);
      await assertRecordLevel(module, [id], "read");
      if (module === "Attachments" && record.fields.$state !== "ready")
        throw new NotFoundError(errorText("recordNotFound", "Record not found."));
      const resolved = resolveRead(module, record);
      const acc = await accessFor();
      return copy(acc ? acc.project(module, resolved) : resolved);
    },
    async ruleScores(module, id) {
      const { fields } = await service.get(module, id);
      // Who may not see the score may not see what it is made of.
      if (!Object.hasOwn(fields, "Score")) return [];
      const acc = await accessFor();
      const people = !acc?.hiddenFields(module).has("Touch_Point_Score");
      return recordScores(module, recordFor(module, id), state.scoringRules).map((score) =>
        people ? score : { ...score, touchPositive: 0, touchNegative: 0 },
      );
    },
    async recordSegment(module, id) {
      const { fields } = await service.get(module, id);
      const found = segmentOf(module, recordFor(module, id), state.segmentations);
      if (!found || !SEGMENT_FIELDS.every((name) => Object.hasOwn(fields, name))) return null;
      const { source, link, recencyField, monetaryField } = found.segmentation;
      const acc = await accessFor();
      const hidden = acc?.hiddenFields(source);
      // The totals say something about each record behind them, so they need the right to all.
      const open =
        (!acc || acc.canView(source)) &&
        ![link, recencyField, monetaryField].some((name) => hidden?.has(name)) &&
        namedIn(source, link, module, id).every(
          (row) =>
            (!acc || acc.visible(source, row.fields)) &&
            options?.canReadRecord?.(source, row.id) !== false,
        );
      return segmentSummary(found, open);
    },
    async recordNamer() {
      return (module, record) => withPersonNames(state, module, record, ctx.format, partsHiddenIn);
    },
    async recordAbm(module, id) {
      const { fields } = await service.get(module, id);
      const found = abmSummary(module, recordFor(module, id), state.abm, state.abmSegments);
      // Who may not see the labels in a list does not see them here.
      return found && ABM_FIELDS.every((name) => Object.hasOwn(fields, name)) ? found : null;
    },
    async assignmentPermit(module, ownerId, calendar, id) {
      assertWebformCanRead();
      assertCadenceCanAccess(module);
      const acc = await accessFor();
      assertModuleView(acc, module);
      // A missing record and one the reader may not see get the same answer.
      if (id !== undefined) await service.get(module, id);
      const free = {
        allow: true,
        remaining: null,
        assigned: 0,
        max: null,
        backlog: 0,
        maxBacklog: null,
      };
      const threshold = thresholdOf(state.thresholds, module, ownerId);
      if (!threshold?.active) return { ...free, reason: "no_threshold" };
      const fields = new Map(
        bundleFor(module).metadata.fields.map((field) => [field.apiName, field]),
      );
      const now = clock();
      if (id !== undefined && isExempt(threshold, recordFor(module, id), fields, now, calendar))
        return { ...free, reason: "exempt" };
      return permitOf(threshold, ownerId, {
        tallies: state.tallies,
        records: moduleStore(module).records,
        fields,
        now,
        calendar,
        ...(id === undefined ? {} : { recordId: id }),
      });
    },
    canImportLock: (module) => recordLocking.canImportLock(module),
    async create(module, rawInput, createOpts) {
      assertCadenceCanAccess(module);
      const input = portalActor ? portalCreateInput(module, rawInput) : rawInput;
      if (isWebformActor && options?.actor?.kind === "webform") {
        if (webformRecordsCreated > 0) {
          throw new ForbiddenError("Webform actor may only create one record", "permission_denied");
        }
        const webformActor = options.actor;
        const actorModule = webformActor.module;
        const allowedFields = webformActor.allowedFields
          ? webformActor.allowedFields instanceof Set
            ? webformActor.allowedFields
            : new Set(webformActor.allowedFields)
          : undefined;

        if (actorModule && module !== actorModule) {
          throw new ForbiddenError(
            `Webform actor cannot create records in module '${module}'`,
            "permission_denied",
          );
        }

        if (allowedFields) {
          for (const key of Object.keys(input)) {
            if (key !== "Owner" && !allowedFields.has(key)) {
              throw new ForbiddenError(
                `Webform actor cannot write extra field '${key}'`,
                "field_forbidden",
              );
            }
          }
        }

        webformRecordsCreated++;
      }
      assertModuleWritable(module);
      if (module === "Attachments" && input.$type !== "link" && !createOpts?.attachedFile)
        throw new ValidationError({
          File_Name: [
            errorText(
              "attachmentWithoutContent",
              "A file attachment cannot be created without its content. Upload the file to the record, or create a link with $type link and $link_url.",
            ),
          ],
        });
      if (createOpts?.idempotencyKey) {
        const moduleState = moduleStore(module);
        const existingId = moduleState.idempotencyMap?.get(createOpts.idempotencyKey);
        if (existingId) {
          const existingRecord = moduleState.records.get(existingId);
          if (existingRecord) {
            const writer = await accessFor();
            const shown = shownRecord(module, existingRecord);
            return copy(writer ? writer.project(module, shown) : shown);
          }
        }
      }
      assertSourceTimes(createOpts?.sourceTimes);
      const bundle = bundleFor(module);
      const stringFields = stringFieldNames(bundle);
      if (options?.access) await accessFor();
      const source = createOpts?.cloneFrom;
      if (source !== undefined) await assertRecordLevel(module, [source], "read");
      const safe = concealUnreadable(
        module,
        input,
        source === undefined
          ? undefined
          : { fields: recordFor(module, source).fields, mode: "clone" },
      );
      const restored =
        source === undefined ? undefined : restoreRefs(module, safe, source, "clone");
      const { Owner: chosen, ...withoutOwner } = restored?.input ?? safe;
      // A form without a chosen member leaves the choice to the booking rules.
      const given =
        module === APPOINTMENTS && chosen === null ? withoutOwner : (restored?.input ?? safe);
      const entered = dropIgnored(
        bundle,
        normalizeInput(
          withDefaults(given, bundle.metadata.fields, clock(), timeZone),
          stringFields,
          bundle.metadata.fields,
          source === undefined ? undefined : recordFor(module, source).fields,
        ),
      );
      const loaded = await loadUploads(
        module,
        entered,
        createOpts?.sourceImages ? true : undefined,
      );
      const normalized = withFiles(
        module,
        entered,
        source === undefined ? [] : [{ module, fields: recordFor(module, source).fields }],
        undefined,
        createOpts?.sourceImages ? loaded : undefined,
      );
      validateInput(
        normalized,
        false,
        relaxRequired(bundle, normalized, createOpts),
        bundle.managedFields,
      );
      validateValueRules(normalized, bundle.metadata.fields);
      assertUniqueName(module, undefined, normalized);
      validateReferences(module, normalized);
      assertNoConvertedLead(module, normalized);
      await validateUsers(module, normalized);
      await assertProjectRow(module, normalized);
      await loadBooking(module, normalized);
      const members = await membersFor(createOpts);
      const writer = await accessFor();
      if (createOpts?.sourceActors || createOpts?.sourceAutoNumbers)
        writer?.assertWrite(module, {
          ...createOpts.sourceAutoNumbers?.values,
          ...(createOpts.sourceActors?.createdBy
            ? { Created_By: createOpts.sourceActors.createdBy }
            : {}),
          ...(createOpts.sourceActors?.modifiedBy
            ? { Modified_By: createOpts.sourceActors.modifiedBy }
            : {}),
        });
      if (createOpts?.optOutMode)
        writer?.assertWrite(module, { Unsubscribed_Mode: createOpts.optOutMode });
      assertTeamWrite(writer, module, "create", normalized);
      // A default is the organization's choice, also for a field that the person may not fill in.
      writer?.assertWrite(
        module,
        Object.fromEntries(
          Object.entries(normalized).filter(([name]) => Object.hasOwn(given, name)),
        ),
        // What the record gets anyway, so clearing a checkbox that is not preset changes nothing.
        newCheckboxes(bundle.metadata.fields),
      );
      let replayed = false;
      const created = await observedAtomic(
        { module, mechanism: "create", ...submissionPayload(createOpts) },
        () => {
          replayed = false;
          const key = createOpts?.idempotencyKey;
          const insert = () => {
            if (
              (isWebformActor || options?.source === "webform") &&
              webformModuleStatus(module, state.made.get(module)) !== "available"
            )
              throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
            if (createOpts?.sourceImages) assertUnusedImages(createOpts.sourceImages, normalized);
            let record = insertRecord(module, normalized, createOpts, undefined, members);
            if (!createOpts?.webformSubmission)
              assertLayoutRules(module, record, undefined, writer);
            if (createOpts?.sourceLocked) {
              writer?.assert(module, record.fields, "edit");
              if (writer) assertTeamWrite(writer, module, "edit", record.fields);
              record = recordLocking.setManualLock(module, record, "", createOpts.importJobId);
            }
            const alongside = createOpts?.alongside;
            if (alongside && state.persistence && state.inUnit)
              state.alsoInCommit((tx) => alongside(tx, record.id));
            return record;
          };
          if (!key) return insert();
          // A concurrent request with the same key may have been stored while this one waited.
          const moduleState = moduleStore(module);
          const existing = moduleState.records.get(moduleState.idempotencyMap?.get(key) ?? "");
          if (existing) {
            replayed = true;
            return copy(existing);
          }
          const record = insert();
          const written = moduleStore(module);
          written.idempotencyMap = new Map(written.idempotencyMap).set(key, record.id);
          return record;
        },
        (record) =>
          replayed ? [] : [{ module, kind: "create" as const, record, previous: undefined }],
        createOpts,
      );
      const sourceAutoNumbers = createOpts?.sourceAutoNumbers;
      if (sourceAutoNumbers)
        for (const [name, value] of Object.entries(sourceAutoNumbers.values))
          if (created.fields[name] !== value) sourceAutoNumbers.onDuplicate(name);
      if (createOpts?.importIdOnly) return { id: created.id, fields: {} };
      const shown = () => shownRecord(module, withLock(module, created));
      if (replayed) return writer ? writer.project(module, shown()) : shown();
      return writer ? writer.project(module, shown()) : shown();
    },
    async preview(module, input) {
      const bundle = bundleFor(module);
      const { fields } = bundle.metadata;
      const normalized = dropIgnored(
        bundle,
        normalizeInput(
          withDefaults(input, fields, clock(), timeZone),
          stringFieldNames(bundle),
          fields,
        ),
      );
      return state.transact(() => {
        const undo = Symbol("preview");
        const before = state.modules;
        let shown: RecordData | undefined;
        try {
          atomicNow({ module, mechanism: "create" }, () => {
            const { id } = insertRecord(module, normalized);
            settleScores({
              ...{ before, after: state.modules, rules: state.scoringRules, history: () => [] },
              fieldsOf: (name) => bundleFor(name).metadata.fields,
              writable: (name) => moduleStore(name).records,
            });
            shown = copy(resolveRead(module, recordFor(module, id), clock(), false));
            throw undo;
          });
        } catch (error) {
          if (error !== undo) throw error;
        }
        return shown as RecordData;
      });
    },
    async update(module, id, input, options) {
      assertWebformCanMutate();
      assertCadenceCanAccess(module);
      if (portalActor) assertPortalEdit(module, id, input);
      assertModuleWritable(module);
      await assertRecordLevel(module, [id], "edit");
      assertSourceTimes(options?.sourceTimes);
      const bundle = bundleFor(module);
      recordFor(module, id);
      const definitions = bundle.metadata.fields;
      const stringFields = stringFieldNames(bundle);
      const guarded =
        options?.seen !== undefined ||
        options?.patchRows === true ||
        options?.unmodifiedSince !== undefined;
      const enter = (values: RecordInput, record: RecordData) => {
        const safe = concealUnreadable(module, values, { fields: record.fields, mode: "update" });
        return dropIgnored(
          bundle,
          normalizeInput(
            restoreRefs(module, safe, id, "update").input,
            stringFields,
            definitions,
            record.fields,
          ),
        );
      };
      const validate = (values: RecordInput, current: RecordData["fields"]) => {
        validateInput(
          values,
          true,
          withStoredTaxes(relaxRequired(bundle, { ...current, ...values }, options), current),
          bundle.managedFields,
          current,
        );
        validateValueRules(values, definitions, current);
        assertNoParentLoop(module, id, values);
        assertUniqueName(module, id, values);
        validateReferences(module, values);
        assertNoConvertedLead(module, values, current);
      };
      const writer = await accessFor();
      if (guarded && Object.keys(input).some((name) => writer?.absentFields(module).has(name)))
        throw new ForbiddenError(undefined, "field_forbidden");
      const entered = guarded
        ? dropIgnored(
            bundle,
            normalizeInput(input, stringFields, definitions, recordFor(module, id).fields),
          )
        : enter(input, recordFor(module, id));
      await loadUploads(module, entered);
      const current = recordFor(module, id).fields;
      const normalized = guarded
        ? entered
        : withFiles(module, entered, [{ module, fields: current }], current);
      if (!guarded) validate(normalized, current);
      await validateUsers(module, normalized);
      if (Object.hasOwn(normalized, "Owner"))
        await assertOwnerFree(module, [id], normalized.Owner ?? null);
      await assertProjectRow(module, normalized, recordFor(module, id).fields);
      await loadBooking(module, normalized, [id]);
      if (!guarded) {
        writer?.assertWrite(
          module,
          settleLinks(module, id, normalized, recordFor(module, id).fields),
          recordFor(module, id).fields,
        );
        assertAppointmentAction(module, normalized, recordFor(module, id).fields, writer);
      }
      if (options?.optOutMode)
        writer?.assertWrite(module, { Unsubscribed_Mode: options.optOutMode }, current);
      if (options?.sourceActors?.modifiedBy)
        writer?.assertWrite(module, { Modified_By: options.sourceActors.modifiedBy }, current);
      await assertHandOver(module, [id], normalized);
      const members = await membersFor(options);
      await assertUnlocked(module, [id], "update", Object.keys(normalized));
      let previous: RecordData | undefined;
      const updatedRecord = await observedAtomic(
        options?.webformSubmission
          ? {
              module,
              recordId: id,
              kind: "records_merged",
              mechanism: "webform_merge",
              ...submissionPayload(options),
            }
          : { module, mechanism: "update" },
        () => {
          // Membership resolution may yield; preserve intervening partial writes/deletes.
          const record = recordFor(module, id);
          if (portalActor) assertPortalEdit(module, id, input);
          if (takesTransition(module, id)) assertWritable(module, record, "transition");
          else assertWritable(module, record, "update", normalized, options?.importJobId);
          previous = copy(record);
          let written = normalized;
          if (guarded && options) {
            writer?.assert(module, record.fields, "edit");
            if (writer && !takesTransition(module, id))
              assertTeamWrite(writer, module, "edit", record.fields);
            assertUnmodified(record.fields.Modified_Time, options.unmodifiedSince);
            const read = resolveRead(module, record);
            const shown = writer ? writer.project(module, read) : read;
            const comparison =
              writer && coverWriteConflicts
                ? withMasks(shown.fields, writer.shownMasks(module))
                : shown.fields;
            const proposed = guardedWrite(
              definitions,
              // What the server works out itself is not measured either.
              dropIgnored(bundle, input),
              comparison,
              options,
            );
            written = withFiles(
              module,
              enter(proposed, record),
              [{ module, fields: record.fields }],
              record.fields,
            );
            validate(written, record.fields);
            written = keepUnshownCells(definitions, written, shown.fields, record.fields);
            assertAppointmentAction(module, written, record.fields, writer);
          }
          const settled = settleLinks(
            module,
            id,
            written,
            record.fields,
            options?.patchRows ? input : undefined,
          );
          if (guarded) writer?.assertWrite(module, settled, record.fields);
          const fields: Record<string, FieldValue> = {
            ...copy(record.fields),
            ...settled,
            Modified_By: options?.sourceActors?.modifiedBy ?? ctx.userId,
            ...editTimes(
              bundle,
              record,
              options?.sourceTimes?.modifiedTime ?? clock().toISOString(),
              options?.sourceTimes?.lastActivityTime,
            ),
          };
          settleCurrency(bundle, fields, record.fields);
          settleChoices(module, fields, record.fields, written);
          if (options !== undefined) {
            bundle.applyRules?.(fields, written, copy(record.fields), hookContext, options);
          } else {
            bundle.applyRules?.(fields, written, copy(record.fields), hookContext);
          }
          settleCheckboxes(bundle, fields);
          fields[bundle.displayNameField] = bundle.fullName(fields);
          const updated = { id, fields };
          if (options?.assignment && fields.Owner !== record.fields.Owner)
            placeOwner(module, updated, options.assignment, members);
          assertRules(module, updated, record);
          if (!options?.webformSubmission) assertLayoutRules(module, updated, record, writer);
          const moduleState = moduleStore(module);
          assertUniqueOverrides(
            bundle.metadata.fields,
            moduleState.records,
            new Map([[id, fields]]),
          );
          bundle.afterWrite?.(updated, copy(record), hookContext);
          moduleState.records.set(id, updated);
          options?.changes?.(writtenValues(definitions, input, record.fields, updated.fields));
          if (options?.importIdOnly)
            return observes(options) ? resolveRead(module, updated, clock(), false) : updated;
          return copy(resolveRead(module, updated, clock(), false));
        },
        (record) => [{ module, kind: "edit", record, previous }],
        options,
      );
      const viewer = await accessFor();
      if (options?.importIdOnly) return { id: updatedRecord.id, fields: {} };
      const shown = shownRecord(module, withLock(module, updatedRecord));
      return viewer ? viewer.project(module, shown) : shown;
    },
    async ownFile(id: string) {
      await accessFor();
      const [file] = (await options?.uploadedFiles?.([id])) ?? [];
      return file && mayName(id) ? file : undefined;
    },
    async validateUpdate(module: string, input: RecordInput) {
      const bundle = bundleFor(module);
      const normalized = normalizeInput(input, stringFieldNames(bundle), bundle.metadata.fields);
      validateInput(normalized, true, bundle.metadata.fields, bundle.managedFields);
      validateValueRules(normalized, bundle.metadata.fields);
      validateReferences(module, normalized);
      await validateUsers(module, normalized);
    },
    async massUpdate(module, ids, input) {
      assertWebformCanMutate();
      if (isCadenceActor || isJourneyActor)
        throw new ForbiddenError(
          isJourneyActor
            ? "Journey actor cannot mass update records"
            : "Cadence actor cannot mass update records",
          "permission_denied",
        );
      assertModuleWritable(module);
      const bundle = bundleFor(module);
      const targets = [...ids];
      validateIds(targets);
      await assertRecordLevel(module, targets, "edit");
      const stringFields = stringFieldNames(bundle);
      if (options?.access) await accessFor();
      const normalized = normalizeInput(
        concealUnreadable(module, input),
        stringFields,
        bundle.metadata.fields,
      );
      const names = Object.keys(normalized);
      if (names.length !== 1)
        throw new ValidationError({
          data: [errorText("chooseOneField", "Choose exactly one field.")],
        });
      const name = names[0] as string;
      const field = bundle.metadata.fields.find((candidate) => candidate.apiName === name);
      if (!field?.massUpdate)
        throw new ValidationError({
          [name]: [errorText("fieldCannotMassUpdate", "This field cannot be mass updated.")],
        });
      if (bundle.metadata.validationRules?.some((rule) => ruleFields(rule).includes(name)))
        throw new ValidationError({
          [name]: [
            errorText(
              "massUpdateValidationRule",
              "Field cannot be updated as it is associated with a validation rule",
            ),
          ],
        });
      const { layoutRules } = bundle.metadata;
      if (
        requirementFields(layoutRules).includes(name) ||
        (isEmptyValue(normalized[name]) &&
          layoutRules?.some((rule) =>
            rule.conditions.some((condition) => condition.requireFields.includes(name)),
          ))
      )
        throw new ValidationError({
          [name]: [
            errorText(
              "massUpdateLayoutRule",
              "Field cannot be updated as it is associated with a layout rule",
            ),
          ],
        });
      validateInput(normalized, true, bundle.metadata.fields, bundle.managedFields);
      validateValueRules(normalized, bundle.metadata.fields);
      validateReferences(module, normalized);
      await validateUsers(module, normalized);
      const writer = await accessFor();
      if (writer && !writer.tool("massUpdate", module))
        throw new ForbiddenError(undefined, "permission_denied");
      if (name === "Owner") await assertOwnerFree(module, targets, normalized.Owner ?? null);
      writer?.assertWrite(module, normalized);
      // Nobody replaces values in bulk that they cannot see.
      if (Object.keys(normalized).some((name) => writer?.masksOf(module).has(name)))
        throw new ForbiddenError(undefined, "field_forbidden");
      withoutMasks(normalized, writer?.shownMasks(module) ?? new Map());
      await assertHandOver(module, targets, normalized);
      await batchWithObserver(module, targets, normalized, "mass_update");
    },
    async changeOwner(module, ids, ownerId, writeOptions) {
      assertWebformCanMutate();
      if (isCadenceActor || isJourneyActor)
        throw new ForbiddenError(
          isJourneyActor
            ? "Journey actor cannot change record owner"
            : "Cadence actor cannot change record owner",
          "permission_denied",
        );
      assertModuleWritable(module);
      const bundle = bundleFor(module);
      const targets = [...ids];
      validateIds(targets);
      await assertRecordLevel(module, targets, "edit");
      const input = { Owner: ownerId };
      await assertOwnerFree(module, targets, ownerId);
      validateInput(input, true, bundle.metadata.fields, bundle.managedFields);
      await validateUsers(module, input);
      const writer = await accessFor();
      if (writer && !writer.tool("changeOwner", module))
        throw new ForbiddenError(undefined, "permission_denied");
      writer?.assertWrite(module, input);
      await assertHandOver(module, targets, input);
      const endsTeams =
        module === DEAL_TEAM_MODULE &&
        writeOptions?.removeTeam === true &&
        (await dealTeams.withTeam(ids)) > 0;
      if (endsTeams && !(await dealTeams.manages()))
        throw new ForbiddenError(undefined, "permission_denied");
      await batchWithObserver(
        module,
        targets,
        input,
        "change_owner",
        endsTeams ? { [DEAL_TEAM_KEY]: teamValue([]) } : {},
      );
    },
    async canImportHistory(module) {
      await historyImportAccess(module);
      return true;
    },
    async writeImportedHistory(module, job, parentId, fields) {
      const { acc, history } = await historyImportAccess(module);
      return writeHistory(() => {
        assertModuleView(acc, module);
        const parent = state.modules.get(history.parent)?.records.get(parentId);
        if (!parent || options?.canReadRecord?.(history.parent, parentId) === false)
          throw new NotFoundError(errorText("recordNotFound", "Record not found."));
        acc?.assert(history.parent, parent.fields, "edit");
        const allowed = new Set(bundleFor(module).metadata.fields.map(({ apiName }) => apiName));
        if (module === "DealHistory") allowed.add(HISTORY_HOURS);
        if (
          Object.keys(fields).some(
            (name) => !allowed.has(name) || acc?.hiddenFields(module).has(name),
          )
        )
          throw new ForbiddenError(undefined, "field_forbidden");
        if (
          typeof fields.Modified_Time !== "string" ||
          !Number.isFinite(Date.parse(fields.Modified_Time)) ||
          typeof fields.Modified_By !== "string" ||
          !fields.Modified_By
        )
          throw new ValidationError({
            Modified_Time: [errorText("picklistHistoryAudit", "Supply a modified time and user.")],
          });
        const target = moduleStore(module);
        const rows = picklistHistoryRows(target, history.parentField, history.parent, parentId);
        if (
          rows.some(({ fields }) => fields.$historySeed !== true && fields.$historyImport !== job)
        )
          throw new ConflictError(
            errorText(
              "picklistHistoryChanged",
              "This record already has history from a later change or another import.",
            ),
          );
        const replaced = rows.filter(({ fields }) => fields.$historySeed === true);
        for (const row of replaced) target.records.delete(row.id);
        const id = String(target.nextId++);
        const base = Object.fromEntries(
          [...allowed].map((apiName) => [apiName, fields[apiName] ?? null]),
        );
        const record: RecordData = {
          id,
          fields: {
            ...base,
            ...Object.fromEntries(
              [CURRENCY_FIELD, EXCHANGE_RATE_FIELD]
                .filter((name) => allowed.has(name))
                .map((name) => [name, parent.fields[name] ?? null]),
            ),
            id,
            [history.parentField]: { module: history.parent, id: parentId },
            $historyImport: job,
            ...(replaced.length ? { $historyReplaced: replaced.map((row) => row.fields) } : {}),
          },
        };
        target.records.set(id, record);
        return id;
      });
    },
    async undoImportedHistory(module, job, ids) {
      const { acc, history } = await historyImportAccess(module);
      await writeHistory(() => {
        const target = moduleStore(module);
        const deleted = target.deletedRecords && state.fork(target.deletedRecords);
        let manifests: typeof state.deletions | undefined;
        for (const id of ids) {
          const row = target.records.get(id) ?? deleted?.get(id);
          if (!row || row.fields.$historyImport !== job) continue;
          const parent = attachmentParent(row.fields[history.parentField]);
          const active = parent && state.modules.get(parent.module)?.records.get(parent.id);
          const inBin = parent && state.modules.get(parent.module)?.deletedRecords?.get(parent.id);
          if (active || inBin)
            acc?.assert(history.parent, (active ?? (inBin as RecordData)).fields, "edit");
          const rows = target.records.has(id) ? target.records : deleted;
          if (!rows) continue;
          rows.delete(id);
          const replaced = row.fields.$historyReplaced;
          const restored = Array.isArray(replaced)
            ? replaced.flatMap((fields) =>
                isJsonObject(fields) && typeof fields.id === "string"
                  ? [{ id: fields.id, fields }]
                  : [],
              )
            : [];
          for (const record of restored) rows.set(record.id, record);
          if (rows === deleted) {
            manifests ??= new Map(state.deletions);
            for (const [key, manifest] of manifests)
              if (manifest.graph.some((ref) => ref.module === module && ref.id === id))
                manifests.set(key, {
                  ...manifest,
                  graph: manifest.graph.flatMap((ref) =>
                    ref.module === module && ref.id === id
                      ? restored.map(({ id }) => ({ module, id }))
                      : [ref],
                  ),
                });
          }
        }
        if (deleted) target.deletedRecords = deleted;
        if (manifests) state.deletions = manifests;
      });
    },
    async previewImportUndo(module, job, ids) {
      assertWebformCanRead();
      moduleExists(module);
      const history = isPicklistHistoryModule(module);
      if (history) await historyImportAccess(module);
      const acc = await accessFor();
      const store = moduleStore(module);
      const own = new Set(ids);
      const roots = [...own].flatMap((id) => {
        const row = store.records.get(id) ?? (history ? store.deletedRecords?.get(id) : undefined);
        const counts =
          row && (history ? row.fields.$historyImport === job : acc?.visible(module, row.fields));
        return row && (counts ?? true) ? [row] : [];
      });
      // One pass for all: each record is in one tree, those of the import are nobody's company.
      const trees = (
        history ? [] : cascadeTrees(state.modules, module, roots, picklistRelations)
      ).map(([root, ...rows]) => [
        root as CascadeRow,
        ...rows.filter((row) => row.module !== module || !own.has(row.record.id)),
      ]);
      const related: { module: string; count: number; label?: string }[] = [];
      const set = roots.map(({ id }) => `${module}:${id}`);
      let hidden = false;
      for (const [name, rows] of rowsByModule(trees.map((tree) => tree.slice(1)))) {
        // The stage and field histories are written by the service and belong to their record,
        // but not those that another file brought.
        const entries = isPicklistHistoryModule(name);
        const others = entries
          ? rows.filter(({ fields }) => fields.$historyImport && fields.$historyImport !== job)
          : rows;
        set.push(...others.map(({ id }) => `${name}:${id}`));
        const count = others.filter(({ fields }) => !acc || acc.visible(name, fields)).length;
        const label = entries ? { label: bundleFor(name).metadata.pluralLabel } : {};
        if (count) related.push({ module: name, count, ...label });
        if (count < others.length) hidden = true;
      }
      const refusal = history
        ? undefined
        : await refusalOf(async () => {
            const targets = roots.map(({ id }) => id);
            await assertRecordLevel(module, targets, "delete");
            await assertDeletable(module, targets, trees, job, true);
          });
      return {
        ...{ imported: roots.length, related },
        ...(hidden ? { hidden } : {}),
        ...(refusal ? { refusal } : {}),
        // Signed, so that nobody can find out a record they may not see by trying its id.
        fingerprint: createHmac("sha256", derivePurposeKey("import-undo"))
          .update(JSON.stringify([ctx.orgId, job, set.sort()]))
          .digest("hex"),
      };
    },
    async previewDelete(module, ids) {
      assertWebformCanRead();
      moduleExists(module);
      validateIds(ids);
      await assertRecordLevel(module, ids, "delete");
      const targets = [...new Set(ids)];
      const trees = cascadeTrees(
        state.modules,
        module,
        targets.map((id) => recordFor(module, id)),
        picklistRelations,
      );
      const related = rowsByModule(trees.map((tree) => tree.slice(1)));
      const acc = await accessFor();
      const refusal = await refusalOf(() => assertDeletable(module, targets, trees));
      return {
        related: [...related]
          .filter(([name]) => cascadeName(name) !== null)
          .map(([name, rows]) => ({
            module: name,
            // What the member may not read is part of the refusal, never of a number.
            count: rows.filter(({ fields }) => !acc || acc.visible(name, fields)).length,
          }))
          .filter(({ count }) => count > 0),
        ...(refusal ? { refusal } : {}),
      };
    },
    async delete(module, ids, writeOptions) {
      assertWebformCanMutate();
      if (isCadenceActor || isJourneyActor)
        throw new ForbiddenError(
          isJourneyActor
            ? "Journey actor cannot delete records"
            : "Cadence actor cannot delete records",
          "permission_denied",
        );
      assertModuleWritable(module);
      await assertRecordLevel(module, ids, "delete");
      // Deleting more than one record at once is the mass-delete tool (ADR 0017 §3, §4.6).
      if (new Set(ids).size > 1) {
        const deleter = await accessFor();
        if (deleter && !deleter.tool("massDelete", module))
          throw new ForbiddenError(undefined, "permission_denied");
      }
      moduleExists(module);
      validateIds(ids);
      const targets = [...new Set(ids)];
      const checked = cascadeTrees(
        state.modules,
        module,
        targets.map((id) => recordFor(module, id)),
        picklistRelations,
      );
      await assertDeletable(module, targets, checked, writeOptions?.importJobId);
      const known = new Set(checked.flatMap((tree) => tree.map((row) => row.record.id)));
      const operationId = randomUUID();
      let deleted: RecordSet[] = [];
      const write = () => {
        // Again without yielding: records may have changed, come or gone during the checks.
        const trees = cascadeTrees(
          state.modules,
          module,
          targets.map((id) => recordFor(module, id)),
          picklistRelations,
        );
        const rows = rowsByModule(trees);
        for (const [name, own] of rows) {
          if (dependentModule(name) && name !== module) continue;
          if (own.some((record) => !known.has(record.id))) throw new RecordsChangedError();
          for (const record of own)
            assertWritable(name, record, "delete", undefined, writeOptions?.importJobId);
        }
        // The stage history of a deal is no module that anything could listen to.
        deleted = [...rows]
          .filter(([name]) => cascadeName(name) !== null)
          .map(([name, own]) => deletedSet(name, own));
        // The undo of an import deletes one record after another, and it is one deletion.
        retainDeletions(recycleDependencies, trees, writeOptions?.importJobId ?? operationId);
        for (const [name, own] of rows)
          bundleFor(name).afterDelete?.(
            own.map((record) => record.id),
            hookContext,
          );
      };
      await observedAtomic(
        { module, mechanism: "delete", operationId },
        write,
        () => [],
        undefined,
        () => ({ deleted, restored: [] }),
      );
    },
  };
  const bound = concealingUnseen(schemaRecordService(ctx, service, schema), accessFor);
  return portalActor ? portalGuard(bound, portalActor) : bound;
}

const PORTAL_OPERATIONS = new Set(["portalSelect", "create", "update"]);

/**
 * The record service accepts the portal actor only for portal reads, the identity's own
 * Contact edit and Case create (ADR 0019a §4.3), and for a partner the records of its company and
 * the registration of a deal (ADR 0047); every other member throws.
 */
function portalGuard<T extends object>(
  service: T,
  { contactId, contactModule }: Pick<PortalActorRef, "contactId" | "contactModule">,
): T {
  const partner = contactModule === PARTNER_CONTACTS;
  const denied = () =>
    new ForbiddenError("Portal actor cannot perform this operation", "permission_denied");
  const deniedObject = new Proxy(
    {},
    { get: (_target, prop) => (prop === "then" ? undefined : () => Promise.reject(denied())) },
  );
  return new Proxy(service, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof prop === "string" && PORTAL_OPERATIONS.has(prop) && typeof value === "function") {
        if (prop === "create")
          return (module: string, ...rest: unknown[]) =>
            module === (partner ? DEAL_REGISTRATIONS : "Cases")
              ? value.call(target, module, ...rest)
              : Promise.reject(denied());
        if (prop === "update")
          return (module: string, id: string, ...rest: unknown[]) =>
            (
              partner
                ? portalReadable(module, contactModule)
                : module === "Contacts" && id === contactId
            )
              ? value.call(target, module, id, ...rest)
              : Promise.reject(denied());
        return value.bind(target);
      }
      if (prop === "then") return undefined;
      if (typeof value === "function") return () => Promise.reject(denied());
      if (value && typeof value === "object") return deniedObject;
      return value;
    },
  });
}

/** Internal lifecycle access for the server-side blob adapter; never a wire API. */
export function createFixtureAttachmentLifecycle(
  context: OrgContext,
  options?: FixtureRecordServiceOptions,
) {
  return createFixtureRecordService(context, options).attachmentLifecycle;
}

/** Read-only history facade sharing the tenant's atomic fixture state. */
export function createFixtureRecordHistoryService(
  context: OrgContext,
  options?: FixtureRecordServiceOptions,
): RecordHistoryService {
  return createFixtureRecordService(context, options).history;
}

/** Organization-bound tag facade sharing record transactions and lifecycle hooks. */
export function createFixtureTagService(
  context: OrgContext,
  options?: FixtureRecordServiceOptions,
): TagService {
  return createFixtureRecordService(context, options).tags;
}

/** Organization-bound recoverable deletion facade; transport is deliberately separate. */
export function createFixtureRecycleBinService(
  context: OrgContext,
  options?: FixtureRecordServiceOptions,
): RecycleBinService {
  return createFixtureRecordService(context, options).recycleBin;
}

export { filesOf } from "./files";
export { openRecordStore } from "./open-store";

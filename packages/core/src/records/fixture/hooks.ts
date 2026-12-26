import type { ValidationError } from "../../errors";
import type { BookingCalendar, BookingPreferences } from "../booking";
import type {
  FieldValue,
  PicklistOption,
  RecordData,
  RecordInput,
  RecordWriteOptions,
} from "../contract";
import type { CpqContext } from "../cpq/apply";
import type { Configured } from "../cpq/products";
import type { Tag } from "../tags";
import type { TaxDefinition } from "../tax";

export interface FixtureModuleStore {
  tags?: Map<string, Tag>;
  tagLinks?: Map<string, Set<string>>;
  /** Canonical rows partitioned out of active reads until restore or purge. */
  deletedRecords?: Map<string, RecordData>;
  deletedTagLinks?: Map<string, Set<string>>;
  idempotencyMap?: Map<string, string>;
  records: Map<string, RecordData>;
  nextId: bigint;
  nextAutoNumber?: bigint;
  /** Next number of each auto number field the organization added, by API name. */
  addedAutoNumbers?: Readonly<Record<string, bigint>>;
  attachmentCleanupIntents?: { attachmentId: string; storageKey: string | null }[];
}

/** Internal fixture access shared by synchronous module lifecycle hooks. */
export interface FixtureHookContext {
  registeredModules: readonly string[];
  /** Zone of the acting user; UTC when omitted. */
  timeZone?: string;
  /** Zone in which everybody reads the days of a record; UTC when omitted. */
  orgTimeZone?: string;
  /** The clock of the service; the time of the process when omitted. */
  now?: () => Date;
  moduleStore: (module: string) => FixtureModuleStore;
  /** For hooks that replace whole rows and never mutate a row in place. */
  replacingStore?: (module: string) => FixtureModuleStore;
  /** Rows of a module for reading only; `moduleStore` copies them for hooks that change rows. */
  rows?: (module: string) => ReadonlyMap<string, RecordData>;
  /** The organisation's taxes; the default list when omitted. */
  taxes?: () => readonly TaxDefinition[];
  /** Decimals of the home currency, in which documents are kept; 2 when omitted. */
  amountDecimals?: () => number;
  /** Price rules of the organization, and what their conditions are read with. */
  cpq?: () => CpqContext;
  /** Whether the writer may not see what products cost, so that no line may tell it. */
  unitPriceHidden?: () => boolean;
  /** Set by a preview, which wants to hear what the product rules did. */
  configured?: (result: Configured) => void;
  /** Products a price book is limited to; none means every product. */
  priceBookProducts?: (bookId: string) => readonly string[];
  /** The options a pick list has now, with what the organization made of them. */
  fieldOptions?: (module: string, apiName: string) => readonly PicklistOption[] | undefined;
  /** What services and appointments are checked against. */
  booking?: () => BookingRules;
  /** Stored lines this write copies from another record (conversion); taxes and prices stay. */
  copiedLines?: readonly unknown[];
}

export interface BookingRules {
  /** Rows of a module for reading only; `moduleStore` copies them for hooks that change rows. */
  records: (module: string) => ReadonlyMap<string, RecordData>;
  now: Date;
  /** Rows of a file, which may tell of work that is already done. */
  imported: boolean;
  preferences: BookingPreferences;
  calendar: BookingCalendar;
  /** Whether the user still belongs to the organization. */
  isMember: (userId: string) => boolean;
}

export function bookingRules(ctx: FixtureHookContext): BookingRules {
  if (!ctx.booking) throw new Error("This write has no booking rules.");
  return ctx.booking();
}

/** What a computed value may depend on besides the record and the clock. */
export interface ReadSettings {
  preferences: BookingPreferences;
  timeZone: string;
  /** For values that are the same for everybody. */
  orgTimeZone?: string;
}

export interface FixtureModuleHooks {
  applyRules?: (
    fields: Record<string, FieldValue>,
    input: RecordInput,
    previous: Readonly<Record<string, FieldValue>> | undefined,
    ctx: FixtureHookContext,
    options?: RecordWriteOptions,
  ) => void;
  /** Required fields that may stay empty for this record's field values. */
  optionalFields?: (fields: Readonly<Record<string, FieldValue>>) => readonly string[];
  readRecord?: (record: RecordData, now: Date, settings?: ReadSettings) => RecordData;
  /** Every field that `readRecord` may give another value; a list compares the others as stored. */
  readFields?: readonly string[];
  afterWrite?: (
    record: RecordData,
    previous: RecordData | undefined,
    ctx: FixtureHookContext,
  ) => void;
  /** The record and what `delete-cascade.ts` deletes with it are gone; remove nothing here. */
  afterDelete?: (ids: readonly string[], ctx: FixtureHookContext) => void;
  /** Transfer children on staged stores, before generic lookup reassignment. */
  transferMergedRecords?: (
    ids: readonly string[],
    masterId: string,
    ctx: FixtureHookContext,
  ) => void;
  afterSeed?: (ctx: FixtureHookContext) => void;
  orderRows?: (rows: RecordData[]) => void;
  /** Why this record can be in no merge; such records are no duplicates either. */
  mergeRefusal?: (record: RecordData, ctx: FixtureHookContext) => ValidationError | null;
  /** Fields that are never taken from a duplicate. */
  mergeFixedFields?: readonly string[];
  /** Values that go with those taken from a record of the group. */
  mergeValues?: (
    master: Readonly<Record<string, FieldValue>>,
    source: (field: string) => Readonly<Record<string, FieldValue>> | undefined,
  ) => Record<string, FieldValue>;
  /** Delete these related rows when their parent is removed by a merge. */
  mergeRelatedRecords?: readonly { module: string; field: string }[];
}

import type { FormatOptions } from "@crm/core/format";
import type {
  ConversionTarget,
  CurrencyDefinition,
  FieldDefinition,
  FieldValue,
  ModuleApiName,
  ModuleMetadata,
  RecordData,
  RecordId,
  RecordInput,
} from "@crm/core/records";
import type { ComponentType, ReactNode } from "react";
import type { BusinessCardField } from "@/components/records/detail/business-card";
import type { DetailSection } from "@/components/records/detail/details-card";
import type { RecordCommand, RecordMenuGroup } from "@/components/records/detail/record-header";
import type { TimelineFilterOption, TimelineSubtab } from "@/components/records/detail/timeline";
import type { FormRules } from "@/components/records/form/form-model";
import type { FilterGroup } from "@/components/records/list/filter-panel";
import type { ModuleListScreenConfig } from "@/components/records/list/module-list-screen";
import type { Icon } from "@/components/ui/icon";
import type { ModuleKey } from "@/components/ui/later-module";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";

export type RelatedListControlType = "button" | "split-button" | "select" | "icon-button";

export interface ModuleMergeDefinition {
  criterionFields: readonly string[];
  matchingColumns: readonly string[];
  /** Fields that always keep the value of the master record; the page offers no choice. */
  fixedFields?: readonly string[];
  /** Only records in an open stage can be merged. */
  openStagesOnly?: boolean;
}

export interface RelatedListControlDefinition {
  id: string;
  label: string;
  type: RelatedListControlType;
  moduleKey?: ModuleKey | "M2";
  moreModuleKey?: ModuleKey | "M2";
  icon?: Icon | ((props: import("react").SVGProps<SVGSVGElement>) => import("react").ReactNode);
  position?: "right" | "after-title";
  options?: readonly { id: string; label: string; onAction?: () => void }[];
  onAction?: () => void;
}

export interface RelatedListActivityColumnDefinition {
  id: string;
  title: string;
  count: number;
  emptyText: string;
  icon?: Icon | ((props: import("react").SVGProps<SVGSVGElement>) => import("react").ReactNode);
}

export interface RelatedListTableColumnDefinition {
  id: string;
  label: string;
  cellKind?: "recordLink" | "emailLink" | "phoneAction";
}

export interface RelatedListTableRowDefinition {
  id: string;
  cells: Readonly<Record<string, string>>;
  recordLink?: { href: string };
  emailLink?: { href: string };
  phoneAction?: { moduleKey?: ModuleKey };
}

export interface RelatedListRailLinksGroupDefinition {
  title: string;
  addLink: {
    id: string;
    label: string;
    moduleKey: ModuleKey;
  };
}

export interface RelatedListRailChromeDefinition {
  organizeAriaLabel: string;
  linksGroup?: RelatedListRailLinksGroupDefinition;
}

export interface RelatedListBodyContext {
  record?: RecordData;
  module?: ModuleApiName;
  parentMetadata?: ModuleMetadata & { revision?: string };
  orgSlug: string;
  recordPath: (module: ModuleApiName, recordId: RecordId) => string;
  /** Opens another page, such as the form of a new record of the list. */
  navigate?: (path: string) => void;
}

export interface RelatedListDefinition {
  /** Listed module for a card made by a lookup. Standard cards use the shared catalogue. */
  columnModule?: ModuleApiName;
  /** Storage key when the screen ID is shared with a case-distinct lookup. */
  columnKey?: string;
  /**
   * The reference record page has no such list: it is offered only on a record that has entries
   * (or, for ad attribution, once the organization has campaigns to attribute to).
   */
  onlyWhenUsed?: boolean;
  /** Replaces the whole card (header included); return null or undefined to use the generic card. */
  /**
   * The list shows records linked many-to-many to this module: the record page adds the count
   * and leaves the list out for members who cannot view the module.
   */
  linkedModule?: ModuleApiName;
  /** Address of the linked records where a field makes the list; the module otherwise. */
  linkedList?: string;
  /** The title is shown as an administrator typed it. */
  typedTitle?: boolean;
  renderCard?: (
    context: RelatedListBodyContext & { definition: RelatedListDefinition },
  ) => ReactNode;
  /** Return null or undefined to use the generic body; render hook-based bodies as elements. */
  renderBody?: (
    context: RelatedListBodyContext & { definition: RelatedListDefinition },
  ) => ReactNode;
  showEmptyTable?: boolean;
  id: string;
  title: string;
  moduleKey: ModuleKey | "M2";
  order: number;
  targetId: string;
  countBadge?: number | string;
  railAction?: {
    id: string;
    label: string;
    moduleKey?: ModuleKey | "M2";
    onAction?: () => void;
  };
  upperControls?: readonly RelatedListControlDefinition[];
  emptyStateText?: string;
  loadingText?: string;
  activityColumns?: readonly RelatedListActivityColumnDefinition[];
  subtabs?: readonly { id: string; label: string }[];
  subtabRowEndControl?: RelatedListControlDefinition;
  tableColumns?: readonly RelatedListTableColumnDefinition[];
  tablePreviewRows?: readonly RelatedListTableRowDefinition[];
  /**
   * Lookup field on the related module that points back to the record owning this card.
   * Module-owned body builders use it to filter the record service.
   */
  recordFilterField?: string;
  notesShowMore?: boolean;
  socialLinks?: readonly { id: string; label: string; moduleKey?: ModuleKey | "M2" }[];
  socialGuidance?: string;
  introductoryText?: string;
  bodyAction?: {
    id: string;
    label: string;
    moduleKey?: ModuleKey | "M2";
    onAction?: () => void;
  };
}

export interface StatusRibbonSectionProps {
  module: ModuleApiName;
  recordId: string;
  field: FieldDefinition;
  value: string | null;
  onValueChange: (value: string | null | undefined) => void;
  /** The viewer may not change the record (record access or a pending approval). */
  readOnly?: boolean;
  /** Asked before a change is saved; throws to refuse it. */
  beforeSave?: (input: RecordInput) => Promise<void>;
}

export type ModuleRecordDetailPaths = {
  defaultList: (orgSlug: string, module: ModuleApiName) => string;
  record: (orgSlug: string, module: ModuleApiName, recordId: RecordId) => string;
  edit: (orgSlug: string, module: ModuleApiName, recordId: RecordId) => string;
  clone: (orgSlug: string, module: ModuleApiName, recordId: RecordId) => string;
  merge: (orgSlug: string, module: ModuleApiName, recordId: RecordId) => string;
};

export type ModuleRecordDetailScreenProps = {
  orgSlug: string;
  recordId: RecordId;
  paths: ModuleRecordDetailPaths;
  definition: ModuleScreenDefinition;
};

/** Only presentation rules absent from service metadata belong here. */
/** A confirmation a header command opens; the screen draws the dialog and runs `onConfirm`. */
export interface HeaderConfirmRequest {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
  /** Records the question is about, listed under the message as links. */
  links?: readonly { label: string; href: string }[];
}

export interface ModuleScreenDefinition {
  apiName: ModuleApiName;
  tab: string;
  singularLabel: string;
  pluralLabel: string;
  pageTitle: string;
  navigation: { id: string; icon: Icon; group?: "sales" | "activities" | "flat" | "prm" };
  search?: { secondaryFields: readonly string[] };
  list: ModuleListScreenConfig;
  listCurrencyCode: string;
  searchColumns?: readonly string[];
  merge?: ModuleMergeDefinition;
  buildFilterGroups: (input: {
    fields: readonly FieldDefinition[];
    users: readonly { userId: string; name: string; email?: string }[];
    linkField: string;
    currencyCode: string;
  }) => readonly FilterGroup[];
  form: {
    variant?: "activity";
    rules: FormRules;
    /** Screen column order when service layout columns do not match the reference form. */
    fallbackColumns?: Readonly<Record<string, readonly (readonly string[])[]>>;
    inventoryChrome?: boolean;
    /** Inventory footer sits on the bottom edge of the form view. */
    inventoryFooterPinned?: boolean;
    /** Edit-route `intent` query values a record action opens the form with. */
    editIntents?: Readonly<
      Record<string, { set?: Readonly<Record<string, FieldValue>>; focus?: string }>
    >;
    profileImageLaterModule?: ModuleKey;
    profileImageIcon?: ComponentType<import("react").SVGProps<SVGSVGElement>>;
    /**
     * Pickers that target this module draw the reference-observed record-picker chrome
     * (`accounts-form.md` › Parent Account lookup). Omitted keeps the shared interim picker.
     */
    recordPickerChrome?: "observed";
  };
  detail: {
    headerCurrency?: boolean;
    header: (
      record: RecordData,
      context?: {
        orgSlug?: string;
        currency?: CurrencyDefinition;
        currencySymbol?: string;
        format?: FormatOptions;
      },
    ) => {
      title: string;
      subtitle?: string;
      subtitleLaterModule?: ModuleKey;
      subtitleHref?: string;
      portraitIcon?: ComponentType<import("react").SVGProps<SVGSVGElement>>;
      hasPortrait?: boolean;
      recordNavigation?: boolean;
      /** Title drawn as a link (path built by the module) followed by a plain module suffix. */
      titleSuffix?: string;
    };
    /**
     * Activities variant (MEP-591): no related-list rail or rail toggle, the update label in
     * the tab row, and the relation panel to the right of the overview.
     */
    layout?: "activity";
    /** Small static glyph before the title (activities variant). */
    titleGlyph?: Icon;
    /**
     * Replaces the default header Edit command (and `headerCommands`) when set.
     * `save` patches the record; `editHref` is the edit form path.
     */
    buildHeaderCommands?: (
      record: RecordData,
      actions: {
        editHref: string;
        orgSlug?: string;
        save: (input: RecordInput) => Promise<void>;
        navigate: (href: string) => void;
        confirm: (request: HeaderConfirmRequest) => void;
        text?: (key: MessageKey, values?: MessageValues) => string;
        /** Opens a window of the module's own; it gets what closes it. */
        dialog?: (content: (close: () => void) => ReactNode) => void;
        /** Makes the target document; resolves to its id. */
        convertTo?: (target: ConversionTarget) => Promise<string>;
        /** What the document may still be converted to; unknown while it loads. */
        convertTargets?: readonly ConversionTarget[];
        /** Lists records of another module through the screen's record service. */
        findRecords?: import("./quotes/quote-invoices").FindRecords;
      },
    ) => readonly RecordCommand[];
    /** Commands beside the default ones that depend on the record. */
    recordCommands?: (
      record: RecordData,
      module: ModuleMetadata,
      dialog: (content: (close: () => void) => ReactNode) => void,
    ) => readonly RecordCommand[];
    /** Extra card rendered between the business card and the details card. */
    BetweenCards?: ComponentType<{ record: RecordData }>;
    /** Right-hand panel of the activities variant (300 px, white). */
    SidePanel?: ComponentType<{ record: RecordData; orgSlug: string }>;
    hasPortrait?: boolean;
    portraitAppearance?: "tile" | "inline" | "initial";
    recordNavigation?: boolean;
    portraitIcon?: ComponentType<import("react").SVGProps<SVGSVGElement>>;
    headerCommands?: readonly RecordCommand[];
    businessCard: (module: ModuleMetadata, record: RecordData) => BusinessCardField[];
    sections: (module: ModuleMetadata, record: RecordData) => DetailSection[];
    inlineEditable: (field: FieldDefinition) => boolean;
    lastUpdate: (record: RecordData, now: Date, format: FormatOptions) => string | null;
    /**
     * AD-35 / D-35: `tab-row` draws the update label at the far right of the Overview/Timeline row
     * with its clock glyph. Omitted keeps it at the top of the overview (Module 1).
     */
    lastUpdatePlacement?: "tab-row";
    moreOptions: (handlers: {
      onEdit?: () => void;
      onClone: () => void;
      onDelete: () => void;
      onFindMergeDuplicates?: () => void;
      onPrintPreview?: () => void;
      /** Opens the print page with the browser's own print window, which can write a PDF file. */
      onExportPdf?: () => void;
      onEnrollCadence?: () => void;
    }) => RecordMenuGroup[];
    deleteTitle: string;
    deleteMessage: string;
    loadingAttributes?: Readonly<Record<string, boolean>>;
    statusRibbon?: {
      field: string;
      readValue: (value: FieldValue | undefined) => string | null;
      component: ComponentType<StatusRibbonSectionProps>;
    };
    timeline: {
      subtabs: readonly TimelineSubtab[];
      modules: readonly TimelineFilterOption[];
      sources: readonly TimelineFilterOption[];
      normalizeEventKind: (kind: string) => string;
    };
    relatedLists?: readonly RelatedListDefinition[];
    linkedContactSummary?: boolean;
    relatedListRail?: RelatedListRailChromeDefinition;
  };
}

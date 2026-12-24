import type { FieldDefinition, ModuleMetadata, RecordData } from "@crm/core/records";
import { isMadeModule, type MadeModuleName, madePluralLabel } from "@crm/core/records/made-modules";
import type { DetailSection } from "@/components/records/detail/details-card";
import type { FormRules } from "@/components/records/form/form-model";
import type { Icon } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";
import {
  moduleCreatePath,
  moduleDraftsPath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
  moduleTab,
} from "@/lib/crm-paths";
import { buildAccountsRecordMoreMenuGroups } from "../accounts/accounts-record-more-options";
import {
  ACCOUNTS_TIMELINE_MODULE_OPTIONS,
  ACCOUNTS_TIMELINE_SOURCE_OPTIONS,
  ACCOUNTS_TIMELINE_SUBTABS,
  normalizeAccountsEventKind,
} from "../accounts/accounts-timeline";
import { isLeadInlineEditable } from "../leads/leads-inline-edit";
import { formatLeadsLastUpdateLabel } from "../leads/leads-last-update";
import type { ModuleScreenDefinition, RelatedListDefinition } from "../types";
import { buildInventoryDetailSections, inventoryBusinessCard } from "./detail-sections";
import { buildInventoryFilterGroups } from "./filters";
import { inventoryRail } from "./related-lists";

type InventoryModule =
  | "Sales_Orders"
  | "Purchase_Orders"
  | "Vendors"
  | "Price_Books"
  | "Services__s"
  | "Appointments__s"
  | "Partner_Companies"
  | "Partner_Contacts"
  | "Deal_Registrations"
  | "Projects"
  | MadeModuleName;
type HeaderCommands = NonNullable<ModuleScreenDefinition["detail"]["buildHeaderCommands"]>;

/** Never typed into a form: the service writes them, or another control owns them. */
export const INVENTORY_OMITTED_FIELDS = [
  "Created_By",
  "Modified_By",
  "Created_Time",
  "Modified_Time",
  "id",
  "Last_Activity_Time",
  "Locked__s",
  "Connected_To__s",
  "Tag",
  "nearby_distance__s",
  "Unsubscribed_Mode",
  "Unsubscribed_Time",
  "SO_Number",
  "Discount_Percentage",
  "Header_Tax",
  "Header_Tax_Rates",
] as const;
/** Address texts are composed; totals are calculated. */
const NOT_INLINE: readonly string[] = [
  ...INVENTORY_OMITTED_FIELDS,
  "Sub_Total",
  "Grand_Total",
  "Record_Image",
];
const CURRENCY = "TRY";

export interface InventoryScreen {
  apiName: InventoryModule;
  navigation: { id: string; icon: Icon };
  /** The field that names a record, and its label. */
  title: { field: string; label: string };
  searchColumns: readonly string[];
  sortFieldLabels: readonly string[];
  /** Orders offer no mass transfer, delete or update on the list, as observed. */
  massActions: boolean;
  empty?: ModuleScreenDefinition["list"]["emptyState"];
  form: Omit<FormRules, "owner">;
  businessCard: readonly string[];
  subforms?: Readonly<Record<string, (record: RecordData, title: string) => DetailSection>>;
  headerCommands?: HeaderCommands;
  /** Fields that only make sense together, or that have a window of their own. */
  notInline?: readonly string[];
  /** Sections after those of the layout. */
  extraSections?: (record: RecordData) => DetailSection[];
  quickCreate?: ModuleScreenDefinition["list"]["quickCreate"];
  createDialog?: ModuleScreenDefinition["list"]["createDialog"];
  relatedLists: readonly RelatedListDefinition[];
}

/** Everything the four stock modules have in common; the shared screens do the rest. */
export function inventoryScreenDefinition(screen: InventoryScreen): ModuleScreenDefinition {
  const { apiName, title } = screen;
  const { singular, plural } = isMadeModule(apiName)
    ? { singular: apiName, plural: madePluralLabel(apiName) }
    : english.metadata.modules[apiName];
  const { chrome, actions } = english.records;
  const filterGroups = (input: Parameters<ModuleScreenDefinition["buildFilterGroups"]>[0]) =>
    buildInventoryFilterGroups(apiName, input);
  return {
    apiName,
    tab: moduleTab(apiName),
    singularLabel: singular,
    pluralLabel: plural,
    pageTitle: plural,
    navigation: { ...screen.navigation, group: "flat" },
    list: {
      module: apiName,
      linkField: title.field,
      linkFieldLabel: title.label,
      pluralLabel: plural,
      singularLabel: singular,
      createLabel: `Create ${singular}`,
      filterTitle: `Filter ${plural} by`,
      filterGroups: filterGroups({
        fields: [],
        users: [],
        linkField: title.field,
        currencyCode: CURRENCY,
      }),
      sortFieldLabels: screen.sortFieldLabels,
      pinnedViews: [`All ${plural}`],
      ...(screen.empty ? { emptyState: screen.empty } : {}),
      badgeColumn: false,
      cellCurrencyCode: CURRENCY,
      ...(screen.createDialog ? { createDialog: screen.createDialog } : {}),
      ...(screen.quickCreate ? { quickCreate: screen.quickCreate } : {}),
      inventory: {
        actions: [
          ...(screen.massActions
            ? [
                { id: "mass-transfer", label: chrome.massTransfer },
                { id: "mass-delete", label: actions.massDelete },
                { id: "mass-update", label: actions.massUpdate },
              ]
            : []),
          { id: "tags", label: actions.manageTags },
          { id: "drafts", label: chrome.drafts },
          ...(isMadeModule(apiName) ? [{ id: "mass-email", label: chrome.massEmail }] : []),
          {
            id: "export",
            label: isMadeModule(apiName)
              ? `Export ${plural}`
              : english.records.transfer.exportItem[apiName],
          },
          {
            id: "print",
            label: chrome.printView,
            submenuIndicator: true,
            submenu: [{ id: "print-default", label: chrome.printDefault }],
          },
        ],
      },
      paths: {
        defaultList: moduleListDefaultPath,
        customList: moduleListCustomPath,
        record: moduleRecordPath,
        create: moduleCreatePath,
        drafts: moduleDraftsPath,
      },
    },
    listCurrencyCode: CURRENCY,
    searchColumns: screen.searchColumns,
    buildFilterGroups: filterGroups,
    form: { rules: { owner: "Owner", initialFocus: "Owner", ...screen.form } },
    detail: {
      header: (record: RecordData) => ({
        title:
          typeof record.fields[title.field] === "string" ? String(record.fields[title.field]) : "",
        hasPortrait: false,
        recordNavigation: true,
      }),
      hasPortrait: false,
      recordNavigation: true,
      ...(screen.headerCommands ? { buildHeaderCommands: screen.headerCommands } : {}),
      businessCard: inventoryBusinessCard(screen.businessCard),
      sections: (module: ModuleMetadata, record: RecordData) => [
        ...buildInventoryDetailSections(module, record, screen.subforms),
        ...(screen.extraSections?.(record) ?? []),
      ],
      inlineEditable: (field: FieldDefinition) =>
        field.dataType !== "subform" &&
        !NOT_INLINE.includes(field.apiName) &&
        !screen.notInline?.includes(field.apiName) &&
        isLeadInlineEditable(field),
      lastUpdate: formatLeadsLastUpdateLabel,
      lastUpdatePlacement: "tab-row",
      moreOptions: (handlers) => buildAccountsRecordMoreMenuGroups(handlers, singular),
      deleteTitle: `Delete ${singular}`,
      deleteMessage: `Are you sure you want to delete this ${singular}?`,
      relatedLists: screen.relatedLists,
      relatedListRail: inventoryRail(singular),
      timeline: {
        subtabs: ACCOUNTS_TIMELINE_SUBTABS,
        modules: ACCOUNTS_TIMELINE_MODULE_OPTIONS,
        sources: ACCOUNTS_TIMELINE_SOURCE_OPTIONS,
        normalizeEventKind: normalizeAccountsEventKind,
      },
    },
  };
}

/** The shared Print Preview and Edit buttons of a document. */
export const documentCommands = ({
  editHref,
  printHref,
}: Pick<Parameters<HeaderCommands>[1], "editHref" | "printHref">): ReturnType<HeaderCommands> => [
  ...(printHref
    ? [
        {
          id: "print-preview",
          label: english.records.actions.printPreview,
          variant: "secondary" as const,
          href: printHref,
        },
      ]
    : []),
  {
    id: "edit",
    label: english.common.actions.edit,
    variant: "secondary" as const,
    href: editHref,
  },
];

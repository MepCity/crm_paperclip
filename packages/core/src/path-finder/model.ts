import type { Criteria, FieldDefinition } from "../records/contract";

export const TOUCHPOINT_TYPES = [
  "record_create",
  "record_edit",
  "email_sent",
  "record_conversion",
  "webform_submission",
  "incoming_call",
  "outgoing_call",
] as const;
export type Touchpoint = (typeof TOUCHPOINT_TYPES)[number];

export interface PathFinderTouchpoint {
  id: string;
  type: Touchpoint;
  module: string;
  layout: string | null;
  criteria: Criteria | null;
  identifiers: readonly string[];
}

export interface TrackingStage {
  id: string;
  name: string;
  description: string;
  end: boolean;
  touchpoints: readonly PathFinderTouchpoint[];
}

export interface FinderConfiguration {
  name: string;
  description: string;
  stages: readonly TrackingStage[];
}

export interface FinderSummary {
  id: string;
  name: string;
  status: PathFinder["status"];
  updatedAt: string;
  updatedBy: string | null;
  activeVersion: number | null;
  currentRecords: number;
}

export interface FinderDetail extends FinderSummary, FinderConfiguration {
  limited: boolean;
}

export interface TouchpointModule {
  label: string;
  fields: readonly FieldDefinition[];
  layouts: readonly { id: string; name: string }[];
}

export const DEFAULT_IDENTIFIERS = ["Email", "Phone", "Mobile", "Secondary_Email", "id"];

export function stagesOf(stages: readonly (PathFinderStage | TrackingStage)[]): TrackingStage[] {
  return stages.map((stage) => {
    if (!("module" in stage)) return stage;
    const criteria = stage.filters.map(({ field, value }) => ({
      field,
      value,
      comparator: "equal" as const,
    }));
    return {
      id: stage.id,
      name: stage.name,
      description: "",
      end: /^(Deal Closed|Sales Order (Delivered|Cancelled)|Invoice (Delivered|Cancelled))/.test(
        stage.name,
      ),
      touchpoints: stage.touchpoints.map((type, index) => ({
        id: `${stage.id}_${index + 1}`,
        type,
        module: stage.module,
        layout: null,
        criteria:
          criteria.length > 1 ? { groupOperator: "and", group: criteria } : (criteria[0] ?? null),
        identifiers: stage.identifiers,
      })),
    };
  });
}

export interface PathFinderStage {
  id: string;
  name: string;
  /** API name of the module whose records reach the stage. */
  module: string;
  /** Any of these is enough. */
  touchpoints: readonly Touchpoint[];
  /** All of these have to match. */
  filters: readonly { field: string; value: string }[];
  /** Fields that tell which customer a record belongs to. */
  identifiers: readonly string[];
}

export interface PathFinder {
  id: string;
  name: string;
  status: "draft" | "active" | "inactive";
  stages: readonly PathFinderStage[];
  updatedAt: string;
}

const PERSON = DEFAULT_IDENTIFIERS;
const DEAL = ["Contact_Name", "id", "Account_Name"];
type Draft = Omit<PathFinderStage, "id">;
const ON_CHANGE: readonly Touchpoint[] = ["record_create", "record_edit"];

const byValue = (
  module: string,
  field: string,
  identifiers: readonly string[],
  stages: readonly (readonly [name: string, value: string])[],
): Draft[] =>
  stages.map(([name, value]) => ({
    name,
    module,
    touchpoints: ON_CHANGE,
    filters: [{ field, value }],
    identifiers,
  }));

const created = (
  name: string,
  module: string,
  identifiers: readonly string[],
  filters: PathFinderStage["filters"] = [],
): Draft => ({
  name,
  module,
  touchpoints: ["record_create"],
  filters,
  identifiers,
});

const inventory = (source: string) => ["id", "Contact_Name", "Account_Name", source];
const ORDER_STATES = ["Created", "Approved", "Delivered", "Cancelled"] as const;

/** The draft every new organization starts with. */
export const READY_PATH_FINDER: Pick<PathFinder, "name" | "stages"> = {
  name: "Sales Journey (Default Path Finder)",
  stages: (
    [
      created("Lead Created", "Leads", PERSON),
      ...byValue("Leads", "Lead_Status", PERSON, [
        ["Lead Attempted to Contact", "Attempted to Contact"],
        ["Lead Contact in Future", "Contact in Future"],
        ["Lead Contacted", "Contacted"],
        ["Junk Lead", "Junk Lead"],
        ["Lost Lead", "Lost Lead"],
        ["Lead Not Contacted", "Not Contacted"],
        ["Lead Pre-Qualified", "Pre-Qualified"],
        ["Lead Not Qualified", "Not Qualified"],
      ]),
      {
        name: "Email Sent",
        module: "Leads",
        touchpoints: ["email_sent"],
        filters: [],
        identifiers: ["id", "Email"],
      },
      created("Contact Created", "Contacts", ["id", "Full_Name", "Email", "Phone", "Account_Name"]),
      created("Deal Created - Existing Business", "Deals", DEAL, [
        { field: "Type", value: "Existing Business" },
      ]),
      created("Deal Created - New Business", "Deals", DEAL, [
        { field: "Type", value: "New Business" },
      ]),
      ...byValue("Deals", "Stage", DEAL, [
        ["Deal Closed Won", "Closed Won"],
        ["Deal Closed Lost", "Closed Lost"],
        ["Deal Closed Lost to Competition", "Closed Lost to Competition"],
        ["Negotiation/Review", "Negotiation/Review"],
        ["Proposal/Price Quote", "Proposal/Price Quote"],
        ["Identify Decision Makers", "Id. Decision Makers"],
        ["Value Proposition", "Value Proposition"],
        ["Needs Analysis", "Needs Analysis"],
        ["Qualification", "Qualification"],
      ]),
      ...byValue(
        "Quotes",
        "Quote_Stage",
        inventory("Deal_Name"),
        [
          "Draft",
          "Negotiation",
          "Delivered",
          "On Hold",
          "Confirmed",
          "Closed Won",
          "Closed Lost",
        ].map((value) => [`Quote ${value}`, value] as const),
      ),
      ...byValue(
        "Sales_Orders",
        "Status",
        inventory("Deal_Name"),
        ORDER_STATES.map((value) => [`Sales Order ${value}`, value] as const),
      ),
      ...byValue(
        "Invoices",
        "Status",
        inventory("Sales_Order"),
        ORDER_STATES.map((value) => [`Invoice ${value}`, value] as const),
      ),
    ] satisfies Draft[] as Draft[]
  ).map((stage, index) => ({ id: `stage_${index + 1}`, ...stage })),
};

export interface FinderReports {
  states: { id: string; name: string }[];
  paths: { states: string[]; count: number }[];
  hasMorePaths?: boolean;
  flows: { from: string; to: string; count: number }[];
}

export interface TrailVisit {
  id: string;
  stage: string;
  occurredAt: string;
  module: string | null;
  recordId: string | null;
}

export interface TrailSummary {
  id: string;
  startedAt: string;
  previous: string | null;
  current: TrailVisit;
}

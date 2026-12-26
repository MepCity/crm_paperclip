import { z } from "zod";
import { type AudienceSubject, audienceSchema } from "../audience/model";
import type { CanvasDefinition } from "../canvas/model";
import { webAddress } from "../web-tabs/model";

/** People a home design can be shared with besides the usual audience. */
export const EXTRA_HOME_AUDIENCES = ["territory", "subordinates"] as const;

/** Shared with the browser. A switched-off page counts like any other. */
export const HOME_LIMITS = {
  name: 100,
  description: 500,
  title: 100,
  components: 20,
  perRole: 5,
  perProfile: 5,
  text: 20_000,
  links: 20,
} as const;

/** The home pages that exist without anybody building one. */
export const READY_HOME_PAGES = ["start", "classic", "own", "manager"] as const;
export type ReadyHomePage = (typeof READY_HOME_PAGES)[number];
/** Where the components of the ready-made manager's page are found. */
export const MANAGER_HOME_DASHBOARD = "manager-home";
/**
 * The setup introduction (`start`) as a home page. The reference CRM has it on no page of its
 * chooser, so it is off; people whose last page it was see the page they would begin with.
 */
export const HOME_INTRODUCTION: boolean = false;

/** A page of this application (`/crm/…`) or an http or https address. */
export const isHomeLink = (url: string): boolean =>
  /^\/(?![/\\])/.test(url) ? !/[\s\\]/.test(url) : webAddress(url) !== null;

const id = z.string().min(1).max(100);
const place = {
  /** Unique within its page. */
  id,
  /** Replaces the name the component has by itself; empty keeps that name. */
  title: z.string().trim().max(HOME_LIMITS.title).default(""),
  /** Twelfths of the width, and rows of the grid. */
  width: z.number().int().min(2).max(12),
  height: z.number().int().min(1).max(6),
};

/**
 * A component names what it shows and never holds numbers or records: these are read with the
 * rights of whoever looks at the page.
 */
export const homeComponentSchema = z.discriminatedUnion("kind", [
  z.object({ ...place, kind: z.literal("dashboard"), dashboardId: id, componentId: id }),
  z.object({
    ...place,
    kind: z.literal("view"),
    module: id,
    viewId: id,
    canvasId: z.uuid().optional(),
  }),
  z.object({ ...place, kind: z.literal("widget"), widgetId: z.uuid() }),
  z.object({ ...place, kind: z.literal("query"), queryId: z.uuid() }),
  z.object({ ...place, kind: z.literal("report"), reportId: id }),
  z.object({ ...place, kind: z.literal("activities") }),
  z.object({ ...place, kind: z.literal("pipeline") }),
  z.object({ ...place, kind: z.literal("kiosk"), placeId: id }),
  z.object({ ...place, kind: z.literal("text"), html: z.string().max(HOME_LIMITS.text) }),
  z.object({
    ...place,
    kind: z.literal("links"),
    links: z
      .array(
        z.object({
          label: z.string().trim().min(1).max(100),
          url: z.string().trim().max(2000).refine(isHomeLink),
        }),
      )
      .min(1)
      .max(HOME_LIMITS.links),
  }),
]);
export type HomeComponent = z.infer<typeof homeComponentSchema>;
export type HomeComponentKind = HomeComponent["kind"];

export const homeComponentsSchema = z
  .array(homeComponentSchema)
  .max(HOME_LIMITS.components)
  .refine((list) => new Set(list.map((item) => item.id)).size === list.length);

export const homePageInputSchema = z.object({
  name: z.string().trim().min(1).max(HOME_LIMITS.name),
  description: z.string().trim().max(HOME_LIMITS.description),
  components: homeComponentsSchema,
  subjects: audienceSchema,
});
export type HomePageInput = z.infer<typeof homePageInputSchema>;

export interface HomePage extends HomePageInput {
  /** `manager` for the ready-made page, which is offered by role and shared with nobody else. */
  id: string;
  subjects: AudienceSubject[];
  enabled: boolean;
  revision: number;
  /** Null for a ready-made page nobody has changed. */
  createdBy: string | null;
  createdAt: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

/** The days whose open activities are listed; what is overdue is listed with each of them. */
export const HOME_PERIODS = ["today", "this-week", "next-week", "next-7-days"] as const;
export type HomePeriod = (typeof HOME_PERIODS)[number];
/** What the list of open activities holds, in the order of its menu of columns. */
export const HOME_ACTIVITY_KINDS = ["tasks", "meetings", "appointments", "calls"] as const;
export type HomeActivityKind = (typeof HOME_ACTIVITY_KINDS)[number];
/** How a person left the list of their open activities. */
export const homeActivitiesSchema = z.object({
  period: z.enum(HOME_PERIODS).default("today"),
  hideOverdue: z.boolean().default(false),
  overdueLast: z.boolean().default(false),
  allDayFirst: z.boolean().default(false),
  /** The fields told about each kind besides its name and time; the standard ones when absent. */
  columns: z.partialRecord(z.enum(HOME_ACTIVITY_KINDS), z.array(id).max(50)).default({}),
});
export type HomeActivities = z.infer<typeof homeActivitiesSchema>;
export const HOME_ACTIVITIES: HomeActivities = homeActivitiesSchema.parse({});

/** Records on one page of a list, as in the record lists. */
export const HOME_PAGE_SIZES = [10, 20, 30, 40, 50, 100] as const;
/** The views the task list of the classic page can show, in the order of its chooser. */
export const HOME_TASK_VIEWS = [
  "my-open-tasks",
  "my-tasks",
  "my-today-overdue-tasks",
  "my-today-s-tasks",
  "my-closed-tasks",
  "my-next-7-days-overdue-tasks",
  "my-overdue-tasks",
  "my-tomorrow-s-tasks",
] as const;
export type HomeTaskView = (typeof HOME_TASK_VIEWS)[number];
/** How a person set up one list of a home page; what is absent is as its view has it. */
export const homeListSchema = z.object({
  columns: z.array(id).min(1).max(50).optional(),
  perPage: z.literal(HOME_PAGE_SIZES).optional(),
  /** Cuts long values off instead of wrapping them. */
  clip: z.boolean().optional(),
  widths: z
    .record(id, z.number().int().min(80).max(800))
    .refine((widths) => Object.keys(widths).length <= 50)
    .optional(),
  /** Of the task list of the classic page only. */
  view: z.enum(HOME_TASK_VIEWS).optional(),
});
export type HomeList = z.infer<typeof homeListSchema>;
/** By the id of the component. */
export const homeListsSchema = z.record(id, homeListSchema);
export type HomeLists = z.infer<typeof homeListsSchema>;
export const CLASSIC_TASK_LIST = "openTasks";

/** What the page of one person needs. */
export interface PersonalHome {
  /** In the order of the switcher; pages built by the organization come first. */
  pages: readonly { id: string; name: string | null }[];
  current: { id: string; components: readonly HomeComponent[]; canvas?: CanvasDefinition };
  /** Of the person's own page. */
  revision: number;
  activities: HomeActivities;
  /** How the person set up the lists of this page. */
  lists: HomeLists;
}

const list = (id: ReadyList, viewId: string, module: string, width: number): HomeComponent => ({
  id,
  kind: "view",
  title: "",
  module,
  viewId,
  width,
  height: 3,
});
const ready = (componentId: string, width: number, height: number): HomeComponent => ({
  id: componentId,
  kind: "dashboard",
  title: "",
  dashboardId: MANAGER_HOME_DASHBOARD,
  componentId,
  width,
  height,
});

/** Titles the lists of the ready-made pages have there, whatever their view is called. */
export const READY_LISTS = [
  "openTasks",
  "meetingsToday",
  "appointmentsToday",
  "myMeetings",
  "leadsToday",
  "dealsClosing",
] as const;
export type ReadyList = (typeof READY_LISTS)[number];
/** Appointments of today have no view of their own; the home page narrows the person's own list. */
export const APPOINTMENTS_TODAY = "home-appointments-today";

/** Fixed but for its order, which everybody chooses for themselves. */
export const CLASSIC_COMPONENTS: readonly HomeComponent[] = [
  { id: "activities", kind: "activities", title: "", width: 12, height: 3 },
  list("openTasks", "my-open-tasks", "Tasks", 12),
  list("meetingsToday", "my-todays-meetings", "Events", 6),
  list("appointmentsToday", APPOINTMENTS_TODAY, "Appointments__s", 6),
  ready("amountByStage", 6, 3),
];
/** The person's own page until they change it. */
export const OWN_COMPONENTS: readonly HomeComponent[] = [
  ready("myOpenDeals", 3, 1),
  ready("myUntouchedDeals", 3, 1),
  ready("myCallsToday", 3, 1),
  ready("myLeads", 3, 1),
  list("openTasks", "my-open-tasks", "Tasks", 6),
  list("myMeetings", "my-meetings", "Events", 6),
  list("leadsToday", "todays-leads", "Leads", 6),
  list("dealsClosing", "my-deals-closing-this-month", "Deals", 6),
  ready("myPipelineByStage", 6, 3),
];
/** The manager's page until an administrator changes it. */
export const MANAGER_COMPONENTS: readonly HomeComponent[] = (
  [
    ["dealsCreatedThisMonth", 3, 1],
    ["thisMonthRevenue", 3, 1],
    ["dealsClosingThisMonth", 3, 1],
    ["overdueTasks", 3, 1],
    ["lastFourQuarters", 12, 2],
    ["leadAnomaly", 8, 3],
    ["leadsBySourceThisMonth", 4, 3],
    ["dealAnomaly", 8, 3],
    ["pipelineByStage", 4, 3],
    ["topOpenDeals", 3, 3],
    ["topClosedDeals", 3, 3],
    ["bigDealsLost", 3, 3],
    ["topAccounts", 3, 3],
    ["pipelineByRep", 3, 3],
    ["topRepsByRevenue", 3, 3],
    ["topRepsByTasks", 3, 3],
  ] as const
).map(([componentId, width, height]) => ready(componentId, width, height));

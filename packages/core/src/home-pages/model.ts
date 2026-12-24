import { z } from "zod";
import { type AudienceSubject, audienceSchema } from "../audience/model";
import { webAddress } from "../web-tabs/model";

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
  z.object({ ...place, kind: z.literal("view"), module: id, viewId: id }),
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

/** What the page of one person needs. */
export interface PersonalHome {
  /** In the order of the switcher; pages built by the organization come first. */
  pages: readonly { id: string; name: string | null }[];
  current: { id: string; components: readonly HomeComponent[] };
  /** Of the person's own page. */
  revision: number;
}

const view = (viewId: string, module: string, width: number, height: number): HomeComponent => ({
  id: viewId,
  kind: "view",
  title: "",
  module,
  viewId,
  width,
  height,
});
const pipeline = (width: number): HomeComponent => ({
  id: "pipeline",
  kind: "pipeline",
  title: "",
  width,
  height: 3,
});

/** Fixed: nobody can change this page. */
export const CLASSIC_COMPONENTS: readonly HomeComponent[] = [
  view("my-open-tasks", "Tasks", 12, 3),
  view("my-todays-meetings", "Events", 6, 3),
  pipeline(6),
];
/** The person's own page until they change it. */
export const OWN_COMPONENTS: readonly HomeComponent[] = [
  { id: "activities", kind: "activities", title: "", width: 12, height: 3 },
  pipeline(6),
  view("my-deals-closing-this-month", "Deals", 6, 3),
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
    ["pipelineByRep", 4, 3],
    ["topRepsByRevenue", 4, 3],
    ["topRepsByTasks", 4, 3],
  ] as const
).map(([componentId, width, height]) => ({
  id: componentId,
  kind: "dashboard",
  title: "",
  dashboardId: MANAGER_HOME_DASHBOARD,
  componentId,
  width,
  height,
}));

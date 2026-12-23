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
  /** Whether the person has chosen a page or was given one; before that the switcher is absent. */
  offersChoice: boolean;
  /** Of the person's own page. */
  revision: number;
}

const dashboard = (componentId: string, width: number, height = 2): HomeComponent => ({
  id: componentId,
  kind: "dashboard",
  title: "",
  dashboardId: "org-overview",
  componentId,
  width,
  height,
});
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
export const MANAGER_COMPONENTS: readonly HomeComponent[] = [
  dashboard("leadsThisMonth", 3),
  dashboard("revenueThisMonth", 3),
  dashboard("dealsInPipeline", 3),
  dashboard("accountsThisMonth", 3),
  pipeline(7),
  dashboard("prolificReps", 5, 3),
  dashboard("performanceMonitor", 12, 3),
];

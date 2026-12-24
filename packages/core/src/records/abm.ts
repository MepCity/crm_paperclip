import { z } from "zod";
import { criteriaSchema } from "../automation/model";
import type { ScoringSignal } from "./scoring";
import { type Scores, type SegmentationRun, scoringShape } from "./segmentation";

/**
 * Account-based marketing (ADR 0050). Client-safe.
 *
 * Techniques give every account that enters a label each. A segment is a choice of labels; its
 * members are the accounts that have one of the chosen labels in every technique it asks for.
 */
export const TECHNIQUES = ["rfm", "firmographics", "engagement"] as const;
export type Technique = (typeof TECHNIQUES)[number];

export const ABM_FIELDS = [
  "ABM_RFM__s",
  "ABM_Firmographics__s",
  "ABM_Engagement__s",
  "ABM_Engagement_Score__s",
  "ABM_Segments__s",
] as const;
export const isAbmField = (apiName: string) => ABM_FIELDS.some((name) => name === apiName);

export const ABM_LIMITS = {
  /** How many accounts the entry by revenue lets in. */
  top: 5000,
  minScore: 2,
  firmographics: { min: 2, max: 5 },
  engagement: { min: 5, max: 10 },
  maxPoints: 100,
  maxDays: 365,
  segments: 50,
  name: 50,
  description: 500,
  /** Members on one page. */
  page: 50,
} as const;

/** What people did, as scoring rules know it, and mail in both directions. */
export const ENGAGEMENT_CHANNELS = [
  "call_received",
  "call_made",
  "call_missed",
  "meeting_added",
  "task_completed",
  "campaign_added",
  "campaign_responded",
  "appointment_booked",
  "case_created",
  "email_received",
  "email_sent",
] as const satisfies readonly (ScoringSignal | "email_received" | "email_sent")[];
export type EngagementChannel = (typeof ENGAGEMENT_CHANNELS)[number];
export const isChannel = (name: string): name is EngagementChannel =>
  (ENGAGEMENT_CHANNELS as readonly string[]).includes(name);

/** Starting values; the reference names six points for a call and for an answered mail. */
export const STANDARD_POINTS: Readonly<Record<EngagementChannel, number>> = {
  call_received: 6,
  call_made: 6,
  call_missed: 1,
  meeting_added: 10,
  task_completed: 2,
  campaign_added: 1,
  campaign_responded: 5,
  appointment_booked: 10,
  case_created: 3,
  email_received: 6,
  email_sent: 1,
};

const fieldName = z.string().min(1).max(100);
const labelName = z.string().trim().min(1).max(50);
const labelId = z.string().min(1).max(64);
const points = z.number().int().min(0).max(ABM_LIMITS.maxPoints);

export const abmSettingsSchema = z.strictObject({
  mapping: z.strictObject({
    accounts: z.strictObject({
      module: fieldName,
      /** For the distribution; a module without such a field leaves it out. */
      industry: fieldName.nullable(),
      location: fieldName.nullable(),
    }),
    contacts: z.strictObject({ module: fieldName, link: fieldName }).nullable(),
    deals: z.strictObject({
      module: fieldName,
      link: fieldName,
      date: fieldName,
      amount: fieldName,
    }),
    /** `link` is a lookup of the deal; null stands for the related list of products. */
    products: z.strictObject({ module: fieldName, link: fieldName.nullable() }).nullable(),
  }),
  entry: z.strictObject({
    mode: z.enum(["all", "top", "criteria"]),
    criteria: criteriaSchema.nullable(),
  }),
  /** Null switches a technique off. */
  rfm: z.strictObject(scoringShape(ABM_LIMITS.minScore)).nullable(),
  firmographics: z
    .strictObject({
      labels: z
        .array(z.strictObject({ id: labelId, name: labelName, criteria: criteriaSchema }))
        .min(ABM_LIMITS.firmographics.min)
        .max(ABM_LIMITS.firmographics.max),
    })
    .nullable(),
  engagement: z
    .strictObject({
      /** How far back something counts. */
      days: z.number().int().min(1).max(ABM_LIMITS.maxDays),
      points: z.record(z.enum(ENGAGEMENT_CHANNELS), points),
      /** From the highest score down; each reaches up to the one before it, the last begins at 0. */
      labels: z
        .array(
          z.strictObject({ id: labelId, name: labelName, from: z.number().int().min(0).max(100) }),
        )
        .min(ABM_LIMITS.engagement.min)
        .max(ABM_LIMITS.engagement.max),
    })
    .nullable(),
});
export type AbmInput = z.infer<typeof abmSettingsSchema>;

export interface AbmSettings extends AbmInput {
  active: boolean;
  timeZone: string;
  revision: number;
  updatedBy: string;
  updatedAt: string;
  run: SegmentationRun | null;
}

export const abmSegmentSchema = z.strictObject({
  name: z.string().trim().min(1).max(ABM_LIMITS.name),
  description: z.string().trim().max(ABM_LIMITS.description),
  /** Ids of labels; an empty list asks nothing of the technique. */
  labels: z.strictObject({
    rfm: z.array(labelId).max(20),
    firmographics: z.array(labelId).max(20),
    engagement: z.array(labelId).max(20),
  }),
});
export type AbmSegmentInput = z.infer<typeof abmSegmentSchema>;
export interface AbmSegment extends AbmSegmentInput {
  id: string;
  revision: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}

/** Label ids in the order of `TECHNIQUES`. */
export type AbmLabels = readonly [string | null, string | null, string | null];
/** Since when an account has these labels; without labels it was not in the programme. */
export type AbmStep = readonly [day: string, labels?: AbmLabels];
/** What the last calculation found for one account; its server-only field holds this. */
export interface StoredAbm {
  rfm: { scores: Scores; lastDay: string; count: number; total: number } | null;
  points: number | null;
  /** The last one is how it stands. */
  path: readonly AbmStep[];
}

/** The account for its page. */
export interface RecordAbm {
  labels: Record<Technique, string | null>;
  techniques: Technique[];
  points: number | null;
  scores: Scores | null;
  segments: { id: string; name: string }[];
  countedAt: string | null;
}

export const isMember = (segment: Pick<AbmSegmentInput, "labels">, labels: AbmLabels | undefined) =>
  labels !== undefined &&
  TECHNIQUES.every((technique, index) => {
    const wanted = segment.labels[technique];
    return !wanted.length || wanted.includes(labels[index] ?? "");
  });

export const techniqueLabels = (
  settings: Pick<AbmInput, Technique>,
  technique: Technique,
): readonly { id: string; name: string }[] => settings[technique]?.labels ?? [];

/** Money and closings of the deals behind some accounts; money is null where it may not be seen. */
export interface AbmFigures {
  accounts: number;
  revenue: number | null;
  pipeline: number | null;
  /** Null when the reader may not see deals or their stages. */
  won: number | null;
  lost: number | null;
  open: number | null;
}
/** Closed deals that were won, in percent; null when none is closed. */
export const wonRate = ({ won, lost }: Pick<AbmFigures, "won" | "lost">): number | null =>
  won === null || lost === null || won + lost === 0 ? null : (won / (won + lost)) * 100;

export interface AbmOverview {
  settings: AbmSettings | null;
  figures: AbmFigures;
  labels: Record<Technique, AbmShare[]>;
  segments: (AbmSegment & { figures: AbmFigures })[];
}
export interface AbmMember {
  id: string;
  name: string;
  owner: string | null;
  labels: AbmLabels;
  points: number | null;
  figures: AbmFigures;
}
export interface AbmShare {
  id: string;
  name: string | null;
  count: number;
}
export interface AbmSegmentPage {
  settings: AbmSettings;
  segment: AbmSegment;
  figures: AbmFigures;
  members: AbmMember[];
  /** After the filter; `figures.accounts` counts all. */
  found: number;
  /** All of them after the filter, for the actions of the list. */
  memberIds: string[];
  distribution: Record<Technique, AbmShare[]> & {
    industries: AbmShare[] | null;
    locations: AbmShare[] | null;
    products: AbmShare[] | null;
  };
  trend: {
    /** Accounts in the segment on each of the last days, from the first calculation on. */
    accounts: { day: string; count: number }[];
    /** Deals of today's members by the month of their closing date. */
    deals: { month: string; won: number; lost: number; revenue: number | null }[] | null;
  };
}

/** Modules and fields the setup can choose from. */
export interface AbmChoices {
  accounts: {
    module: string;
    /** Fields that can name an industry or a place. */
    texts: string[];
    contacts: { module: string; links: string[] }[];
    deals: {
      module: string;
      links: string[];
      dates: string[];
      amounts: string[];
      products: { module: string; link: string | null }[];
    }[];
  }[];
}

export const isCalculating = (settings: Pick<AbmSettings, "active" | "run"> | null) =>
  Boolean(settings?.active && settings.run && !settings.run.finishedAt);

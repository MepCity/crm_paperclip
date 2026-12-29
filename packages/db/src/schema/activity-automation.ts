import { sql } from "drizzle-orm";
import {
  boolean,
  foreignKey,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organizations } from "./tenancy";

const id = () => uuid("id").default(sql`uuidv7()`).notNull();
const org = () => uuid("organization_id").notNull();
const ts = (name: string) => timestamp(name, { withTimezone: true });

export const activityReminders = pgTable(
  "activity_reminders",
  {
    organizationId: org().references(() => organizations.id, { onDelete: "cascade" }),
    id: id(),
    recordModule: text("record_module").notNull(),
    recordId: text("record_id").notNull(),
    slot: text("slot").notNull(),
    dueAt: ts("due_at").notNull(),
    outcome: text("outcome").notNull(),
    emailOutcome: text("email_outcome"),
    reason: text("reason"),
    executedAt: ts("executed_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.id] }),
    uniqueIndex("activity_reminders_once_idx").on(
      table.organizationId,
      table.recordModule,
      table.recordId,
      table.slot,
      table.dueAt,
    ),
  ],
);

export const activitySeries = pgTable(
  "activity_series",
  {
    organizationId: org().references(() => organizations.id, { onDelete: "cascade" }),
    id: id(),
    recordModule: text("record_module").notNull(),
    rule: text("rule").notNull(),
    startsAtWall: text("starts_at_wall").notNull(),
    /** False for series that may be from before a short month had a date on its last day. */
    clampsShortMonths: boolean("clamps_short_months").notNull().default(false),
    template: jsonb("template").notNull(),
    status: text("status").notNull().default("active"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.id] })],
);

export const activityOccurrences = pgTable(
  "activity_occurrences",
  {
    organizationId: org(),
    id: id(),
    seriesId: uuid("series_id").notNull(),
    recordModule: text("record_module").notNull(),
    occursAtWall: text("occurs_at_wall").notNull(),
    recordId: text("record_id").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.id] }),
    foreignKey({
      columns: [table.organizationId, table.seriesId],
      foreignColumns: [activitySeries.organizationId, activitySeries.id],
    }).onDelete("cascade"),
    uniqueIndex("activity_occurrences_wall_idx").on(
      table.organizationId,
      table.seriesId,
      table.occursAtWall,
    ),
    uniqueIndex("activity_occurrences_record_idx").on(
      table.organizationId,
      table.recordModule,
      table.recordId,
    ),
  ],
);

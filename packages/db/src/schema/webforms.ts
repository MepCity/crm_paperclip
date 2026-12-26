import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { organizations } from "./tenancy";

const id = () => uuid("id").default(sql`uuidv7()`).notNull();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const webforms = pgTable(
  "webforms",
  {
    organizationId: uuid("organization_id").notNull(),
    id: id(),
    name: text("name").notNull(),
    module: text("module").notNull(),
    status: text("status").notNull().default("draft"),
    draftVersionId: uuid("draft_version_id"),
    publishedVersionId: uuid("published_version_id"),
    createdAt: createdAt(),
    createdBy: uuid("created_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid("updated_by").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.id] }),
    foreignKey({
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.updatedBy],
      foreignColumns: [users.id],
    }).onDelete("restrict"),
    uniqueIndex("webforms_org_lower_name_idx").on(table.organizationId, sql`lower(${table.name})`),
    check(
      "webforms_module_check",
      sql`length(${table.module}) between 1 and 120 and ${table.module} ~ '^[A-Za-z][A-Za-z0-9_]*$'`,
    ),
    check("webforms_status_check", sql`${table.status} in ('draft', 'active', 'inactive')`),
  ],
);

export const webformVersions = pgTable(
  "webform_versions",
  {
    organizationId: uuid("organization_id").notNull(),
    id: id(),
    formId: uuid("form_id").notNull(),
    number: integer("number").notNull(),
    state: text("state").notNull().default("draft"),
    fields: jsonb("fields").notNull().default(sql`'[]'::jsonb`),
    settings: jsonb("settings").notNull().default(sql`'{}'::jsonb`),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    publishedBy: uuid("published_by"),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.id] }),
    foreignKey({
      columns: [table.organizationId, table.formId],
      foreignColumns: [webforms.organizationId, webforms.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.publishedBy],
      foreignColumns: [users.id],
    }).onDelete("restrict"),
    uniqueIndex("webform_versions_org_form_number_idx").on(
      table.organizationId,
      table.formId,
      table.number,
    ),
    uniqueIndex("webform_versions_one_draft_idx")
      .on(table.organizationId, table.formId)
      .where(sql`${table.state} = 'draft'`),
    uniqueIndex("webform_versions_one_published_idx")
      .on(table.organizationId, table.formId)
      .where(sql`${table.state} = 'published'`),
    check(
      "webform_versions_state_check",
      sql`${table.state} in ('draft', 'published', 'superseded', 'variant')`,
    ),
  ],
);

export const webformLocations = pgTable(
  "webform_locations",
  {
    organizationId: uuid("organization_id").notNull(),
    formId: uuid("form_id").notNull(),
    origin: text("origin").notNull(),
    label: text("label").notNull().default(""),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.formId, table.origin] }),
    foreignKey({
      columns: [table.organizationId, table.formId],
      foreignColumns: [webforms.organizationId, webforms.id],
    }).onDelete("cascade"),
  ],
);

export const webformSubmissions = pgTable(
  "webform_submissions",
  {
    organizationId: uuid("organization_id").notNull(),
    id: id(),
    formId: uuid("form_id").notNull(),
    versionId: uuid("version_id").notNull(),
    location: text("location").notNull(),
    outcome: text("outcome").notNull(),
    recordModule: text("record_module"),
    recordId: text("record_id"),
    payload: jsonb("payload"),
    attribution: jsonb("attribution"),
    clientHash: text("client_hash").notNull(),
    notificationState: text("notification_state").notNull().default("none"),
    createdAt: createdAt(),
    /** A member's decision on a waiting submission; set once. */
    decision: text("decision").$type<"approved" | "merged" | "rejected">(),
    decidedBy: uuid("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.id] }),
    foreignKey({
      columns: [table.organizationId, table.formId],
      foreignColumns: [webforms.organizationId, webforms.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.versionId],
      foreignColumns: [webformVersions.organizationId, webformVersions.id],
    }).onDelete("restrict"),
    index("webform_submissions_org_form_created_idx").on(
      table.organizationId,
      table.formId,
      sql`${table.createdAt} desc`,
    ),
    index("webform_submissions_waiting_idx")
      .on(table.organizationId, table.createdAt)
      .where(sql`${table.decision} is null and ${table.payload} is not null`),
    check(
      "webform_submissions_decided_check",
      sql`(${table.decision} is null) = (${table.decidedBy} is null) and (${table.decision} is null) = (${table.decidedAt} is null)`,
    ),
    check(
      "webform_submissions_outcome_check",
      sql`${table.outcome} in ('accepted', 'invalid', 'spam', 'duplicate_pending_approval', 'pending_approval', 'pending_double_opt_in', 'rejected_location', 'rate_limited')`,
    ),
    check(
      "webform_submissions_notification_state_check",
      sql`${table.notificationState} in ('none', 'queued', 'sent', 'failed')`,
    ),
  ],
);

export const webformDailyStats = pgTable(
  "webform_daily_stats",
  {
    organizationId: uuid("organization_id").notNull(),
    formId: uuid("form_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    location: text("location").notNull(),
    visits: integer("visits").notNull().default(0),
    accepted: integer("accepted").notNull().default(0),
    invalid: integer("invalid").notNull().default(0),
    spam: integer("spam").notNull().default(0),
    duplicatePendingApproval: integer("duplicate_pending_approval").notNull().default(0),
    pendingApproval: integer("pending_approval").notNull().default(0),
    pendingDoubleOptIn: integer("pending_double_opt_in").notNull().default(0),
    rejectedLocation: integer("rejected_location").notNull().default(0),
    rateLimited: integer("rate_limited").notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.formId, table.day, table.location] }),
    foreignKey({
      columns: [table.organizationId, table.formId],
      foreignColumns: [webforms.organizationId, webforms.id],
    }).onDelete("cascade"),
  ],
);

export const webformAutoResponseRules = pgTable(
  "webform_auto_response_rules",
  {
    organizationId: uuid("organization_id").notNull(),
    id: id(),
    module: text("module").notNull(),
    name: text("name").notNull(),
    criteria: jsonb("criteria").notNull().default(sql`'{}'::jsonb`),
    templateId: text("template_id"),
    position: integer("position").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    createdBy: uuid("created_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid("updated_by").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.id] }),
    foreignKey({
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.updatedBy],
      foreignColumns: [users.id],
    }).onDelete("restrict"),
    index("webform_auto_response_rules_org_pos_idx").on(
      table.organizationId,
      table.module,
      table.position,
    ),
    check(
      "webform_auto_response_rules_module_check",
      sql`length(${table.module}) between 1 and 120 and ${table.module} ~ '^[A-Za-z][A-Za-z0-9_]*$'`,
    ),
  ],
);

export const webformAbTests = pgTable(
  "webform_ab_tests",
  {
    organizationId: uuid("organization_id").notNull(),
    id: id(),
    formId: uuid("form_id").notNull(),
    name: text("name").notNull(),
    status: text("status").notNull().default("draft"),
    samplePercent: integer("sample_percent").notNull().default(100),
    startOn: date("start_on", { mode: "string" }),
    ending: jsonb("ending").notNull(),
    autoLaunch: boolean("auto_launch").notNull().default(false),
    minConversion: integer("min_conversion"),
    notify: boolean("notify").notNull().default(true),
    secret: text("secret").notNull(),
    startAt: timestamp("start_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    startedBy: uuid("started_by"),
    endAt: timestamp("end_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endReason: text("end_reason"),
    pausedByForm: boolean("paused_by_form").notNull().default(false),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    winnerId: uuid("winner_id"),
    launchedId: uuid("launched_id"),
    launchedAt: timestamp("launched_at", { withTimezone: true }),
    problem: text("problem"),
    createdBy: uuid("created_by").notNull(),
    createdAt: createdAt(),
    updatedBy: uuid("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.id] })],
);

export const webformAbVariants = pgTable(
  "webform_ab_variants",
  {
    organizationId: uuid("organization_id").notNull(),
    id: id(),
    testId: uuid("test_id").notNull(),
    position: integer("position").notNull(),
    name: text("name").notNull(),
    share: integer("share").notNull(),
    fields: jsonb("fields").notNull().default(sql`'[]'::jsonb`),
    buttonLabel: text("button_label").notNull().default(""),
    style: jsonb("style").notNull().default(sql`'{}'::jsonb`),
    versionId: uuid("version_id"),
    visitors: integer("visitors").notNull().default(0),
    started: integer("started").notNull().default(0),
    submissions: integer("submissions").notNull().default(0),
    complete: integer("complete").notNull().default(0),
    filled: jsonb("filled").notNull().default(sql`'{}'::jsonb`),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.id] })],
);

export const webformAbVisitors = pgTable(
  "webform_ab_visitors",
  {
    organizationId: uuid("organization_id").notNull(),
    testId: uuid("test_id").notNull(),
    mark: text("mark").notNull(),
    variantId: uuid("variant_id").notNull(),
    started: boolean("started").notNull().default(false),
    submitted: boolean("submitted").notNull().default(false),
    complete: boolean("complete").notNull().default(false),
    filled: jsonb("filled").notNull().default(sql`'[]'::jsonb`),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.testId, table.mark] })],
);

export const publicRateLimits = pgTable(
  "public_rate_limits",
  {
    organizationId: uuid("organization_id").notNull(),
    bucket: text("bucket").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.bucket, table.windowStart] })],
);

export const publicEndpointKeys = pgTable(
  "public_endpoint_keys",
  {
    keyHash: text("key_hash").notNull().primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    kind: text("kind").notNull(),
    targetId: uuid("target_id").notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    index("public_endpoint_keys_org_target_idx").on(
      table.organizationId,
      table.kind,
      table.targetId,
    ),
    check(
      "public_endpoint_keys_kind_check",
      sql`${table.kind} in ('webform', 'portal', 'compliance')`,
    ),
  ],
);

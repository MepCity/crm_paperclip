import { sql } from "drizzle-orm";
import {
  boolean,
  check,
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
import { organizations } from "./tenancy";

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** Durable job queue (ADR 0010). Claiming goes through the functions of migration 0022. */
export const jobs = pgTable(
  "jobs",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    id: uuid("id").default(sql`uuidv7()`).notNull(),
    kind: text("kind").notNull(),
    payloadVersion: integer("payload_version").notNull(),
    payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status").notNull().default("queued"),
    runAt: ts("run_at").notNull().defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    retrySafe: boolean("retry_safe").notNull(),
    lockedBy: text("locked_by"),
    leaseToken: uuid("lease_token"),
    leaseExpiresAt: ts("lease_expires_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
    lastErrorCode: text("last_error_code"),
    lastErrorAt: ts("last_error_at"),
    settledAt: ts("settled_at"),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.id] }),
    uniqueIndex("jobs_idempotency_idx").on(table.organizationId, table.kind, table.idempotencyKey),
    index("jobs_due_idx")
      .on(table.runAt, table.organizationId, table.id)
      .where(sql`${table.status} = 'queued'`),
    index("jobs_lease_idx").on(table.leaseExpiresAt).where(sql`${table.status} = 'running'`),
    index("jobs_unsettled_idx")
      .on(table.finishedAt)
      .where(sql`${table.status} = 'failed' and ${table.settledAt} is null`),
    index("jobs_finished_idx")
      .on(table.organizationId, table.finishedAt)
      .where(sql`${table.finishedAt} is not null`),
    check(
      "jobs_status_check",
      sql`${table.status} in ('queued', 'running', 'succeeded', 'failed', 'cancelled')`,
    ),
  ],
);

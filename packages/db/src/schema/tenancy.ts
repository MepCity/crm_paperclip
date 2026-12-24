import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { FiscalYearSettings } from "../../../core/src/format/fiscal-year";
import { users } from "./auth";

const id = () => uuid("id").primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const organizations = pgTable(
  "organizations",
  {
    id: id(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "restrict" }),
    /** IANA name; every screen, filter and export reads clock times in it. */
    timeZone: text("time_zone").notNull().default("Europe/Istanbul"),
    /** Company Details contact data; null when not provided. */
    companyEmail: text("company_email"),
    companyPhone: text("company_phone"),
    companyMobile: text("company_mobile"),
    companyFax: text("company_fax"),
    companyWebsite: text("company_website"),
    companyAddress: text("company_address"),
    businessHours: jsonb("business_hours").$type<{
      weekStartsOn: number;
      workDays: number[];
      workStart: string;
      workEnd: string;
    }>(),
    holidays: jsonb("holidays")
      .$type<{ id: string; date: string; name: string; listId: string }[]>()
      .notNull()
      .default([]),
    holidayLists: jsonb("holiday_lists")
      .$type<{ id: string; name: string | null }[]>()
      .notNull()
      .default([]),
    shifts: jsonb("shifts")
      .$type<
        {
          id: string;
          name: string;
          workDays: number[];
          workStart: string;
          workEnd: string;
          userIds: string[];
        }[]
      >()
      .notNull()
      .default([]),
    /** Null stands for the calendar year. */
    fiscalYear: jsonb("fiscal_year").$type<FiscalYearSettings>(),
    fiscalYearUpdatedBy: uuid("fiscal_year_updated_by"),
    fiscalYearUpdatedAt: timestamp("fiscal_year_updated_at", { withTimezone: true }),
    /** Whether roles or managers decide who is below whom (ADR 0056). */
    peopleHierarchy: text("people_hierarchy")
      .$type<"roles" | "reporting">()
      .notNull()
      .default("roles"),
    unmanagedPeople: text("unmanaged_people")
      .$type<"administrators" | "superiors">()
      .notNull()
      .default("administrators"),
    hierarchyUpdatedBy: uuid("hierarchy_updated_by"),
    hierarchyUpdatedAt: timestamp("hierarchy_updated_at", { withTimezone: true }),
    /** Whether any security policy sets a rule (`packages/core/src/security`). */
    securityRules: boolean("security_rules").notNull().default(false),
    /** The production organization a sandbox was copied from (ADR 0043). */
    sandboxOf: uuid("sandbox_of").references((): AnyPgColumn => organizations.id, {
      onDelete: "restrict",
    }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("organizations_slug_unique").on(table.slug)],
);

export const memberships = pgTable(
  "memberships",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    role: text("role").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.userId] }),
    index("memberships_user_id_idx").on(table.userId),
    check("memberships_role_check", sql`${table.role} in ('admin', 'member')`),
  ],
);

export const invitations = pgTable(
  "invitations",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    profileId: uuid("profile_id"),
    roleId: uuid("role_id"),
    invitedBy: uuid("invited_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    index("invitations_organization_email_idx").on(table.organizationId, table.email),
    uniqueIndex("invitations_token_hash_unique").on(table.tokenHash),
    check("invitations_role_check", sql`${table.role} in ('admin', 'member')`),
    check("invitations_email_lower_check", sql`${table.email} = lower(${table.email})`),
  ],
);

/** One-time links an administrator hands over (`packages/core/src/auth/admin-reset.ts`). */
export const passwordResetLinks = pgTable(
  "password_reset_links",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    issuedBy: uuid("issued_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    index("password_reset_links_user_idx").on(table.userId, table.createdAt.desc()),
    index("password_reset_links_issuer_idx").on(table.issuedBy, table.createdAt.desc()),
  ],
);

import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const users = pgTable(
  "users",
  {
    id: id(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    /** Null follows the default language of the server (`packages/core/src/default-language.ts`). */
    uiLanguage: text("ui_language"),
    workQueueWelcomedAt: timestamp("work_queue_welcomed_at", { withTimezone: true }),
    /** Personal override of the organization's time zone; null follows the organization. */
    timeZone: text("time_zone"),
    /** Personal formats (`packages/core/src/format/personal.ts`); null follows the organization. */
    dateFormat: text("date_format"),
    timeFormat: smallint("time_format"),
    numberFormat: text("number_format"),
    countryLocale: text("country_locale"),
    nameOrder: text("name_order"),
    nameSort: text("name_sort"),
    distanceUnit: text("distance_unit"),
    mailFont: text("mail_font"),
    mailFontSize: smallint("mail_font_size"),
    profile: jsonb("profile").$type<Record<string, string>>().notNull().default({}),
    /** What a person chose for how pages look and behave (ADR 0061). */
    displaySettings: jsonb("display_settings")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    mailSignatures: jsonb("mail_signatures")
      .$type<{ id: string; name: string; bodyHtml: string; isDefault: boolean }[]>()
      .notNull()
      .default([]),
    /** Connections of AI clients that are older are over (ADR 0062). */
    connectionsEndedAt: timestamp("connections_ended_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check("users_ui_language_check", sql`${table.uiLanguage} in ('en', 'tr')`),
    uniqueIndex("users_email_unique").on(table.email),
    check("users_email_lower_check", sql`${table.email} = lower(${table.email})`),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    /** Kept only while a rule about idle sessions applies (`packages/core/src/security`). */
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

export const accounts = pgTable(
  "accounts",
  {
    id: id(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    /** Set by a trigger whenever the password changes, which also clears `passwordWeak`. */
    passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }),
    passwordWeak: boolean("password_weak").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("accounts_user_id_idx").on(table.userId),
    uniqueIndex("accounts_provider_account_unique").on(table.providerId, table.accountId),
  ],
);

export const verifications = pgTable(
  "verifications",
  {
    id: id(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("verifications_identifier_idx").on(table.identifier)],
);

/** Hashes of replaced passwords, only while a rule forbids using them again. */
export const passwordHistory = pgTable(
  "password_history",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    passwordHash: text("password_hash").notNull(),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.passwordHash] })],
);

/** The authenticator app of a person (`packages/core/src/security/second-factor.ts`). */
export const userSecondFactors = pgTable("user_second_factors", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  secret: text("secret").notNull(),
  createdAt: createdAt(),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  lastStep: bigint("last_step", { mode: "number" }).notNull().default(0),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
});

export const userRecoveryCodes = pgTable(
  "user_recovery_codes",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => userSecondFactors.userId, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.codeHash] })],
);

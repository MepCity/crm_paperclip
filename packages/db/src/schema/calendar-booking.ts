import {
  boolean,
  date,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

const instant = (name: string) => timestamp(name, { withTimezone: true });

export const calendarBookingForms = pgTable(
  "calendar_booking_forms",
  {
    organizationId: uuid("organization_id").notNull(),
    id: uuid("id").defaultRandom().notNull(),
    createdBy: uuid("created_by").notNull(),
    updatedBy: uuid("updated_by").notNull(),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
    active: boolean("active").notNull().default(false),
    deletedAt: instant("deleted_at"),
    config: jsonb("config").notNull(),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.id] })],
);

export const calendarBookings = pgTable(
  "calendar_bookings",
  {
    organizationId: uuid("organization_id").notNull(),
    id: uuid("id").defaultRandom().notNull(),
    formId: uuid("form_id").notNull(),
    hostId: uuid("host_id").notNull(),
    startsAt: instant("starts_at").notNull(),
    endsAt: instant("ends_at").notNull(),
    recordModule: text("record_module").notNull(),
    recordId: text("record_id").notNull(),
    parentModule: text("parent_module"),
    parentId: text("parent_id"),
    email: text("email").notNull(),
    phone: text("phone").notNull(),
    tokenHash: text("token_hash").notNull(),
    cancelledAt: instant("cancelled_at"),
    bufferBefore: integer("buffer_before").notNull(),
    bufferAfter: integer("buffer_after").notNull(),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.id] })],
);

export const calendarBookingDaily = pgTable(
  "calendar_booking_daily",
  {
    organizationId: uuid("organization_id").notNull(),
    formId: uuid("form_id").notNull(),
    day: date("day").notNull(),
    visits: integer("visits").notNull().default(0),
    booked: integer("booked").notNull().default(0),
    rescheduled: integer("rescheduled").notNull().default(0),
    cancelled: integer("cancelled").notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.formId, table.day] })],
);

import { z } from "zod";
import { isValidTimeZone } from "../format";
import { APPOINTMENT_PARENTS } from "../records/booking";
import type { PicklistOption } from "../records/contract";

export const bookingKinds = ["appointment", "meeting", "call"] as const;
export const bookingModules = {
  appointment: "Appointments__s",
  meeting: "Events",
  call: "Calls",
} as const;
export const meetingPlaces = ["In-office", "Client location", "Online"] as const;
export type BookingKind = (typeof bookingKinds)[number];

const minutes = z.number().int().min(0).max(525600);
const limit = z.number().int().min(1).max(10000).nullable();
const label = z.string().trim().max(120);
const redirect = z
  .string()
  .trim()
  .max(2048)
  .url()
  .refine((value) => URL.canParse(value) && ["http:", "https:"].includes(new URL(value).protocol))
  .nullable();
const field = z.strictObject({
  apiName: z.string().min(1).max(120),
  label,
  collect: z.boolean(),
  value: z.string().trim().max(4000),
});
export const bookingConfig = z
  .strictObject({
    kind: z.enum(bookingKinds),
    team: z.boolean(),
    name: label.min(1),
    description: z.string().trim().max(2000),
    duration: minutes.min(1).max(1440),
    place: z.enum(meetingPlaces),
    serviceId: z.string().min(1).max(120).nullable(),
    parentModule: z.enum(APPOINTMENT_PARENTS),
    createContact: z.boolean(),
    hosts: z.array(z.uuid()).max(500),
    labels: z.strictObject({ name: label, email: label, phone: label, location: label }),
    fields: z.array(field).max(50),
    step: minutes.min(1).max(1440),
    notice: minutes,
    horizon: z.number().int().min(1).max(365),
    perSlot: limit,
    perDay: limit,
    perWeek: limit,
    before: minutes.max(1440),
    after: minutes.max(1440),
    successUrl: redirect,
    failureUrl: redirect,
    reschedule: minutes.nullable(),
    cancel: minutes.nullable(),
  })
  .superRefine((config, context) => {
    if (config.kind === "appointment" && !config.serviceId)
      context.addIssue({ code: "custom", path: ["serviceId"] });
    if (config.team && config.kind !== "appointment" && config.hosts.length === 0)
      context.addIssue({ code: "custom", path: ["hosts"] });
    if (new Set(config.fields.map(({ apiName }) => apiName)).size !== config.fields.length)
      context.addIssue({ code: "custom", path: ["fields"] });
    if (config.fields.some((item) => !item.collect && !item.value))
      context.addIssue({ code: "custom", path: ["fields"] });
  });

export type BookingConfig = z.infer<typeof bookingConfig>;
export type BookingField = BookingConfig["fields"][number];
export type BookingFieldOption = {
  apiName: string;
  label: string;
  dataType: string;
  required: boolean;
  choices: readonly Pick<PicklistOption, "storedValue" | "displayValue">[];
};
export type BookingStats = {
  visits: number;
  booked: number;
  rescheduled: number;
  cancelled: number;
};
export const emptyBookingStats: BookingStats = {
  visits: 0,
  booked: 0,
  rescheduled: 0,
  cancelled: 0,
};

export function defaultBookingConfig(kind: BookingKind, team = false): BookingConfig {
  return {
    kind,
    team: kind === "appointment" || team,
    name: "",
    description: "",
    duration: 30,
    place: "Client location",
    serviceId: null,
    parentModule: "Contacts",
    createContact: true,
    hosts: [],
    labels: { name: "", email: "", phone: "", location: "" },
    fields: [],
    step: 30,
    notice: 5760,
    horizon: 7,
    perSlot: null,
    perDay: null,
    perWeek: null,
    before: 0,
    after: 0,
    successUrl: null,
    failureUrl: null,
    reschedule: null,
    cancel: null,
  };
}

const selection = { host: z.string().min(1).max(80), start: z.iso.datetime() };
const render = { renderToken: z.string().min(1).max(2048) };
const management = { token: z.string().regex(/^[\w-]{43}$/) };
export const bookingRequest = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("view") }),
  z.strictObject({
    action: z.literal("slots"),
    ...render,
    host: selection.host,
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    zone: z.string().max(100).refine(isValidTimeZone),
    token: management.token.optional(),
  }),
  z.strictObject({
    action: z.literal("book"),
    ...render,
    ...selection,
    name: z.string().trim().min(1).max(120),
    email: z.email().trim().max(254),
    phone: z.string().trim().max(50),
    location: z.string().trim().max(255),
    trap: z.string().max(200),
    fields: z.record(z.string().max(120), z.string().max(4000)),
  }),
  z.strictObject({ action: z.literal("manage"), ...render, ...management }),
  z.strictObject({ action: z.literal("move"), ...render, ...management, ...selection }),
  z.strictObject({ action: z.literal("cancel"), ...render, ...management }),
]);
export type BookingRequest = z.infer<typeof bookingRequest>;

export type BookingPublicForm = {
  name: string;
  description: string;
  kind: BookingKind;
  team: boolean;
  duration: number;
  location: boolean;
  labels: BookingConfig["labels"];
  hosts: { key: string; name: string }[];
  fields: (BookingFieldOption & { label: string })[];
};
export type BookingConfirmation = {
  start: string;
  end: string;
  host: string;
  canMove: boolean;
  canCancel: boolean;
};

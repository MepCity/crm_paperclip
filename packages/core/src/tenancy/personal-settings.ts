import { schema } from "@crm/db";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../database";
import { errorText, NotFoundError, parseInput, ValidationError } from "../errors";
import {
  DATE_PATTERNS,
  DISTANCE_UNITS,
  formatPersonName,
  isCountryCode,
  isRecordDay,
  isValidTimeZone,
  NAME_ORDER_IDS,
  NAME_SORTS,
  type NameOrder,
  NUMBER_FORMAT_IDS,
  type NumberFormatId,
  type PersonalFormat,
  zonedDay,
} from "../format";
import { withOrg } from "./index";
import type { OrgContext } from "./types";

/** What people keep about themselves, with the longest accepted text of each. */
const LIMITS = {
  firstName: 100,
  lastName: 100,
  alias: 100,
  phone: 50,
  mobile: 50,
  website: 255,
  fax: 50,
  birthDate: 10,
  street: 250,
  city: 100,
  state: 100,
  zipCode: 30,
  country: 100,
} as const;

export type ProfileField = keyof typeof LIMITS;
export const PROFILE_FIELDS = Object.keys(LIMITS) as ProfileField[];

export type PersonalFormatInput = {
  countryLocale: string | null;
  timeZone: string | null;
  dateFormat: string | null;
  timeFormat: number | null;
  numberFormat: string | null;
  distanceUnit: string | null;
};

export type NameFormatInput = { nameOrder: string | null; nameSort: string | null };

export type PersonalSettings = {
  /** Null follows the default language of the server. */
  language: string | null;
  profile: Record<ProfileField, string>;
  format: PersonalFormatInput;
  names: NameFormatInput;
  audit: {
    invitedBy: string | null;
    addedAt: string | null;
    joinedAt: string | null;
    updatedAt: string;
  };
  groups: string[];
};

/** Stored choices as the formatter reads them; an unknown value counts as no choice. */
export function personalFormatOf(row: {
  dateFormat: string | null;
  timeFormat: number | null;
  numberFormat: string | null;
  nameOrder: string | null;
  nameSort: string | null;
  distanceUnit: string | null;
}): PersonalFormat {
  return {
    datePattern: DATE_PATTERNS.find((pattern) => pattern === row.dateFormat) ?? null,
    clock: row.timeFormat === 12 || row.timeFormat === 24 ? row.timeFormat : null,
    numberFormat: NUMBER_FORMAT_IDS.find((id) => id === row.numberFormat) ?? null,
    nameOrder: NAME_ORDER_IDS.find((id) => id === row.nameOrder) ?? null,
    nameSort: NAME_SORTS.find((id) => id === row.nameSort) ?? null,
    distanceUnit: DISTANCE_UNITS.find((unit) => unit === row.distanceUnit) ?? null,
  };
}

/** The name an account was created with, split the way people read it: last word is the surname. */
function splitName(name: string): { firstName: string; lastName: string } {
  const words = name.trim().split(/\s+/);
  const lastName = words.pop() ?? "";
  return { firstName: words.join(" "), lastName };
}

type NamedUser = { name: string; profile: Readonly<Record<string, string>> };

/** The two names of a user: what they entered, while the display name still says the same. */
export function namesOf(user: NamedUser): { firstName: string; lastName: string } {
  const { firstName = "", lastName = "" } = user.profile;
  return [firstName, lastName].filter(Boolean).join(" ") === user.name
    ? { firstName, lastName }
    : splitName(user.name);
}

/** A user's name as the reader in `format` wants names; without one, as it is stored. */
export function userNameFor(format: PersonalFormat | undefined): (user: NamedUser) => string {
  const order = format?.nameOrder;
  if (!order) return (user) => user.name;
  return (user) => {
    const { firstName, lastName } = namesOf(user);
    return formatPersonName({ first: firstName, last: lastName }, order);
  };
}

/**
 * What one member keeps about themselves, the signed-in user by default; the caller decides who may
 * see somebody else's. `ctx` decides which organization's groups are listed.
 */
export async function getPersonalSettings(
  ctx: OrgContext,
  userId: string = ctx.userId,
): Promise<PersonalSettings> {
  const [user] = await getDb().select().from(schema.users).where(eq(schema.users.id, userId));
  if (!user) throw new NotFoundError();
  const stored = user.profile;
  const names = namesOf(user);
  const profile = Object.fromEntries(
    PROFILE_FIELDS.map((field) => [field, stored[field] ?? ""]),
  ) as Record<ProfileField, string>;
  const { invitation, membership, groups } = await withOrg(ctx, async (tx) => {
    const [invitation] = await tx
      .select({
        invitedBy: schema.users.name,
        createdAt: schema.invitations.createdAt,
        acceptedAt: schema.invitations.acceptedAt,
      })
      .from(schema.invitations)
      .innerJoin(schema.users, eq(schema.users.id, schema.invitations.invitedBy))
      .where(
        and(
          eq(schema.invitations.organizationId, ctx.orgId),
          eq(schema.invitations.email, user.email),
          sql`${schema.invitations.acceptedAt} is not null`,
        ),
      )
      .orderBy(desc(schema.invitations.acceptedAt))
      .limit(1);
    const [membership] = await tx
      .select({ createdAt: schema.memberships.createdAt })
      .from(schema.memberships)
      .where(
        and(
          eq(schema.memberships.organizationId, ctx.orgId),
          eq(schema.memberships.userId, userId),
        ),
      );
    const groups = await tx
      .selectDistinct({ name: schema.accessGroups.name })
      .from(schema.accessGroups)
      .innerJoin(
        schema.accessGroupMembers,
        and(
          eq(schema.accessGroupMembers.organizationId, schema.accessGroups.organizationId),
          eq(schema.accessGroupMembers.groupId, schema.accessGroups.id),
        ),
      )
      .leftJoin(
        schema.memberAccess,
        and(
          eq(schema.memberAccess.organizationId, schema.accessGroups.organizationId),
          eq(schema.memberAccess.userId, userId),
        ),
      )
      .where(
        and(
          eq(schema.accessGroups.organizationId, ctx.orgId),
          or(
            and(
              eq(schema.accessGroupMembers.memberKind, "user"),
              eq(schema.accessGroupMembers.memberId, userId),
            ),
            and(
              eq(schema.accessGroupMembers.memberKind, "role"),
              eq(schema.accessGroupMembers.memberId, schema.memberAccess.roleId),
            ),
          ),
        ),
      )
      .orderBy(schema.accessGroups.name);
    return { invitation, membership, groups };
  });
  if (!membership && userId !== ctx.userId) throw new NotFoundError();
  return {
    language: user.uiLanguage,
    profile: { ...profile, ...names },
    format: {
      countryLocale: user.countryLocale,
      timeZone: user.timeZone,
      dateFormat: user.dateFormat,
      timeFormat: user.timeFormat,
      numberFormat: user.numberFormat,
      distanceUnit: user.distanceUnit,
    },
    names: { nameOrder: user.nameOrder, nameSort: user.nameSort },
    audit: {
      invitedBy: invitation?.invitedBy ?? null,
      addedAt: (invitation?.createdAt ?? membership?.createdAt)?.toISOString() ?? null,
      joinedAt: (invitation?.acceptedAt ?? membership?.createdAt)?.toISOString() ?? null,
      updatedAt: user.updatedAt.toISOString(),
    },
    groups: groups.map((group) => group.name),
  };
}

const formatInput = z.strictObject({
  countryLocale: z.string().refine(isCountryCode, "Choose a country.").nullable(),
  timeZone: z.string().refine(isValidTimeZone, "Choose a valid time zone.").nullable(),
  dateFormat: z.enum(DATE_PATTERNS).nullable(),
  timeFormat: z.union([z.literal(12), z.literal(24)]).nullable(),
  numberFormat: z.enum(NUMBER_FORMAT_IDS as [NumberFormatId, ...NumberFormatId[]]).nullable(),
  distanceUnit: z.enum(DISTANCE_UNITS).nullable(),
});

const nameInput = z.strictObject({
  nameOrder: z.enum(NAME_ORDER_IDS as [NameOrder, ...NameOrder[]]).nullable(),
  nameSort: z.enum(NAME_SORTS).nullable(),
});

/** How this user wants names shown and sorted; null is the usual order. */
export async function savePersonalNames(userId: string, input: NameFormatInput): Promise<void> {
  const values = parseInput(nameInput, input);
  const rows = await getDb()
    .update(schema.users)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(schema.users.id, userId))
    .returning({ id: schema.users.id });
  if (!rows.length) throw new NotFoundError();
}

/** Null in any place returns that format to the organization's. */
export async function savePersonalFormat(
  userId: string,
  input: PersonalFormatInput,
): Promise<void> {
  const values = parseInput(formatInput, input);
  const rows = await getDb()
    .update(schema.users)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(schema.users.id, userId))
    .returning({ id: schema.users.id });
  if (!rows.length) throw new NotFoundError();
}

/** Replaces the contact details of one user; the display name is built from the two names. */
export async function savePersonalProfile(
  userId: string,
  input: Partial<Record<ProfileField, string>>,
  /** The zone this user works in; a birth date is not after their today. */
  timeZone: string,
): Promise<void> {
  const profile: Record<string, string> = {};
  const errors: Record<string, ReturnType<typeof errorText>[]> = {};
  for (const field of PROFILE_FIELDS) {
    const value = input[field];
    const text = typeof value === "string" ? value.trim() : "";
    if (text.length > LIMITS[field])
      errors[field] = [
        errorText("profileTooLong", `Use at most ${LIMITS[field]} characters.`, {
          max: LIMITS[field],
        }),
      ];
    if (text) profile[field] = text;
  }
  if (!profile.lastName) errors.lastName = [errorText("requiredField", "This field is required.")];
  if (
    profile.birthDate &&
    (!isRecordDay(profile.birthDate) || profile.birthDate > zonedDay(new Date(), timeZone))
  )
    errors.birthDate = [errorText("profileBirthDate", "Enter a past date.")];
  if (profile.website && !/^(https?:\/\/)?[^\s/$.?#][^\s]*\.[^\s]+$/i.test(profile.website))
    errors.website = [errorText("profileWebsite", "Enter a valid web address.")];
  if (Object.keys(errors).length) throw new ValidationError(errors);
  const rows = await getDb()
    .update(schema.users)
    .set({
      profile,
      name: [profile.firstName, profile.lastName].filter(Boolean).join(" "),
      updatedAt: new Date(),
    })
    .where(eq(schema.users.id, userId))
    .returning({ id: schema.users.id });
  if (!rows.length) throw new NotFoundError();
}

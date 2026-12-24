"use server";

import {
  deleteMailSignature,
  type MailSignatureInput,
  type NameFormatInput,
  type PersonalFormatInput,
  type ProfileField,
  saveMailFont,
  saveMailSignature,
  savePersonalFormat,
  savePersonalNames,
  savePersonalProfile,
} from "@crm/core";
import { DEFAULT_ORGANIZATION_TIME_ZONE } from "@crm/core/format";
import type { MailFont } from "@crm/core/mail/mail-font";
import { revalidatePath } from "next/cache";
import { declareActionExempt } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";

async function save(
  orgSlug: string,
  write: (userId: string, timeZone: string) => Promise<void>,
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  try {
    await write(org.userId, org.timeZone ?? DEFAULT_ORGANIZATION_TIME_ZONE);
  } catch (error) {
    return await actionErrorState(error);
  }
  // The name and the formats appear on every page, in every organization of the user.
  revalidatePath("/", "layout");
  return { status: "success" };
}

/** A null format returns the user to the organization's. */
export async function savePersonalFormatAction(
  orgSlug: string,
  input: PersonalFormatInput,
): Promise<ActionState> {
  declareActionExempt("memberOnly", "Changes only the signed-in user's own formats.");
  return save(orgSlug, (userId) => savePersonalFormat(userId, input));
}

export async function savePersonalNamesAction(
  orgSlug: string,
  input: NameFormatInput,
): Promise<ActionState> {
  declareActionExempt("memberOnly", "Changes only how the signed-in user sees names.");
  return save(orgSlug, (userId) => savePersonalNames(userId, input));
}

export async function savePersonalProfileAction(
  orgSlug: string,
  input: Partial<Record<ProfileField, string>>,
): Promise<ActionState> {
  declareActionExempt("memberOnly", "Changes only the signed-in user's own name and details.");
  return save(orgSlug, (userId, timeZone) => savePersonalProfile(userId, input, timeZone));
}

export async function saveSignatureAction(
  orgSlug: string,
  input: MailSignatureInput,
): Promise<ActionState> {
  declareActionExempt("memberOnly", "Changes only the signed-in user's own signatures.");
  return save(orgSlug, (userId) => saveMailSignature(userId, input));
}

export async function deleteSignatureAction(orgSlug: string, id: string): Promise<ActionState> {
  declareActionExempt("memberOnly", "Changes only the signed-in user's own signatures.");
  return save(orgSlug, (userId) => deleteMailSignature(userId, id));
}

export async function saveMailFontAction(orgSlug: string, font: MailFont): Promise<ActionState> {
  declareActionExempt("memberOnly", "Changes only the signed-in user's own font.");
  return save(orgSlug, (userId) => saveMailFont(userId, font));
}

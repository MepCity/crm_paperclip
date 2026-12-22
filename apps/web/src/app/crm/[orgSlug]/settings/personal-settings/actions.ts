"use server";

import {
  deleteMailSignature,
  type MailSignatureInput,
  type PersonalFormatInput,
  type ProfileField,
  saveMailSignature,
  savePersonalFormat,
  savePersonalProfile,
} from "@crm/core";
import { revalidatePath } from "next/cache";
import { declareActionExempt } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";

async function save(
  orgSlug: string,
  write: (userId: string) => Promise<void>,
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  try {
    await write(org.userId);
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

export async function savePersonalProfileAction(
  orgSlug: string,
  input: Partial<Record<ProfileField, string>>,
): Promise<ActionState> {
  declareActionExempt("memberOnly", "Changes only the signed-in user's own name and details.");
  return save(orgSlug, (userId) => savePersonalProfile(userId, input));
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

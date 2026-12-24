import { randomUUID } from "node:crypto";
import { schema } from "@crm/db";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../database";
import { errorText, NotFoundError, parseInput, ValidationError } from "../errors";
import { DEFAULT_MAIL_FONT, MAIL_FONT_SIZES, MAIL_FONTS, type MailFont } from "../mail/mail-font";
import { sanitizeNoteHtml } from "../records/note-html";
import { foldCase } from "../text";

const MAX_SIGNATURES = 20;
const MAX_BODY = 20_000;

/** One ending a person can put under their messages; at most one is added by itself. */
export type MailSignature = { id: string; name: string; bodyHtml: string; isDefault: boolean };
export type MailSignatureInput = Omit<MailSignature, "id"> & { id?: string };

const input = z.strictObject({
  id: z.uuid().optional(),
  name: z.string().trim().max(100),
  bodyHtml: z.string().max(MAX_BODY),
  isDefault: z.boolean(),
});

export async function listMailSignatures(userId: string): Promise<MailSignature[]> {
  const [user] = await getDb()
    .select({ signatures: schema.users.mailSignatures })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  return user?.signatures ?? [];
}

/** Changes the stored list under a lock, so two open pages never drop each other's signature. */
async function change(userId: string, work: (list: MailSignature[]) => MailSignature[]) {
  await getDb().transaction(async (tx) => {
    const [user] = await tx
      .select({ signatures: schema.users.mailSignatures })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .for("update");
    if (!user) throw new NotFoundError();
    await tx
      .update(schema.users)
      .set({ mailSignatures: work(user.signatures) })
      .where(eq(schema.users.id, userId));
  });
}

/** Adds a signature, or replaces the one with this id. */
export async function saveMailSignature(userId: string, value: MailSignatureInput): Promise<void> {
  const { id, name, isDefault, bodyHtml } = parseInput(input, value);
  const body = sanitizeNoteHtml(bodyHtml);
  const errors: Record<string, ReturnType<typeof errorText>[]> = {};
  if (!name) errors.name = [errorText("requiredField", "This field is required.")];
  if (!body.replace(/<[^>]*>|&nbsp;|\s/g, ""))
    errors.bodyHtml = [errorText("requiredField", "This field is required.")];
  await change(userId, (list) => {
    if (list.some((other) => other.id !== id && foldCase(other.name) === foldCase(name)))
      errors.name = [
        errorText("signatureNameTaken", "You already have a signature with this name."),
      ];
    if (Object.keys(errors).length) throw new ValidationError(errors);
    if (id && !list.some((other) => other.id === id)) throw new NotFoundError();
    if (!id && list.length >= MAX_SIGNATURES)
      throw new ValidationError({
        name: [
          errorText("signatureLimit", `You can keep at most ${MAX_SIGNATURES} signatures.`, {
            max: MAX_SIGNATURES,
          }),
        ],
      });
    const saved = { id: id ?? randomUUID(), name, bodyHtml: body, isDefault };
    const next = id ? list.map((other) => (other.id === id ? saved : other)) : [...list, saved];
    return isDefault ? next.map((other) => ({ ...other, isDefault: other.id === saved.id })) : next;
  });
}

export async function deleteMailSignature(userId: string, id: string): Promise<void> {
  await change(userId, (list) => list.filter((signature) => signature.id !== id));
}

export async function getMailFont(userId: string): Promise<MailFont> {
  const [user] = await getDb()
    .select({ family: schema.users.mailFont, size: schema.users.mailFontSize })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  return {
    family: MAIL_FONTS.find((family) => family === user?.family) ?? DEFAULT_MAIL_FONT.family,
    size: MAIL_FONT_SIZES.find((size) => size === user?.size) ?? DEFAULT_MAIL_FONT.size,
  };
}

const fontInput = z.strictObject({ family: z.enum(MAIL_FONTS), size: z.literal(MAIL_FONT_SIZES) });

export async function saveMailFont(userId: string, value: MailFont): Promise<void> {
  const { family, size } = parseInput(fontInput, value);
  await getDb()
    .update(schema.users)
    .set({ mailFont: family, mailFontSize: size })
    .where(eq(schema.users.id, userId));
}

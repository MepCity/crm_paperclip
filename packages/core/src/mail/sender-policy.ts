import { AppError, errorText } from "../errors";
import { organizationSenderId } from "./sender-name";
import { type MailRepository, mailboxAddressSchema } from "./types";

export type MailSenderPolicy = {
  canChoose: boolean;
  defaultAddressId: string | null;
  defaultUnavailable: boolean;
};

export const personalSenderPolicy: MailSenderPolicy = {
  canChoose: true,
  defaultAddressId: null,
  defaultUnavailable: false,
};

export async function mailSenderPolicy(repository: MailRepository, orgId: string, userId: string) {
  return (await repository.senderPolicy?.(orgId, userId)) ?? personalSenderPolicy;
}

export type SenderPolicyFailure = "sender_choice_disabled" | "default_sender_unavailable";

export function senderPolicyFailure(
  policy: MailSenderPolicy,
  addressId: string | null | undefined,
  queued = false,
): SenderPolicyFailure | undefined {
  if (!policy.canChoose && addressId !== undefined && addressId !== policy.defaultAddressId)
    return "sender_choice_disabled";
  if (
    !queued &&
    policy.defaultUnavailable &&
    (addressId === undefined || addressId === policy.defaultAddressId)
  )
    return "default_sender_unavailable";
}

export function senderPolicyError(reason: SenderPolicyFailure): AppError {
  return reason === "sender_choice_disabled"
    ? new AppError(
        "sender_choice_disabled",
        errorText("mailSenderChoiceDisabled", "Use the sender set by your administrator."),
      )
    : new AppError(
        "default_sender_unavailable",
        errorText(
          "mailDefaultSenderUnavailable",
          "The default organization sender is unavailable. Ask your administrator to check it.",
        ),
      );
}

/** Cadences and journeys retain their existing missing-personal-address outcomes. */
export async function automaticSender(
  repository: MailRepository,
  organizationId: string,
  userId: string,
  login: () => Promise<string | undefined>,
) {
  const policy = await mailSenderPolicy(repository, organizationId, userId);
  if (policy.defaultUnavailable) return { reason: "default_sender_unavailable" } as const;
  if (policy.defaultAddressId) return { mailboxId: organizationSenderId(policy.defaultAddressId) };
  const box = (await repository.mailboxesOf(organizationId, userId)).find(
    ({ status }) => status === "connected",
  );
  if (!box) return { reason: "no_mail_account" } as const;
  const address = mailboxAddressSchema.safeParse(box.address ?? (await login()));
  return address.success
    ? { mailboxId: box.id, from: { address: address.data } }
    : ({ reason: "missing_mailbox_address" } as const);
}

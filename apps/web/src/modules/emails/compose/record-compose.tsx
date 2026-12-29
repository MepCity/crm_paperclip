"use client";

import { isMaskText } from "@crm/core/masking/model";
import { useEffect, useState } from "react";
import { useRecord } from "@/lib/api/client/hooks";
import type { RecordRef } from "./drafts-port";
import { fetchComposeSenders } from "./http-port";
import { MailCompose, type MailComposeProps } from "./mail-compose";

/** From before every permission: the server refuses the click, and the next one knows it. */
const UNKNOWN = new Date(0).toISOString();

/** The connected accounts; null until they are known, and nothing can be sent before that. */
function useComposeSenders() {
  const [senders, setSenders] = useState<Awaited<ReturnType<typeof fetchComposeSenders>> | null>(
    null,
  );
  const [reading, setReading] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another number reads them again.
  useEffect(() => {
    let live = true;
    fetchComposeSenders().then(
      (rows) => live && setSenders(rows),
      // The server decides on Send.
      () => live && setSenders((known) => known ?? { data: [], permission: UNKNOWN }),
    );
    return () => {
      live = false;
    };
  }, [reading]);
  return { senders, readAgain: () => setReading((times) => times + 1) };
}

/** Whom a message about a record goes to: its own address, or the person it is linked to. */
export type RecordRecipient = { address: string } | { person: RecordRef } | null;

export function recordRecipient(fields: Readonly<Record<string, unknown>>): RecordRecipient {
  const { Email: email } = fields;
  // Nobody can be written to at a mask.
  if (isMaskText(email)) return null;
  if (typeof email === "string" && email.trim()) return { address: email.trim() };
  for (const name of ["Contact_Name", "Who_Id"]) {
    const link = fields[name];
    if (typeof link !== "object" || link === null || !("id" in link)) continue;
    if (typeof link.id !== "string") continue;
    const module = "module" in link && typeof link.module === "string" ? link.module : "Contacts";
    return { person: { module, id: link.id } };
  }
  return null;
}

type Props = Pick<
  MailComposeProps,
  "record" | "draftId" | "initialFiles" | "initialMessage" | "onClose" | "onSent"
> & {
  recipient?: RecordRecipient;
};

/** Compose window for one record, or for one of its drafts. */
export function RecordCompose({ recipient = null, ...props }: Props) {
  if (recipient && "person" in recipient && !props.draftId) {
    return <PersonCompose person={recipient.person} {...props} />;
  }
  const address = recipient && "address" in recipient ? recipient.address : "";
  return <ConnectedCompose initialTo={address} {...props} />;
}

function PersonCompose({ person, ...props }: { person: RecordRef } & Omit<Props, "recipient">) {
  const { data, isError } = useRecord(person.module, person.id);
  // A person the user cannot open gives an empty To field, not an error.
  if (!data && !isError) return null;
  const email = data?.fields.Email;
  return (
    <ConnectedCompose
      initialTo={typeof email === "string" && !isMaskText(email) ? email : ""}
      {...props}
    />
  );
}

function ConnectedCompose(props: Omit<MailComposeProps, "mailboxes">) {
  const { senders, readAgain } = useComposeSenders();
  return (
    <MailCompose
      mailboxes={senders?.data ?? null}
      senderSelection={senders?.selection}
      sending={senders?.sending}
      permission={senders?.permission}
      onSendingChanged={readAgain}
      {...props}
    />
  );
}

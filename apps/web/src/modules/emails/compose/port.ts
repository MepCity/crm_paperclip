import type { ComposeMail } from "../../../../../../packages/core/src/mail/outbox";
import type { RecordRef } from "./drafts-port";

export type ComposeMailInput = Omit<ComposeMail, "bodyRef"> & {
  body: string;
  /** The message as it was designed; `body` is its text. */
  bodyHtml?: string;
  /** One message to each recipient instead of one to all of them. */
  separately?: boolean;
  /** The permission to send that held at the click, as `fetchComposeSenders` named it. */
  permission?: string;
  /** The draft it is sent from: the server sends one in the same state only once. */
  draft?: { id: string; senderChosen: boolean };
  /** The record it is written on; its lock may forbid email. */
  record?: RecordRef;
};
/** Without a connected account there is no mailbox to name; the server then refuses. */
export type UnconnectedMailInput = Omit<ComposeMailInput, "mailboxId" | "from">;
export interface MailComposePort {
  send(
    input: ComposeMailInput | UnconnectedMailInput,
  ): Promise<{ id: string; scheduledAt?: string | null }>;
}
/** Nobody, or only the test address, can be written to; absent when everybody can. */
export type ComposeSendingLimit = "closed" | "test";
export type ComposeSenderSelection = {
  canChoose: boolean;
  defaultId: string | null;
  defaultUnavailable: boolean;
};
export type ComposeMailbox = { id: string; address: string; name?: string };

// Fixture-only configuration. Never reads a real mailbox or invokes a transport.
export const fixtureComposeMailboxes: readonly ComposeMailbox[] = [
  { id: "fixture-mailbox", address: "alex@example.com", name: "Alex Morgan" },
];
export const fixtureComposePort: MailComposePort = {
  async send(input) {
    return { id: input.idempotencyKey, scheduledAt: input.scheduledAt };
  },
};

// outbox.ts also imports server services. Keep its runtime graph out of the browser;
// a contract test pins this browser limit to MAX_OUTBOUND_ATTACHMENT_BYTES.
export const composeAttachmentByteLimit = 20 * 1024 * 1024;

/** One of the writer's own signatures (Personal Settings). */
export type ComposeSignature = { id: string; name: string; bodyHtml: string; isDefault: boolean };

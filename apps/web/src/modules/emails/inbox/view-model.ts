export const emailFolders = [
  { id: "inbox" },
  { id: "sent" },
  { id: "drafts" },
  { id: "scheduled" },
] as const;

export type EmailFolder = (typeof emailFolders)[number]["id"];
export const emailSendStates = [
  "scheduled",
  "sending",
  "failed",
  "stopped",
  "opted_out",
  "mailbox_disconnected",
  "sender_address_changed",
  "sender_choice_disabled",
  "organization_sender_deleted",
  "organization_sender_forbidden",
  "mail_sending_closed",
  "recipient_not_allowed",
  "mail_sending_changed",
  "mail_not_permitted",
  "unknown",
] as const;
export type EmailSendState = (typeof emailSendStates)[number];
export type EmailAddress = { name: string; address: string };
export type EmailMessage = {
  id: string;
  from: EmailAddress;
  replyTo?: readonly EmailAddress[];
  to: readonly EmailAddress[];
  cc: readonly EmailAddress[];
  date: string;
  body: string;
  needsContent?: boolean;
  folder?: "inbox" | "sent" | "draft";
  attachments: readonly {
    id: string;
    name: string;
    sizeLabel: string;
    unavailable?: boolean;
    tooLarge?: boolean;
    downloadable?: boolean;
  }[];
};
export type EmailConversation = {
  id: string;
  folder: EmailFolder;
  subject: string;
  snippet: string;
  unread: boolean;
  starred?: boolean;
  /** On the reader's own mail: others who can open a linked record may read it. */
  shared?: boolean;
  /** Only on what another member shared; `former` once that person has left the organization. */
  owner?: { name: string; former: boolean };
  /** Its last message has not been sent: it waits, or it could not be sent. */
  state?: EmailSendState;
  replySenderId?: string;
  messages: readonly EmailMessage[];
};
export type InboxViewModel = {
  connected: boolean;
  accessEnded?: boolean;
  sync?: { lastAt: string | null };
  conversations: readonly EmailConversation[];
  /** Where the next page starts, if the folder has more. */
  next?: string;
  /** How many the folder has, if that is more than what is loaded. */
  total?: number;
};

export function resolveInboxSelection(
  model: InboxViewModel,
  folderParam: string | null,
  messageParam: string | null,
) {
  const folder = emailFolders.find((item) => item.id === folderParam)?.id ?? "inbox";
  const conversations = model.conversations.filter((item) => item.folder === folder);
  return {
    folder,
    conversations,
    selected: conversations.find((item) => item.id === messageParam),
  };
}

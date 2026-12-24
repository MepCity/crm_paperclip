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
  "unknown",
] as const;
export type EmailSendState = (typeof emailSendStates)[number];
export type EmailAddress = { name: string; address: string };
export type EmailMessage = {
  id: string;
  from: EmailAddress;
  to: readonly EmailAddress[];
  cc: readonly EmailAddress[];
  date: string;
  body: string;
  attachments: readonly { id: string; name: string; sizeLabel: string }[];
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
  messages: readonly EmailMessage[];
};
export type InboxViewModel = {
  connected: boolean;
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
  const conversations = model.connected
    ? model.conversations.filter((item) => item.folder === folder)
    : [];
  return {
    folder,
    conversations,
    selected: conversations.find((item) => item.id === messageParam),
  };
}

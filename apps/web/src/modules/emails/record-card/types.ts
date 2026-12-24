import type { MailRecordModule } from "@/lib/mail/http-port";
import type { RelatedListControlDefinition } from "@/modules/types";
import type { RecordRecipient } from "../compose/record-compose";
import type { EmailConversation } from "../inbox/view-model";

export type EmailParentModule = MailRecordModule;

export type EmailTabKey = "mails" | "drafts" | "scheduled";

export interface EmailRecordPage {
  conversations: EmailConversation[];
  /** Cursor of the next page, if there is one. */
  next?: string;
}

export type EmailRecordCardLoader = (
  parentModule: EmailParentModule | undefined,
  recordId: string | undefined,
  /** `waiting`: what waits to be sent, instead of what was sent and received. */
  options: { waiting: boolean; after?: string },
) => Promise<EmailRecordPage>;

export interface EmailTabItem {
  id: EmailTabKey;
  label: string;
}

export interface EmailRecordCardViewModel {
  parentModule: EmailParentModule;
  recordId?: string;
  activeTab: EmailTabKey;
  tabs: readonly EmailTabItem[];
  emptyStateText: string;
  composeTooltip: string;
  composeDisabled: boolean;
}

export interface EmailsRecordCardProps {
  parentModule?: EmailParentModule;
  recordId?: string;
  recipient?: RecordRecipient;
  targetId?: string;
  subtabRowEndControl?: RelatedListControlDefinition;
  initialTab?: EmailTabKey;
  onTabChange?: (tab: EmailTabKey) => void;
  tooltipOpen?: boolean;
  load?: EmailRecordCardLoader;
  loader?: EmailRecordCardLoader;
}

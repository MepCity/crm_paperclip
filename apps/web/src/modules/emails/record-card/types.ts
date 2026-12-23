import type { RelatedListControlDefinition } from "@/modules/types";
import type { RecordRecipient } from "../compose/record-compose";
import type { EmailConversation } from "../inbox/view-model";

export type EmailParentModule = "Leads" | "Contacts" | "Accounts" | "Deals" | "Quotes" | "Invoices";

export type EmailTabKey = "mails" | "drafts" | "scheduled";

export type EmailRecordCardLoader = (
  parentModule?: EmailParentModule,
  recordId?: string,
) => Promise<EmailConversation[]>;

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

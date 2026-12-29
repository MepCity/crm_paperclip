export * from "./drafts";
export * from "./outbox";
export { assertRecipientAllowed, assertSendingAllowed } from "./recipient-policy";
export {
  forwardRecipients,
  forwardSubject,
  INTERIM_REPLY_ATTRIBUTION,
  type MailRecipients,
  normalizeSubject,
  type QuoteAttribution,
  quotePlainText,
  type ReplyHeadersResult,
  type ReplyMode,
  replyHeaders,
  replyRecipients,
  replySubject,
} from "./reply";
export { createInMemoryMailRepository, type InMemoryMailRepository } from "./repository";
export { createMailService, type MailServiceOptions, normalizeMailAddress } from "./service";
export * from "./sync";
export {
  TEMPLATE_ATTACHMENTS_MAX,
  TEMPLATE_ATTACHMENTS_MAX_BYTES,
  TEMPLATE_IMAGE_MAX_BYTES,
  type TemplateFile,
} from "./template-files";
export * from "./templates";
export * from "./types";

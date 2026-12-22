import { Icons } from "@/components/ui/icon";
import { toast } from "@/components/ui/toast";
import { english } from "@/i18n/catalogs";
import { moduleRecordPath } from "@/lib/crm-paths";
import { buildAccountsRecordMoreMenuGroups } from "../accounts/accounts-record-more-options";
import {
  ACCOUNTS_TIMELINE_MODULE_OPTIONS,
  ACCOUNTS_TIMELINE_SOURCE_OPTIONS,
  ACCOUNTS_TIMELINE_SUBTABS,
  normalizeAccountsEventKind,
} from "../accounts/accounts-timeline";
import { documentLanguageText } from "../document-language-text";
import type { ModuleScreenDefinition } from "../types";
import { QUOTES_LIST_CURRENCY_CODE, quotesListPageConfig } from "./list-config";
import { buildQuotesFilterGroups } from "./list-filters";
import { findInvoicesFromQuote } from "./quote-invoices";
import { buildQuotesBusinessCardFields, buildQuotesDetailSections } from "./quotes-detail-sections";
import {
  QUOTES_DELETE_CONFIRM_MESSAGE,
  QUOTES_DELETE_CONFIRM_TITLE,
  quotesFormRules,
} from "./quotes-form-rules";
import { isQuoteInlineEditable } from "./quotes-inline-edit";
import { formatQuotesLastUpdateLabel } from "./quotes-last-update";
import { quotesRecordHeaderIdentity } from "./quotes-record-header";
import { quotesRelatedListRail, quotesRelatedLists } from "./quotes-related-lists";

/**
 * Registered in `registry.ts`. The more-options menu and the timeline are temporary
 * Accounts bindings. The line-item table is integrated separately (ADR 0016).
 */
export const quotesScreenDefinition: ModuleScreenDefinition = {
  apiName: "Quotes",
  tab: "Quotes",
  singularLabel: "Quote",
  pluralLabel: "Quotes",
  pageTitle: "Quotes",
  navigation: { id: "quotes", icon: Icons.handshake, group: "flat" },
  list: quotesListPageConfig,
  listCurrencyCode: QUOTES_LIST_CURRENCY_CODE,
  searchColumns: ["Subject", "Quote_Number", "Quote_Stage", "Owner"],
  buildFilterGroups: buildQuotesFilterGroups,
  form: {
    rules: quotesFormRules,
  },
  detail: {
    header: quotesRecordHeaderIdentity,
    hasPortrait: false,
    recordNavigation: true,
    buildHeaderCommands: (
      record,
      { editHref, printHref, orgSlug, navigate, confirm, convertQuoteToInvoice, findRecords },
    ) => [
      {
        id: "convert",
        label: english.records.actions.convert,
        variant: "secondary" as const,
        menu: [
          {
            id: "convert-invoice",
            label: documentLanguageText("metadata.modules.Invoices.singular"),
            onAction: async () => {
              // Converting again is allowed, but the user first sees the invoices already made.
              const existing = findRecords
                ? await findInvoicesFromQuote(record, findRecords).catch(() => [])
                : [];
              confirm({
                title: documentLanguageText("commerce.quotes.convertTitle"),
                message: documentLanguageText(
                  existing.length
                    ? "commerce.quotes.convertAgainMessage"
                    : "commerce.quotes.convertMessage",
                ),
                links: existing.map((invoice) => ({
                  label: [invoice.fields.Invoice_Number, invoice.fields.Subject]
                    .filter((part) => typeof part === "string" && part)
                    .join(" · "),
                  href: moduleRecordPath(orgSlug ?? "", "Invoices", invoice.id),
                })),
                confirmLabel: documentLanguageText("records.actions.convert"),
                onConfirm: async () => {
                  try {
                    if (!convertQuoteToInvoice)
                      throw new Error(
                        documentLanguageText("commerce.quotes.conversionUnsupported"),
                      );
                    const invoiceId = await convertQuoteToInvoice();
                    navigate(moduleRecordPath(orgSlug ?? "", "Invoices", invoiceId));
                  } catch (error) {
                    const failed = documentLanguageText("commerce.quotes.conversionFailed");
                    const message = error instanceof Error ? error.message : failed;
                    toast({ variant: "danger", title: failed, message });
                    throw error;
                  }
                },
              });
            },
          },
        ],
      },
      ...(printHref
        ? [
            {
              id: "print-preview",
              label: english.records.actions.printPreview,
              variant: "secondary" as const,
              href: printHref,
            },
          ]
        : []),
      {
        id: "edit",
        label: english.common.actions.edit,
        variant: "secondary" as const,
        href: editHref,
      },
    ],
    businessCard: buildQuotesBusinessCardFields,
    sections: buildQuotesDetailSections,
    inlineEditable: isQuoteInlineEditable,
    lastUpdate: formatQuotesLastUpdateLabel,
    lastUpdatePlacement: "tab-row",
    moreOptions: (handlers) => buildAccountsRecordMoreMenuGroups(handlers, "Quote"),
    deleteTitle: QUOTES_DELETE_CONFIRM_TITLE,
    deleteMessage: QUOTES_DELETE_CONFIRM_MESSAGE,
    relatedLists: quotesRelatedLists,
    relatedListRail: quotesRelatedListRail,
    timeline: {
      subtabs: ACCOUNTS_TIMELINE_SUBTABS,
      modules: ACCOUNTS_TIMELINE_MODULE_OPTIONS,
      sources: ACCOUNTS_TIMELINE_SOURCE_OPTIONS,
      normalizeEventKind: normalizeAccountsEventKind,
      upcomingAutomatedActions: {
        label: english.records.chrome.upcomingActions,
        laterModule: "M12",
      },
    },
  },
};

import type { ConversionTarget, ConvertibleModule } from "@crm/core/records";
import type { RecordCommand } from "@/components/records/detail/record-header";
import { toast } from "@/components/ui/toast";
import { english, type MessageKey } from "@/i18n/catalogs";
import { moduleRecordPath } from "@/lib/crm-paths";
import { documentLanguageText } from "../document-language-text";
import type { ModuleScreenDefinition } from "../types";

type Actions = Parameters<NonNullable<ModuleScreenDefinition["detail"]["buildHeaderCommands"]>>[1];

/** Confirmation of every pair of documents, by source and target. */
const TEXTS: Record<
  ConvertibleModule,
  Partial<Record<ConversionTarget, readonly [title: MessageKey, message: MessageKey]>>
> = {
  Quotes: {
    Sales_Orders: ["commerce.quotes.convertTitle", "commerce.quotes.convertOrderMessage"],
    Invoices: ["commerce.quotes.convertTitle", "commerce.quotes.convertMessage"],
  },
  Sales_Orders: {
    Invoices: ["commerce.salesOrders.convertTitle", "commerce.salesOrders.convertMessage"],
  },
};

/** The Convert menu of a document. Without a target left (already converted) there is no button. */
export function convertCommands(
  source: ConvertibleModule,
  { orgSlug, navigate, confirm, convertTo, convertTargets }: Actions,
): RecordCommand[] {
  const menu = (convertTargets ?? []).flatMap((target) => {
    const texts = TEXTS[source][target];
    if (!texts) return [];
    return [
      {
        id: target === "Invoices" ? "convert-invoice" : "convert-sales-order",
        label: documentLanguageText(
          target === "Invoices"
            ? "metadata.modules.Invoices.singular"
            : "metadata.modules.Sales_Orders.singular",
        ),
        onAction: () =>
          confirm({
            title: documentLanguageText(texts[0]),
            message: documentLanguageText(texts[1]),
            confirmLabel: documentLanguageText("records.actions.convert"),
            onConfirm: async () => {
              try {
                if (!convertTo)
                  throw new Error(documentLanguageText("commerce.quotes.conversionUnsupported"));
                navigate(moduleRecordPath(orgSlug ?? "", target, await convertTo(target)));
              } catch (error) {
                const failed = documentLanguageText("commerce.quotes.conversionFailed");
                const message = error instanceof Error ? error.message : failed;
                toast({ variant: "danger", title: failed, message });
                throw error;
              }
            },
          }),
      },
    ];
  });
  if (!menu.length) return [];
  return [
    { id: "convert", label: english.records.actions.convert, variant: "secondary" as const, menu },
  ];
}

import { isPricingModel, PRICE_RANGES_FIELD } from "@crm/core/records/price-books";
import { priceRangesSection } from "@/components/records/detail/price-ranges-section";
import { Icons } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";
import { INVENTORY_OMITTED_FIELDS, inventoryScreenDefinition } from "../inventory/definition";
import { attachmentsList, notesList } from "../inventory/related-lists";
import { linkedRecordsList } from "../linked-records-list";
import type { ModuleScreenDefinition } from "../types";
import { priceBooksListConfig } from "./list-config";

/** Built on first use. */
export const priceBooksScreenDefinition = (): ModuleScreenDefinition =>
  inventoryScreenDefinition({
    list: priceBooksListConfig,
    navigation: { id: "price-books", icon: Icons.bookOpen },
    searchColumns: ["Price_Book_Name", "Pricing_Model", "Owner"],
    empty: english.commerce.priceBooks,
    form: {
      fallbackColumns: {
        "Price Book Information": [
          ["Owner", "Active"],
          ["Price_Book_Name", "Pricing_Model"],
        ],
      },
      // Ranges belong to a pricing model: they appear once one is chosen.
      dynamic: ({ Pricing_Model }) =>
        isPricingModel(Pricing_Model)
          ? {}
          : { hidden: [PRICE_RANGES_FIELD], hiddenSections: ["Pricing Details"] },
      omitted: INVENTORY_OMITTED_FIELDS,
      defaultValues: { Active: true },
    },
    subforms: { [PRICE_RANGES_FIELD]: priceRangesSection },
    businessCard: ["Pricing_Model", "Active", "Owner"],
    relatedLists: [
      notesList("Price_Books"),
      linkedRecordsList("Price_Books", "Products", 2),
      attachmentsList("Price_Books", 3),
    ],
  });

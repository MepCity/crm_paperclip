import { isPricingModel, PRICE_RANGES_FIELD } from "@crm/core/records/price-books";
import { priceRangesSection } from "@/components/records/detail/price-ranges-section";
import { Icons } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";
import { INVENTORY_OMITTED_FIELDS, inventoryScreenDefinition } from "../inventory/definition";
import { attachmentsList, notesList } from "../inventory/related-lists";
import { linkedRecordsList } from "../linked-records-list";
import type { ModuleScreenDefinition } from "../types";

/** Built on first use: the shared cards import the registry, which imports this file. */
export const priceBooksScreenDefinition = (): ModuleScreenDefinition =>
  inventoryScreenDefinition({
    apiName: "Price_Books",
    navigation: { id: "price-books", icon: Icons.bookOpen },
    title: { field: "Price_Book_Name", label: english.metadata.fields.Price_Book_Name },
    searchColumns: ["Price_Book_Name", "Pricing_Model", "Owner"],
    sortFieldLabels: [
      "Active",
      "Created Time",
      "Modified Time",
      "Price Book Name",
      "Price Book Owner",
      "Pricing Model",
    ],
    massActions: true,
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

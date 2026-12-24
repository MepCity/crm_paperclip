import { Icons } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";
import { INVENTORY_OMITTED_FIELDS, inventoryScreenDefinition } from "../inventory/definition";
import {
  activityLists,
  attachmentsList,
  connectedRecordsList,
  notesList,
  relatedRecordsList,
} from "../inventory/related-lists";
import type { ModuleScreenDefinition } from "../types";

/** The record page was not observed; its lists follow the related modules of the list filter. */
/** Built on first use: the shared cards import the registry, which imports this file. */
export const vendorsScreenDefinition = (): ModuleScreenDefinition =>
  inventoryScreenDefinition({
    apiName: "Vendors",
    navigation: { id: "vendors", icon: Icons.store },
    title: { field: "Vendor_Name", label: english.metadata.fields.Vendor_Name },
    searchColumns: ["Vendor_Name", "Email", "Phone", "Owner"],
    sortFieldLabels: [
      "Category",
      "Created Time",
      "Email",
      "GL Account",
      "Modified Time",
      "Phone",
      "Vendor Name",
      "Vendor Owner",
      "Website",
    ],
    massActions: true,
    empty: english.commerce.vendors,
    form: {
      fallbackColumns: {
        "Vendor Information": [
          ["Owner", "Phone", "Website", "Category"],
          ["Vendor_Name", "Email", "GL_Account", "Email_Opt_Out"],
        ],
      },
      countries: [{ field: "Country", state: "State" }],
      labelLines: {
        Flat_House_No_Building_Apartment_Name: [
          "Flat / House No./",
          "Building /",
          "Apartment Name",
        ],
      },
      addresses: [
        {
          field: "Address",
          country: "Country",
          state: "State",
          latitude: "Latitude",
          longitude: "Longitude",
          coordinates: "Coordinates",
          subfields: [
            "Country",
            "Flat_House_No_Building_Apartment_Name",
            "Street",
            "City",
            "State",
            "Zip_Code",
            "Latitude",
            "Longitude",
          ],
        },
      ],
      omitted: INVENTORY_OMITTED_FIELDS,
      defaultValues: { GL_Account: "Sales-Software" },
    },
    merge: {
      criterionFields: ["Vendor_Name", "Email", "Phone", "Website"],
      matchingColumns: ["Vendor_Name", "Email", "Phone", "Website", "Category", "Owner"],
    },
    businessCard: ["Phone", "Email", "Website", "Owner"],
    relatedLists: [
      notesList("Vendors"),
      connectedRecordsList("Vendors", 1.2),
      attachmentsList("Vendors", 2),
      relatedRecordsList("Products", "Vendor_Name", 3),
      relatedRecordsList("Purchase_Orders", "Vendor_Name", 4),
      relatedRecordsList("Contacts", "Vendor_Name", 5),
      ...activityLists("Vendors", 6),
    ],
  });

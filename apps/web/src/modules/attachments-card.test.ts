import { ATTACHMENT_CARD_MODULES, supportsAttachmentCard } from "@crm/core/attachments/modules";
import { describe, expect, it } from "vitest";
import { accountsRelatedLists } from "./accounts/accounts-related-lists";
import { activityRelatedLists } from "./activity-related-lists";
import { appointmentsScreenDefinition } from "./appointments/definition";
import { campaignsRelatedLists } from "./campaigns/campaigns-related-lists";
import { casesRelatedLists } from "./cases/cases-related-lists";
import { contactsRelatedLists } from "./contacts/contacts-related-lists";
import { dealsRelatedLists } from "./deals/deals-related-lists";
import { invoicesRelatedLists } from "./invoices/invoices-related-lists";
import { createLeadsRelatedLists } from "./leads/leads-related-lists";
import {
  dealRegistrationsScreenDefinition,
  partnerCompaniesScreenDefinition,
  partnerContactsScreenDefinition,
} from "./partners/definition";
import { priceBooksScreenDefinition } from "./price-books/definition";
import { productsRelatedLists } from "./products/products-related-lists";
import { projectsScreenDefinition } from "./projects/definition";
import { purchaseOrdersScreenDefinition } from "./purchase-orders/definition";
import { quotesRelatedLists } from "./quotes/quotes-related-lists";
import { salesOrdersScreenDefinition } from "./sales-orders/definition";
import { servicesScreenDefinition } from "./services/definition";
import { solutionsRelatedLists } from "./solutions/solutions-related-lists";
import type { RelatedListDefinition } from "./types";
import { vendorsScreenDefinition } from "./vendors/definition";

describe("attachments card contract", () => {
  it("calls carry notes only, as in the reference", () => {
    expect(activityRelatedLists("Calls").map((card) => card.id)).toEqual(["notes"]);
  });

  it("every supported module mounts the attachments card", () => {
    const listMap: Record<string, readonly RelatedListDefinition[]> = {
      Leads: createLeadsRelatedLists(),
      Contacts: contactsRelatedLists,
      Accounts: accountsRelatedLists,
      Deals: dealsRelatedLists,
      Campaigns: campaignsRelatedLists,
      Cases: casesRelatedLists,
      Solutions: solutionsRelatedLists,
      Quotes: quotesRelatedLists,
      Invoices: invoicesRelatedLists,
      Products: productsRelatedLists,
      Vendors: vendorsScreenDefinition().detail.relatedLists ?? [],
      Price_Books: priceBooksScreenDefinition().detail.relatedLists ?? [],
      Sales_Orders: salesOrdersScreenDefinition().detail.relatedLists ?? [],
      Purchase_Orders: purchaseOrdersScreenDefinition().detail.relatedLists ?? [],
      Services__s: servicesScreenDefinition().detail.relatedLists ?? [],
      Appointments__s: appointmentsScreenDefinition().detail.relatedLists ?? [],
      Partner_Companies: partnerCompaniesScreenDefinition().detail.relatedLists ?? [],
      Partner_Contacts: partnerContactsScreenDefinition().detail.relatedLists ?? [],
      Deal_Registrations: dealRegistrationsScreenDefinition().detail.relatedLists ?? [],
      Projects: projectsScreenDefinition().detail.relatedLists ?? [],
      Tasks: activityRelatedLists("Tasks"),
      Events: activityRelatedLists("Events"),
    };

    for (const module of ATTACHMENT_CARD_MODULES) {
      expect(supportsAttachmentCard(module)).toBe(true);
      const lists = listMap[module];
      expect(lists, `${module} related lists`).toBeDefined();
      const attachments = lists?.find((card) => card.id === "attachments");
      expect(attachments, `${module} attachments card`).toBeDefined();
      expect(attachments?.renderCard, `${module} renderCard`).toBeDefined();

      const element = attachments?.renderCard?.({
        record: { id: "rec-1", fields: {} },
        orgSlug: "test-org",
        recordPath: () => "/",
        definition: attachments,
      });
      expect(element).toMatchObject({
        props: { parentModule: module, parentId: "rec-1", targetId: "related-list-attachments" },
      });
      if (module === "Cases" || module === "Solutions") {
        expect(attachments?.moduleKey).toBe("M8");
        expect(
          attachments?.upperControls?.find((control) => control.id === "attach")?.moduleKey,
        ).toBeUndefined();
      }
    }
  });
});

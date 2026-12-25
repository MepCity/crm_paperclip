"use client";

import { isMadeModule } from "@crm/core/records/made-modules";
import dynamic from "next/dynamic";
import type { ReactNode } from "react";
import { definitionProvider, type LatePage, orTryAgain } from "./page-definition";

type Screens = LatePage<{ children?: ReactNode }>;

/**
 * The screens of each module, fetched for the module a page shows and for no other. The server
 * names the files in the page it sends, so opening a page waits for nothing more; `registry.ts`
 * has the same screens for the code of the server.
 */
const screens: Readonly<Record<string, Screens>> = {
  Leads: dynamic(() =>
    orTryAgain(() =>
      import("./leads/definition").then((code) => definitionProvider(code.leadsScreenDefinition)),
    ),
  ),
  Contacts: dynamic(() =>
    orTryAgain(() =>
      import("./contacts/definition").then((code) =>
        definitionProvider(code.contactsScreenDefinition),
      ),
    ),
  ),
  Accounts: dynamic(() =>
    orTryAgain(() =>
      import("./accounts/definition").then((code) =>
        definitionProvider(code.accountsScreenDefinition),
      ),
    ),
  ),
  Deals: dynamic(() =>
    orTryAgain(() =>
      import("./deals/definition").then((code) => definitionProvider(code.dealsScreenDefinition)),
    ),
  ),
  Tasks: dynamic(() =>
    orTryAgain(() =>
      import("./tasks/definition").then((code) => definitionProvider(code.tasksScreenDefinition)),
    ),
  ),
  Events: dynamic(() =>
    orTryAgain(() =>
      import("./meetings/definition").then((code) =>
        definitionProvider(code.meetingsScreenDefinition),
      ),
    ),
  ),
  Calls: dynamic(() =>
    orTryAgain(() =>
      import("./calls/definition").then((code) => definitionProvider(code.callsScreenDefinition)),
    ),
  ),
  Campaigns: dynamic(() =>
    orTryAgain(() =>
      import("./campaigns/definition").then((code) =>
        definitionProvider(code.campaignsScreenDefinition),
      ),
    ),
  ),
  Cases: dynamic(() =>
    orTryAgain(() =>
      import("./cases/definition").then((code) => definitionProvider(code.casesScreenDefinition)),
    ),
  ),
  Solutions: dynamic(() =>
    orTryAgain(() =>
      import("./solutions/definition").then((code) =>
        definitionProvider(code.solutionsScreenDefinition),
      ),
    ),
  ),
  Products: dynamic(() =>
    orTryAgain(() =>
      import("./products/definition").then((code) =>
        definitionProvider(code.productsScreenDefinition),
      ),
    ),
  ),
  Quotes: dynamic(() =>
    orTryAgain(() =>
      import("./quotes/definition").then((code) => definitionProvider(code.quotesScreenDefinition)),
    ),
  ),
  Sales_Orders: dynamic(() =>
    orTryAgain(() =>
      import("./sales-orders/definition").then((code) =>
        definitionProvider(code.salesOrdersScreenDefinition()),
      ),
    ),
  ),
  Purchase_Orders: dynamic(() =>
    orTryAgain(() =>
      import("./purchase-orders/definition").then((code) =>
        definitionProvider(code.purchaseOrdersScreenDefinition()),
      ),
    ),
  ),
  Invoices: dynamic(() =>
    orTryAgain(() =>
      import("./invoices/definition").then((code) =>
        definitionProvider(code.invoicesScreenDefinition),
      ),
    ),
  ),
  Vendors: dynamic(() =>
    orTryAgain(() =>
      import("./vendors/definition").then((code) =>
        definitionProvider(code.vendorsScreenDefinition()),
      ),
    ),
  ),
  Price_Books: dynamic(() =>
    orTryAgain(() =>
      import("./price-books/definition").then((code) =>
        definitionProvider(code.priceBooksScreenDefinition()),
      ),
    ),
  ),
  Services__s: dynamic(() =>
    orTryAgain(() =>
      import("./services/definition").then((code) =>
        definitionProvider(code.servicesScreenDefinition()),
      ),
    ),
  ),
  Appointments__s: dynamic(() =>
    orTryAgain(() =>
      import("./appointments/definition").then((code) =>
        definitionProvider(code.appointmentsScreenDefinition()),
      ),
    ),
  ),
  Partner_Companies: dynamic(() =>
    orTryAgain(() =>
      import("./partners/definition").then((code) =>
        definitionProvider(code.partnerCompaniesScreenDefinition()),
      ),
    ),
  ),
  Partner_Contacts: dynamic(() =>
    orTryAgain(() =>
      import("./partners/definition").then((code) =>
        definitionProvider(code.partnerContactsScreenDefinition()),
      ),
    ),
  ),
  Deal_Registrations: dynamic(() =>
    orTryAgain(() =>
      import("./partners/definition").then((code) =>
        definitionProvider(code.dealRegistrationsScreenDefinition()),
      ),
    ),
  ),
  Projects: dynamic(() =>
    orTryAgain(() =>
      import("./projects/definition").then((code) =>
        definitionProvider(code.projectsScreenDefinition()),
      ),
    ),
  ),
};

/** One for all modules an administrator made: only the name in it differs. */
const MadeScreens = dynamic(() =>
  orTryAgain(() => import("./made/screens").then((code) => code.MadeScreens)),
);

/** The screens of a module for the page inside; with `ahead` only their code is fetched. */
export function ScreensOf(
  props: { module: string } & ({ children: ReactNode; ahead?: undefined } | { ahead: true }),
) {
  const { module } = props;
  if (isMadeModule(module))
    return props.ahead ? (
      <MadeScreens ahead />
    ) : (
      <MadeScreens module={module}>{props.children}</MadeScreens>
    );
  const Screens = screens[module];
  if (!Screens) throw new Error(`No screens for ${module}.`);
  return props.ahead ? <Screens ahead /> : <Screens>{props.children}</Screens>;
}

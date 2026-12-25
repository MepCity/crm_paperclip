import { isMadeModule } from "@crm/core/records/made-modules";
import type { ListQueryConfig } from "@/lib/records/list-page-query";
import { accountsListQueryConfig } from "./accounts/list-query-config";
import { appointmentsListConfig } from "./appointments/list-config";
import { callsListQueryConfig } from "./calls/list-query-config";
import { campaignsListPageConfig } from "./campaigns/list-config";
import { casesListPageConfig } from "./cases/list-config";
import { contactsListQueryConfig } from "./contacts/list-query-config";
import { dealsListQueryConfig } from "./deals/list-query-config";
import { invoicesListPageConfig } from "./invoices/list-config";
import { leadsListQueryConfig } from "./leads/list-query-config";
import { madeListConfig } from "./made/list-config";
import { meetingsListQueryConfig } from "./meetings/list-query-config";
import {
  dealRegistrationsListConfig,
  partnerCompaniesListConfig,
  partnerContactsListConfig,
} from "./partners/list-config";
import { priceBooksListConfig } from "./price-books/list-config";
import { productsListPageConfig } from "./products/list-config";
import { projectsListConfig } from "./projects/list-config";
import { purchaseOrdersListConfig } from "./purchase-orders/list-config";
import { quotesListQueryConfig } from "./quotes/list-query-config";
import { salesOrdersListConfig } from "./sales-orders/list-config";
import { servicesListConfig } from "./services/list-config";
import { solutionsListPageConfig } from "./solutions/list-config";
import { tasksListPageConfig } from "./tasks/list-config";
import { vendorsListConfig } from "./vendors/list-config";

const configs: readonly ListQueryConfig[] = [
  accountsListQueryConfig,
  appointmentsListConfig,
  callsListQueryConfig,
  campaignsListPageConfig,
  casesListPageConfig,
  contactsListQueryConfig,
  dealRegistrationsListConfig,
  dealsListQueryConfig,
  invoicesListPageConfig,
  leadsListQueryConfig,
  meetingsListQueryConfig,
  partnerCompaniesListConfig,
  partnerContactsListConfig,
  priceBooksListConfig,
  productsListPageConfig,
  projectsListConfig,
  purchaseOrdersListConfig,
  quotesListQueryConfig,
  salesOrdersListConfig,
  servicesListConfig,
  solutionsListPageConfig,
  tasksListPageConfig,
  vendorsListConfig,
];

const byModule = new Map<string, ListQueryConfig>(configs.map((config) => [config.module, config]));

/** The list query's inputs, shared with the screen but with no dependencies on its code. */
export function listQueryConfig(module: string): ListQueryConfig | undefined {
  return isMadeModule(module) ? madeListConfig(module) : byModule.get(module);
}

import { describeRecordServiceContract } from "./contract-suite";
import {
  appointmentsRecordServiceContractModule,
  dealRegistrationsRecordServiceContractModule,
  partnerCompaniesRecordServiceContractModule,
  partnerContactsRecordServiceContractModule,
  priceBooksRecordServiceContractModule,
  projectsRecordServiceContractModule,
  purchaseOrdersRecordServiceContractModule,
  salesOrdersRecordServiceContractModule,
  vendorsRecordServiceContractModule,
} from "./contract-suite-module";
import { servicesRecordServiceContractModule } from "./contract-suite-services";
import { createFixtureRecordService } from "./fixture";

for (const definition of [
  salesOrdersRecordServiceContractModule,
  purchaseOrdersRecordServiceContractModule,
  vendorsRecordServiceContractModule,
  priceBooksRecordServiceContractModule,
  servicesRecordServiceContractModule("contract-user"),
  appointmentsRecordServiceContractModule,
  partnerCompaniesRecordServiceContractModule,
  partnerContactsRecordServiceContractModule,
  dealRegistrationsRecordServiceContractModule,
  projectsRecordServiceContractModule,
])
  describeRecordServiceContract(
    `${definition.apiName} fixture`,
    createFixtureRecordService,
    definition,
  );

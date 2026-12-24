import { describeRecordServiceContract } from "./contract-suite";
import {
  appointmentsRecordServiceContractModule,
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
  projectsRecordServiceContractModule,
])
  describeRecordServiceContract(
    `${definition.apiName} fixture`,
    createFixtureRecordService,
    definition,
  );

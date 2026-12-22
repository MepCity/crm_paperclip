import { describeRecordServiceContract } from "./contract-suite";
import {
  priceBooksRecordServiceContractModule,
  purchaseOrdersRecordServiceContractModule,
  salesOrdersRecordServiceContractModule,
  vendorsRecordServiceContractModule,
} from "./contract-suite-module";
import { createFixtureRecordService } from "./fixture";

for (const definition of [
  salesOrdersRecordServiceContractModule,
  purchaseOrdersRecordServiceContractModule,
  vendorsRecordServiceContractModule,
  priceBooksRecordServiceContractModule,
])
  describeRecordServiceContract(
    `${definition.apiName} fixture`,
    createFixtureRecordService,
    definition,
  );

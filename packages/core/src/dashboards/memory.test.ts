import { InMemoryCustomizationAdapter } from "../customization/memory";
import { fixtureMetadataBaselines } from "../records/fixture/metadata-projection";
import { dashboardContract } from "./contract-suite";
import { createMemoryDashboardRepository } from "./memory";

dashboardContract("memory dashboards", async () => ({
  repository: createMemoryDashboardRepository(),
  customization: new InMemoryCustomizationAdapter(fixtureMetadataBaselines()),
}));

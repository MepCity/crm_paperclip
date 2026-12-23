import { randomUUID } from "node:crypto";
import { createInMemoryMailRepository } from "./repository";
import { describeMailRepositoryContract } from "./repository-contract-suite";

describeMailRepositoryContract("memory", async () => ({
  repository: createInMemoryMailRepository(),
  orgId: randomUUID(),
  owner: randomUUID(),
  peer: randomUUID(),
}));

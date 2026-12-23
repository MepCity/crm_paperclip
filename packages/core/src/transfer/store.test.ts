import { randomUUID } from "node:crypto";
import { createMemoryTransferStore } from "./store";
import { describeTransferStoreContract } from "./store-contract-suite";

const store = createMemoryTransferStore();
describeTransferStoreContract("memory", async () => ({
  store,
  org: { orgId: randomUUID() },
  userId: randomUUID(),
}));

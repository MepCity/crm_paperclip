import { Incentives } from "@crm/core/incentives";
import { jobQueue } from "@/server/automation/queue";

/** Requests and the worker load separate module copies; they ask for one run together. */
const shared = globalThis as { __crmIncentives?: Incentives };
export const incentives = (): Incentives =>
  (shared.__crmIncentives ??= new Incentives({ jobQueue }));

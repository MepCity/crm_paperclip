import { CircuitEngine, Circuits } from "@crm/core/circuits";
import { NotFoundError } from "@crm/core/errors";
import type { FunctionChain } from "@crm/core/functions";
import { jobQueue } from "@/server/automation/queue";
import { describeError, getFunctions, personRecords } from "./functions";
import { getRecordService } from "./records";

/** Requests and the worker load separate module copies; they share one engine. */
const shared = globalThis as { __crmCircuits?: Circuits };
const NO_CHAIN: FunctionChain = { rootId: null, path: [] };

export const getCircuits = (): Circuits =>
  (shared.__crmCircuits ??= new Circuits(
    new CircuitEngine({
      jobQueue,
      functions: { enqueue: (...run) => getFunctions().enqueue(...run) },
      // Circuits only read records by themselves; writing is what their functions do.
      records: (ctx) => personRecords(ctx, NO_CHAIN),
      describeError,
    }),
    {
      moduleExists: (ctx, module) =>
        getRecordService(ctx)
          .getModule(module)
          .then(
            () => true,
            (error: unknown) => {
              if (error instanceof NotFoundError) return false;
              throw error;
            },
          ),
    },
  ));

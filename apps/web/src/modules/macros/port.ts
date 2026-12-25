import type { MacroInput } from "@crm/core/macros/model";
import { type ApiFetchFn, apiFetch } from "@/lib/api/client/fetch";
import type {
  MacroChoices,
  MacroDetail,
  ShownAction,
  ShownMacro,
  ShownRun,
  ShownRunRecord,
} from "@/server/macros/service";

export type { MacroChoices, MacroDetail, ShownAction, ShownMacro, ShownRun, ShownRunRecord };

const BASE = "/crm/v2.2/macros";

export function createMacroPort(
  orgSlug: string,
  module: string,
  call: ApiFetchFn = (path, options) => apiFetch(orgSlug, path, options),
) {
  const ofModule = `?module=${encodeURIComponent(module)}`;
  const one = (id: string) => `${BASE}/${encodeURIComponent(id)}`;
  const run = (id: string) => `${BASE}/runs/${encodeURIComponent(id)}`;
  const data = async <T>(answer: Promise<unknown>) => ((await answer) as { data: T }).data;
  return {
    list: () =>
      call(`${BASE}${ofModule}`) as Promise<{
        data: ShownMacro[];
        canCreate: boolean;
        hasRuns: boolean;
      }>,
    get: (id: string) => data<MacroDetail>(call(one(id))),
    choices: () => data<MacroChoices>(call(`${BASE}/choices${ofModule}`)),
    create: (input: MacroInput) =>
      data<{ id: string }>(call(`${BASE}${ofModule}`, { method: "POST", body: input })),
    async update(id: string, input: MacroInput) {
      await call(one(id), { method: "PUT", body: input });
    },
    async remove(id: string) {
      await call(one(id), { method: "DELETE" });
    },
    start: (id: string, ids: readonly string[]) =>
      data<{ id: string }>(call(`${one(id)}/run`, { method: "POST", body: { ids } })),
    runs: () => data<ShownRun[]>(call(`${BASE}/runs${ofModule}`)),
    run: (id: string) => data<ShownRun>(call(run(id))),
    stop: (id: string) => data<ShownRun>(call(run(id), { method: "DELETE" })),
    records: (id: string, after: number) =>
      call(`${run(id)}/records?after=${after}`) as Promise<{
        data: ShownRunRecord[];
        next: number | null;
      }>,
  };
}
export type MacroPort = ReturnType<typeof createMacroPort>;

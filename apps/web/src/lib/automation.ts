import { getDb, listMembers, systemOrgContext } from "@crm/core";
import {
  AutomationEngine,
  AutomationRules,
  pickOwner,
  type RuleRecordsFactory,
} from "@crm/core/automation";
import { isAppError } from "@crm/core/errors";
import type {
  ModuleMetadataReader,
  OrgContext,
  RecordInput,
  RecordService,
  RecordWriteOptions,
} from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import {
  combineWriteObservers,
  type RecordWriteEvent,
  type RecordWriteObserver,
} from "@crm/core/records/write-observer";
import type { WebformAutomation } from "@crm/core/webforms";
import { schema } from "@crm/db";

import { getApprovals } from "./approvals";
import { getCustomizationCoordinator } from "./customization";
import { getJourneys } from "./journeys";
import { DEFAULT_TIME_ZONE } from "./locale";
import { getRecordService } from "./records";

const NOBODY = "00000000-0000-0000-0000-000000000000";

/** Records as rules see and change them: no access limits, but the approval lock holds. */
const ruleRecords: RuleRecordsFactory = (ctx, rule) => {
  const approvals = getApprovals();
  const lock: RecordWriteObserver["assertEditable"] = ({ module, ids, operation }) =>
    // The rule acts for nobody: an administrator's or approver's right to edit is not its own.
    approvals.assertEditable({ ...ctx, userId: NOBODY, role: "member" }, module, ids, operation);
  const service = createFixtureRecordService(ctx, {
    system: true,
    source: "automation",
    ...(rule ? { actorName: rule.name } : {}),
    schema: getCustomizationCoordinator(),
    listMemberIds: async () => (await listMembers(ctx)).map((member) => member.userId),
    ...(rule
      ? {
          writeObserver: combineWriteObservers(
            { ...approvals.writeObserver(ctx), assertEditable: lock },
            getJourneys().writeObserver(ctx),
            rule.observer,
          ),
        }
      : {}),
  });
  return {
    getModule: (module) => service.getModule(module),
    get: (module, id) => service.get(module, id),
    create: (module, input, options) => service.create(module, input, options),
    update: (module, id, input) => service.update(module, id, input),
    listViews: (module) => service.listViews(module),
    list: (module, query) => service.list(module, query),
    tags: service.tags,
    assertUnlocked: (module, id) => lock({ module, ids: [id], operation: "update" }),
  };
};

/** Route handlers and the start-up hook load separate module copies; they share one engine. */
const shared = globalThis as {
  __crmAutomation?: { engine: AutomationEngine; rules: AutomationRules };
  __crmAutomationClock?: ReturnType<typeof setInterval>;
};

function automation() {
  if (!shared.__crmAutomation) {
    const engine = new AutomationEngine({
      records: ruleRecords,
      timeZone: async () => DEFAULT_TIME_ZONE,
    });
    shared.__crmAutomation = {
      engine,
      rules: new AutomationRules({
        engine,
        fields: async (ctx, module) => (await ruleRecords(ctx, null).getModule(module)).fields,
      }),
    };
  }
  return shared.__crmAutomation;
}

export const getAutomation = (): AutomationEngine => automation().engine;
export const getAutomationRules = (): AutomationRules => automation().rules;

/** The owner an assignment rule gives a record that is about to be created. */
export async function assignOwner(
  ctx: OrgContext,
  module: string,
  ruleId: string,
  fields: RecordInput,
) {
  return pickOwner(ctx.orgId, {
    module,
    ruleId,
    fields,
    definitions: (await ruleRecords(ctx, null).getModule(module)).fields,
    userId: ctx.userId,
    now: new Date(),
  });
}

/** Starts the rules of a record whose write reports to no observer. Never fails the write. */
export async function announceCreated(ctx: OrgContext, module: string, id: string): Promise<void> {
  try {
    const record = await ruleRecords(ctx, null).get(module, id);
    await getAutomation()
      .observer(ctx)
      .afterWrite({ module, kind: "create", record, previous: undefined, label: "" });
  } catch (error) {
    console.error("Automation after create failed", error);
  }
}

/** Automation of public web forms: owner assignment and rules, as the form's creator. */
export const webformAutomation: WebformAutomation = {
  assignOwner: (orgId, module, ruleId, fields) =>
    assignOwner(systemOrgContext(orgId), module, ruleId, fields),
  recordCreated: (orgId, module, recordId, userId) =>
    announceCreated(systemOrgContext(orgId, userId), module, recordId),
};

/** Whether the record service keeps this write from its observers (ADR 0018 §5). */
const isSilent = (options?: RecordWriteOptions) =>
  Boolean(options?.sourceTimes || options?.allowEmptyLines);

/**
 * The record service of an import. Imported rows start rules like any other new record, also the
 * ones whose write reports to no observer; the actions run after the import answered.
 */
export function importRecords(ctx: OrgContext): RecordService & ModuleMetadataReader {
  const service = getRecordService(ctx, { background: true });
  const observer = getAutomation().observer(ctx, { background: true });
  const silent: RecordWriteEvent[] = [];
  let units = 0;
  const flush = async () => {
    if (units > 0) return;
    for (const event of silent.splice(0))
      try {
        await observer.afterWrite(event);
      } catch (error) {
        console.error("Import automation failed", error);
      }
  };
  const overrides: Partial<RecordService> = {
    async create(module, input, options) {
      const record = await service.create(module, input, options);
      if (isSilent(options)) {
        silent.push({ module, kind: "create", record, previous: undefined, label: "" });
        await flush();
      }
      return record;
    },
    async update(module, id, input, options) {
      const previous = isSilent(options)
        ? await ruleRecords(ctx, null).get(module, id).catch(ignoreMissing)
        : undefined;
      const record = await service.update(module, id, input, options);
      if (previous) {
        const after = await ruleRecords(ctx, null).get(module, id);
        silent.push({ module, kind: "edit", record: after, previous, label: "" });
        await flush();
      }
      return record;
    },
    async atomically<T>(work: () => Promise<T>): Promise<T> {
      const before = silent.length;
      units++;
      try {
        return await (service.atomically?.(work) ?? work());
      } catch (error) {
        // Nothing of the unit was kept.
        silent.length = before;
        throw error;
      } finally {
        units--;
        await flush();
      }
    },
  };
  // A proxy, not a copy: some members of an unopened record service refuse to be read.
  return new Proxy(service, {
    get: (target, name) =>
      Object.hasOwn(overrides, name) ? Reflect.get(overrides, name) : Reflect.get(target, name),
  });
}

function ignoreMissing(error: unknown): undefined {
  if (isAppError(error)) return undefined;
  throw error;
}

const TICK_MS = 10_000;

/** Runs time-based rules and what a stopped server left unfinished, for every organization. */
export function startAutomationClock(): void {
  if (shared.__crmAutomationClock) return;
  let busy = false;
  const round = async () => {
    if (busy) return;
    busy = true;
    try {
      for (const { id } of await getDb()
        .select({ id: schema.organizations.id })
        .from(schema.organizations))
        await getAutomation()
          .tick(id)
          .catch((error) => console.error("Automation clock failed", error));
    } catch (error) {
      console.error("Automation clock failed", error);
    } finally {
      busy = false;
    }
  };
  shared.__crmAutomationClock = setInterval(() => void round(), TICK_MS);
  shared.__crmAutomationClock.unref();
}

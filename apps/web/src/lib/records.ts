import { listMembers, userNameMap } from "@crm/core";
import { getAccessSnapshot, listProfiles, listRoleNames, type WayOut } from "@crm/core/access";
import { activityWriteObserver } from "@crm/core/activity-automation";
import { uploadedRecordFiles } from "@crm/core/attachments";
import { audienceChoices } from "@crm/core/audience";
import { decidedIn } from "@crm/core/automation";
import type { TransitionRecordsOptions } from "@crm/core/blueprints";
import { coveredAccess, coveredRecords, fieldRestrictions } from "@crm/core/masking";
import { partnerMergeObserver, registrationObserver } from "@crm/core/partners";
import { portalContactDeleteObserver } from "@crm/core/portals";
import type {
  HistorySource,
  ModuleMetadataReader,
  OrgContext,
  RecordHistoryEvent,
  RecordHistoryService,
  RecordLinkService,
  RecordReader,
  RecordScanner,
  RecordService,
  RecordViewReader,
  TagService,
} from "@crm/core/records";
import {
  createFixtureRecordHistoryService,
  createFixtureRecordService,
  createFixtureTagService,
} from "@crm/core/records/fixture";
import type { RecordLockingService } from "@crm/core/records/locking";
import { mergedReferencesObserver, mergeObserver } from "@crm/core/records/merged-references";
import { namedRecords } from "@crm/core/records/named";
import type { RecordSharingService } from "@crm/core/records/record-shares";
import {
  combineWriteObservers,
  type RecordWriteObserver,
  type WriteOrigin,
} from "@crm/core/records/write-observer";
import { signalWriteObserver } from "@crm/core/signals";
import { withApprovalEvents } from "@/server/approval-timeline";
import { activityAutomation } from "@/server/automation/records";
import { incentives } from "@/server/incentives";
import { mergedMailObserver } from "@/server/mail/merged-mail";
import { optOutWriteObserver } from "@/server/mail/opt-out";
import { outsideRecordFilters } from "@/server/record-filters";
import { channelAccess } from "./access/channel";
import { getApprovals } from "./approvals";
import { getAutomation } from "./automation";
import { getCadences } from "./cadences";
import { getCustomizationCoordinator } from "./customization";
import { getJourneys } from "./journeys";
import { pathFinderTracking } from "./path-finder";
import { withShareNames } from "./share-names";
import { getSignals } from "./signals";

/** Stored with the writes of an import that starts no automation, for a delivery after a crash. */
const QUIET: WriteOrigin = { kind: "quiet" };

/**
 * Everything that reacts to a record write, delete or restore, bound to the acting user. `origin`
 * is what an earlier process stored with a write that no member made directly.
 */
export function recordWriteObserver(
  ctx: OrgContext,
  origin?: WriteOrigin,
  /** `background` answers bulk writes before the rules they start are done. */
  rules: { background?: boolean } = {},
): RecordWriteObserver {
  const merges = mergeObserver(
    ctx,
    mergedReferencesObserver(ctx),
    partnerMergeObserver(ctx),
    mergedMailObserver(ctx),
  );
  if (origin?.kind === QUIET.kind) {
    const { assertEditable } = getApprovals().writeObserver(ctx);
    return combineWriteObservers(
      // An open approval still locks its record.
      { assertEditable, afterWrite: async () => {}, origin: QUIET },
      merges,
      {
        assertEditable: async () => {},
        afterWrite: async () => {},
        afterDelete: pathFinderTracking.observer(ctx).afterDelete,
      },
      portalContactDeleteObserver(ctx),
      activityWriteObserver(ctx, activityAutomation),
      signalWriteObserver(ctx, getSignals().raise),
      incentives().observer(ctx),
    );
  }
  const automation = getAutomation().observer(ctx, { ...rules, ...(origin ? { origin } : {}) });
  if (origin?.kind === "rules")
    return combineWriteObservers(
      automation,
      pathFinderTracking.observer(ctx),
      incentives().observer(ctx),
    );
  const decided = Array.isArray(origin?.path) ? decidedIn(origin.path) : [];
  return combineWriteObservers(
    getApprovals().writeObserver(ctx, decided),
    merges,
    getJourneys().writeObserver(ctx, origin),
    pathFinderTracking.observer(ctx),
    portalContactDeleteObserver(ctx),
    automation,
    getCadences().writeObserver(ctx),
    activityWriteObserver(ctx, activityAutomation),
    signalWriteObserver(ctx, getSignals().raise),
    optOutWriteObserver(ctx),
    registrationObserver(ctx),
    incentives().observer(ctx),
  );
}

/** The single application adapter selection point for record data. */
export function getRecordService(
  ctx: OrgContext,
  {
    source,
    layoutRules,
    blueprint,
    channel,
    automation = true,
    coverWriteConflicts,
    ...rules
  }: {
    /** False starts no workflow, approval, journey or cadence for what is written. */
    automation?: boolean;
    coverWriteConflicts?: boolean;
    background?: boolean;
    source?: HistorySource;
    layoutRules?: boolean;
    /** Set while a member takes a transition: the write it allows and the access it lends. */
    blueprint?: TransitionRecordsOptions;
    /** The way out the records are read for, which can carry fewer fields. */
    channel?: WayOut;
  } = {},
): RecordService &
  ModuleMetadataReader &
  RecordReader &
  RecordScanner &
  RecordViewReader & {
    readonly locking: RecordLockingService;
    readonly sharing: RecordSharingService;
    readonly ownFile: ReturnType<typeof createFixtureRecordService>["ownFile"];
  } {
  return createFixtureRecordService(ctx, {
    ...(coverWriteConflicts === undefined ? {} : { coverWriteConflicts }),
    ...(source ? { source } : {}),
    ...(layoutRules === undefined ? {} : { layoutRules }),
    ...(blueprint?.transition ? { transition: blueprint.transition } : {}),
    schema: getCustomizationCoordinator(),
    access: async () => blueprint?.access ?? channelAccess(ctx, channel),
    fieldRestrictions: () => fieldRestrictions(ctx),
    listMemberIds: async () => (await listMembers(ctx)).map((member) => member.userId),
    uploadedFiles: (ids, forImport) => uploadedRecordFiles(ctx, ids, forImport),
    listRoleIds: async () => (await listRoleNames(ctx)).map((role) => role.id),
    listProfileIds: async () => (await listProfiles(ctx)).map((profile) => profile.id),
    userNames: () => userNameMap(ctx),
    listGroupIds: async () => (await audienceChoices(ctx)).group.map((group) => group.id),
    outside: outsideRecordFilters(ctx),
    writeObserver: recordWriteObserver(ctx, automation ? undefined : QUIET, rules),
  });
}

/**
 * The records a page shows: with the names as its reader wants them, and with the masks that they
 * can lift there (ADR 0053). Whoever writes more in one unit with the page brings the service of
 * the unit along: all writes of a commit report to one observer.
 */
export const getPageRecords = (
  ctx: OrgContext,
  records = getRecordService(ctx, { coverWriteConflicts: true }),
): ReturnType<typeof getRecordService> =>
  coveredRecords(namedRecords(records), () => channelAccess(ctx));

/**
 * Ends what teams of deals, territories, projects and shared records gave to somebody who was
 * removed from the organization, so that an invitation does not bring it back.
 */
export async function leaveRecords(ctx: OrgContext, userId: string): Promise<void> {
  const records = createFixtureRecordService(ctx, {
    system: true,
    schema: getCustomizationCoordinator(),
  });
  await records.dealTeams.leave(userId);
  await records.sharing.leave(userId);
}

/** Many-to-many related lists, with the same access rules as the records they join. */
export function getRecordLinks(ctx: OrgContext): RecordLinkService {
  return createFixtureRecordService(ctx, {
    schema: getCustomizationCoordinator(),
    access: () => getAccessSnapshot(ctx),
    listMemberIds: async () => (await listMembers(ctx)).map((member) => member.userId),
    userNames: () => userNameMap(ctx),
    writeObserver: recordWriteObserver(ctx),
  }).links;
}

const USER_FIELD_TYPES = new Set(["ownerlookup"]);

/** Puts people's names where history stored their ids (actor and user-field changes). */
export function withUserNames(
  event: RecordHistoryEvent,
  names: ReadonlyMap<string, string>,
): RecordHistoryEvent {
  const named = (value: unknown, fallback: string | null) =>
    Array.isArray(value)
      ? value.map((id) => names.get(String(id)) ?? String(id)).join(", ") || null
      : typeof value === "string"
        ? (names.get(value) ?? fallback)
        : fallback;
  return {
    ...event,
    actor: { ...event.actor, name: names.get(event.actor.id) ?? event.actor.name },
    changes: event.changes.map((change) =>
      change.rows?.some(({ user }) => user)
        ? {
            ...change,
            rows: change.rows.map((row) =>
              row.user ? { ...row, user: names.get(row.user) ?? row.user } : row,
            ),
          }
        : USER_FIELD_TYPES.has(change.dataType)
          ? {
              ...change,
              oldDisplay: named(change.old, change.oldDisplay),
              newDisplay: named(change.new, change.newDisplay),
            }
          : change,
    ),
  };
}

/** Read-only record history facade sharing the tenant's record state. */
export function getRecordHistoryService(ctx: OrgContext): RecordHistoryService {
  const records = createFixtureRecordHistoryService(ctx, {
    schema: getCustomizationCoordinator(),
    access: async () => coveredAccess(await channelAccess(ctx)),
    listMemberIds: async () => (await listMembers(ctx)).map((member) => member.userId),
  });
  const history = withApprovalEvents(ctx, records);
  // One read of the members per request, however many timelines it opens.
  let members: ReturnType<typeof userNameMap> | undefined;
  return {
    async list(module, recordId, query) {
      const page = await history.list(module, recordId, query);
      members ??= userNameMap(ctx);
      const names = await members;
      const events = page.events.map((event) => withUserNames(event, names));
      return { ...page, events: await withShareNames(ctx, events) };
    },
  };
}

export function getTagService(ctx: OrgContext): TagService {
  return createFixtureTagService(ctx, {
    schema: getCustomizationCoordinator(),
    access: () => getAccessSnapshot(ctx),
  });
}

import { type SQL, sql } from "drizzle-orm";
import { mergeStandings } from "../compliance/merge";
import { peopleModules } from "../compliance/settings";
import { subjectOf } from "../compliance/subject";
import { addressesOf, isOut, storeOptOut } from "../mail/opt-out";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { withMergedReferences } from "./fixture/merge-transfer";
import { personIn, recordStoreOf } from "./fixture/people";
import type { FixtureStore } from "./fixture/store";
import { combineWriteObservers, type RecordWriteObserver } from "./write-observer";

/**
 * What a merge does with everything outside the record itself that names a merged record (ADR 0020).
 * `merged-references.int.test.ts` compares the lists with the database and with the record store, so
 * a new table or a new kind of entry fails there until somebody has decided about it.
 *
 * - `moves`: belongs to the record that stays afterwards.
 * - `stays`: names the merged record on purpose; the text says why.
 */
type Decision = "moves" | { stays: string };
const LOG = "tells what happened to that record then";
const RUN = "a run that was started for that record; the record that stays starts its own";

export const MERGED_TABLES: Readonly<Record<string, Decision>> = {
  activity_series: "moves",
  cadence_enrollments: "moves",
  // By the address of a person, or by the record when it has none; see `mergeStandings`.
  compliance_consents: "moves",
  compliance_history: "moves",
  compliance_links: "moves",
  compliance_records: "moves",
  compliance_requests: "moves",
  connected_records: "moves",
  feed_comments: "moves",
  feed_follows: "moves",
  feed_likes: "moves",
  feed_posts: "moves",
  journey_instances: "moves",
  kiosk_runs: "moves",
  mail_drafts: "moves",
  // By `mergedMailObserver`, together with the search for the e-mails of a record.
  mail_links: "moves",
  mail_outbox: "moves",
  mass_mail_recipients: "moves",
  // By `partnerMergeObserver`: a company has one place in a program.
  partner_company_merges: "moves",
  partner_memberships: "moves",
  portal_identities: "moves",
  record_attributions: "moves",
  signals: "moves",
  webform_submissions: "moves",
  calendar_bookings: "moves",
  wizard_drafts: "moves",

  activity_occurrences: {
    stays: "tells which activity a repetition made, so that none is made twice",
  },
  activity_reminders: { stays: "tells which reminder went out, so that none goes out twice" },
  approval_actions: { stays: LOG },
  approval_requests: { stays: "only decided ones can be there: an open one refuses the merge" },
  audit_log: { stays: LOG },
  automation_runs: { stays: RUN },
  cadence_step_runs: { stays: "tells which activity a step made" },
  document_merges: { stays: LOG },
  forecasts: { stays: "a picture of the deals on one day" },
  function_runs: { stays: RUN },
  incentive_commissions: { stays: "earned by that sale; companies are followed by their merges" },
  incentive_history: { stays: LOG },
  jobs: { stays: RUN },
  macro_run_records: { stays: RUN },
  mcp_request_keys: { stays: "tells what a call made, so that it makes nothing twice" },
  notifications: { stays: LOG },
  partner_membership_events: { stays: LOG },
  path_finder_conversion_keys: { stays: "the record delete observer clears the removed links" },
  path_finder_events: { stays: "the record delete observer clears the removed links" },
  path_finder_visits: { stays: "the record delete observer clears the removed links" },
  recent_items: { stays: "what somebody opened; the record that stays is in the list on its own" },
  transfer_exports: { stays: "the choice of records a file was made of" },
  transfer_imports: { stays: "undoing an import passes over records that are gone" },
  wizard_submissions: { stays: "answers the same request again with the record it made" },
};

/** Kinds of entries in the record store, all settled in the commit of the merge itself. */
export const MERGED_ENTRIES: Readonly<Record<string, Decision>> = {
  link: "moves",
  record: "moves",
  tag_link: "moves",
  assignment_tally: { stays: "counts what somebody was given" },
  blueprint_record: { stays: "the record that stays goes on in its own process" },
  deleted_record: { stays: "as it was when it went to the recycle bin" },
  deleted_tag_link: { stays: "comes back with the record when it is restored" },
  deletion: { stays: "the merged record in the recycle bin" },
  event: { stays: "tells the observers about the merge" },
  history: { stays: LOG },
  idempotency: { stays: "answers the same request again" },
  lock: { stays: "a locked record refuses the merge" },
  record_share: { stays: "opens the content of that one record; nobody chose to open the other" },
};

interface Merge {
  orgId: string;
  userId: string;
  module: string;
  /** The record that stays. */
  id: string;
  merged: readonly string[];
  /** Whom the consents of these records belong to (`subjectOf`); absent for no people. */
  subjects?: ReadonlyMap<string, string>;
}

/** Moves everything of `MERGED_TABLES` that has no observer of its own. Told twice, it moves once. */
export async function moveMergedReferences(
  tx: Transaction,
  { orgId, userId, module, id, merged, subjects }: Merge,
): Promise<void> {
  // One after the other, so that two merged records never take the same place of the third.
  for (const from of merged) {
    const move = (
      table: string,
      { by = "record_module", when }: { by?: "module" | "record_module"; when?: SQL } = {},
    ) =>
      tx.execute(sql`UPDATE ${sql.identifier(table)} t SET record_id = ${id}
        WHERE t.organization_id = ${orgId} AND t.${sql.identifier(by)} = ${module}
          AND t.record_id = ${from} ${when ? sql`AND ${when}` : sql``}`);
    /** Holds when the record that stays has no such row yet. */
    const free = (table: string, by: "module" | "record_module", same: SQL = sql`true`) =>
      sql`NOT EXISTS (SELECT 1 FROM ${sql.identifier(table)} own
        WHERE own.organization_id = ${orgId} AND own.${sql.identifier(by)} = ${module}
          AND own.record_id = ${id} AND ${same})`;

    for (const table of [
      "feed_posts",
      "webform_submissions",
      "mail_drafts",
      "mail_outbox",
      "signals",
    ])
      await move(table);
    await tx.execute(sql`UPDATE calendar_bookings SET parent_id = ${id}
      WHERE organization_id = ${orgId} AND parent_module = ${module} AND parent_id = ${from}`);
    await tx.execute(sql`UPDATE signals SET cause_id = ${id}
      WHERE organization_id = ${orgId} AND cause_module = ${module} AND cause_id = ${from}`);
    // What was said about an entry of the history stays with that entry.
    await move("feed_comments", { when: sql`t.post_id IS NOT NULL` });
    // The application may take a like back, but not change one.
    await tx.execute(sql`WITH gone AS (DELETE FROM feed_likes WHERE organization_id = ${orgId}
        AND record_module = ${module} AND record_id = ${from} AND target_kind <> 'history_event'
        RETURNING organization_id, target_kind, target_id, user_id, record_module, created_at)
      INSERT INTO feed_likes (organization_id, target_kind, target_id, user_id, record_module,
        created_at, record_id) SELECT gone.*, ${id} FROM gone`);
    await tx.execute(sql`UPDATE feed_follows t SET target_id = ${id}
      WHERE t.organization_id = ${orgId} AND t.target_kind = 'record'
        AND t.target_module = ${module} AND t.target_id = ${from}
        AND NOT EXISTS (SELECT 1 FROM feed_follows own WHERE own.organization_id = ${orgId}
          AND own.user_id = t.user_id AND own.target_kind = 'record'
          AND own.target_module = ${module} AND own.target_id = ${id})`);

    // A record goes through a cadence or a journey once at a time. Where the one that stays is
    // under way already, the other run is left behind and ends with the deleted record.
    await move("cadence_enrollments", {
      when: sql`(t.state NOT IN ('active', 'paused') OR ${free(
        "cadence_enrollments",
        "record_module",
        sql`own.cadence_id = t.cadence_id AND own.state IN ('active', 'paused')`,
      )})`,
    });
    await move("journey_instances", {
      when: sql`(t.status <> 'active' OR ${free(
        "journey_instances",
        "record_module",
        sql`own.journey_id = t.journey_id AND own.status = 'active'`,
      )})`,
    });
    // One login for each record; the current advertisement of the record that stays goes on.
    await move("portal_identities", { when: free("portal_identities", "record_module") });
    await move("record_attributions", { when: free("record_attributions", "record_module") });
    // The place in the group is held twice until the merged record is gone for good, like that of
    // any deleted record; nobody sees the old one.
    await tx.execute(sql`INSERT INTO connected_records
        (organization_id, workflow_id, module, record_id, group_id, created_at)
      SELECT organization_id, workflow_id, module, ${id}, group_id, created_at
      FROM connected_records
      WHERE organization_id = ${orgId} AND module = ${module} AND record_id = ${from}
      ON CONFLICT DO NOTHING`);
    await move("kiosk_runs", { by: "module", when: sql`t.status IN ('running', 'waiting')` });
    await tx.execute(sql`UPDATE wizard_drafts t SET record_id = ${id} FROM wizards w
      WHERE t.organization_id = ${orgId} AND t.record_id = ${from}
        AND w.organization_id = t.organization_id AND w.id = t.wizard_id AND w.module = ${module}`);
    await tx.execute(sql`UPDATE mass_mail_recipients t SET record_id = ${id} FROM mass_mails m
      WHERE t.organization_id = ${orgId} AND t.record_id = ${from} AND t.state = 'waiting'
        AND m.organization_id = t.organization_id AND m.id = t.mass_mail_id
        AND m.module = ${module}
        AND NOT EXISTS (SELECT 1 FROM mass_mail_recipients own WHERE own.organization_id = ${orgId}
          AND own.mass_mail_id = t.mass_mail_id AND own.record_id = ${id})`);

    const [subject, gone] = [subjects?.get(id), subjects?.get(from)];
    if (subject && gone)
      await mergeStandings(
        tx,
        { orgId, userId },
        { module, id, subject },
        { id: from, subject: gone },
      );
    await move("compliance_records", { by: "module", when: free("compliance_records", "module") });
    await move("compliance_history", { by: "module" });
    await move("compliance_links", {
      by: "module",
      when: free("compliance_links", "module", sql`own.purpose = t.purpose`),
    });
    // The same wish is open at the record that stays, where it will be answered.
    await tx.execute(sql`UPDATE compliance_requests t
      SET status = 'closed', closed_by = ${userId}, closed_at = now()
      WHERE t.organization_id = ${orgId} AND t.module = ${module} AND t.record_id = ${from}
        AND t.status = 'open' AND NOT ${free(
          "compliance_requests",
          "module",
          sql`own.type = t.type AND own.status = 'open'`,
        )}`);
    await move("compliance_requests", { by: "module" });
  }

  // Activities that a repetition makes later belong to the record that stays too.
  const series = await tx.execute(sql`SELECT id, template FROM activity_series s
    WHERE s.organization_id = ${orgId} AND s.status = 'active' AND EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(${JSON.stringify(merged)}::jsonb) AS m(id)
      WHERE strpos(s.template::text, m.id) > 0)
    ORDER BY s.id FOR UPDATE`);
  for (const { id: seriesId, template } of series.rows as { id: string; template: unknown }[]) {
    const next = withMergedReferences(template, module, new Set(merged), id);
    await tx.execute(sql`UPDATE activity_series SET template = ${JSON.stringify(next)}::jsonb
      WHERE organization_id = ${orgId} AND id = ${seriesId}`);
  }
}

/** The record that a merged record went into, or nothing when it is there or was deleted alone. */
function successorOf(store: FixtureStore, module: string, id: string): string | undefined {
  if (store.modules.get(module)?.records.has(id)) return;
  const deletion = [...store.deletions.values()].find(
    ({ entry }) => entry.module === module && entry.recordId === id,
  );
  if (!deletion) return;
  for (const { kind, mechanism, operationId, stream } of store.history.values())
    if (
      kind === "records_merged" &&
      mechanism === "merge" &&
      operationId === deletion.operationId &&
      stream.module === module &&
      stream.recordId !== id
    )
      return stream.recordId;
}

/**
 * Tells `observers` about merges. They hear of one after it is stored, and again when something
 * failed, so the record that stayed may have been merged itself meanwhile: they are told about
 * the way to the end then, or nothing would be left where anybody looks. A merged record that was
 * restored before its turn came keeps what it has.
 */
export function mergeObserver(
  ctx: OrgContext,
  ...observers: readonly RecordWriteObserver[]
): RecordWriteObserver {
  const all = combineWriteObservers(...observers);
  return {
    async assertEditable() {},
    async afterWrite(event) {
      const { module, merged, record } = event;
      if (!merged?.length) return;
      const store = await recordStoreOf(ctx);
      const gone = merged.filter((id) => !store.modules.get(module)?.records.has(id));
      if (!gone.length) return;
      await all.afterWrite({ ...event, merged: gone });
      const seen = new Set([record.id]);
      for (let from = record.id; ; ) {
        const id = successorOf(await recordStoreOf(ctx), module, from);
        if (!id || seen.has(id)) return;
        seen.add(id);
        await all.afterWrite({ ...event, record: { ...record, id }, merged: [from] });
        from = id;
      }
    },
  };
}

/**
 * Hands over what people and processes attached to merged records. It has to hear of a merge before
 * the observers that end the runs of deleted records, whose portal login would close as well.
 */
export function mergedReferencesObserver(ctx: OrgContext): RecordWriteObserver {
  return {
    async assertEditable() {},
    async afterWrite({ module, record, merged }) {
      if (!merged?.length) return;
      const store = await recordStoreOf(ctx);
      const [people] = await peopleModules(ctx, [module]);
      const subjects = new Map(
        [record.id, ...merged].flatMap((id) => {
          const person = people && personIn(store, people, id);
          return person ? [[id, subjectOf(ctx.orgId, person)] as const] : [];
        }),
      );
      const { orgId, userId } = ctx;
      await withOrg(ctx, (tx) =>
        moveMergedReferences(tx, { orgId, userId, module, id: record.id, merged, subjects }),
      );
      // The mark was the only thing that kept an address out which no record holds any more.
      for (const id of merged) {
        const gone = store.modules.get(module)?.deletedRecords?.get(id);
        if (gone && isOut(gone.fields))
          for (const address of addressesOf(gone.fields)) await storeOptOut(ctx, address, "manual");
      }
    },
  };
}

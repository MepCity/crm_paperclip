import { type SQL, sql } from "drizzle-orm";
import { closedSetups } from "../access/team-setup";
import { append } from "../append";
import { rowsOf } from "../approvals/shared";
import type { BlobStore } from "../attachments/blob-store";
import { releaseContentBlobs } from "../attachments/content-blobs";
import { deleteRecordFiles } from "../attachments/record-files";
import { forgetMerges } from "../document-merges/forget";
import { ConflictError, errorText } from "../errors";
import { forgetInMail } from "../mail/postgres-repository";
import { unlinkPathFinderRecords } from "../path-finder/tracking";
import { activitiesOf, eraseFromState, type RecordRef } from "../records/fixture/erase";
import { bundleOf } from "../records/fixture/made/store";
import { type Person, peopleIn, personIn, recordStoreOf } from "../records/fixture/people";
import type { FixtureStore } from "../records/fixture/store";
import { forgetInStickyNotes } from "../sticky-notes/forget";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { forgetInTransfers } from "../transfer/postgres-store";
import { requireEnabled, seen } from "./records";
import { governing, peopleModules, requireComplianceManager } from "./settings";
import { listOf } from "./standing";
import { addressSubject, subjectOf } from "./subject";

const refOf = (value: unknown): RecordRef | null => {
  const ref = value as RecordRef | null | undefined;
  return ref && typeof ref === "object" && typeof ref.id === "string" && ref.module ? ref : null;
};

/** The contact a lead became, and the leads that became one of the contacts. */
function converted(store: Pick<FixtureStore, "modules">, people: readonly Person[]): RecordRef[] {
  const leads = store.modules.get("Leads");
  const rows = [...(leads?.records.values() ?? []), ...(leads?.deletedRecords?.values() ?? [])];
  const has = (module: string, id: string) =>
    people.some((person) => person.module === module && person.id === id);
  return rows.flatMap((row) => {
    const contact = refOf(row.fields.Converted_Contact);
    if (!contact) return [];
    if (has("Leads", row.id)) return [{ module: "Contacts", id: contact.id }];
    return has("Contacts", contact.id) ? [{ module: "Leads", id: row.id }] : [];
  });
}

/**
 * Every record of the person, also in the recycle bin: those with the same address in the modules
 * of the area, and the other half of a converted lead even if its address was changed since.
 */
async function everyRecordOf(ctx: OrgContext, modules: readonly string[], first: Person) {
  const store = await recordStoreOf(ctx);
  const known = await peopleModules(ctx, [...new Set([...modules, "Leads", "Contacts"])]);
  const found = new Map([[`${first.module}/${first.id}`, first]]);
  for (let size = 0; size !== found.size; ) {
    size = found.size;
    const emails = new Set([...found.values()].map((person) => person.email).filter(Boolean));
    const also = [
      ...peopleIn(
        store,
        known.filter(({ module }) => modules.includes(module)),
        (person) => emails.has(person.email),
      ),
      ...converted(store, [...found.values()]).flatMap((ref) => {
        const own = known.find(({ module }) => module === ref.module);
        return (own && personIn(store, own, ref.id)) ?? [];
      }),
    ];
    for (const person of also) found.set(`${person.module}/${person.id}`, person);
  }
  return { store, people: keepingShared(store, known, [...found.values()]) };
}

/**
 * The people without the further addresses that are the first address of somebody who stays, such
 * as one partner in the record of the other.
 */
function keepingShared(
  store: Pick<FixtureStore, "modules">,
  modules: Parameters<typeof peopleIn>[1],
  people: readonly Person[],
): Person[] {
  if (!people.some(({ others }) => others.length)) return [...people];
  const going = new Set(people.map(({ module, id }) => `${module}/${id}`));
  const staying = new Set(
    peopleIn(store, modules, ({ module, id }) => !going.has(`${module}/${id}`)).map(
      ({ email }) => email,
    ),
  );
  return people.map((person) => ({
    ...person,
    others: person.others.filter((address) => !staying.has(address)),
  }));
}

const addressesOf = (people: readonly Person[]): string[] => [
  ...new Set(people.flatMap(({ email, others }) => [email, ...others]).filter(Boolean)),
];

export interface ErasePreview {
  people: { module: string; id: string; name: string; deleted: boolean }[];
  /** Activities that stay without the link to the person. */
  activities: number;
  /** Without an address nothing can be recognized in a file later. */
  canBlock: boolean;
}

export async function previewErase(
  ctx: OrgContext,
  module: string,
  id: string,
): Promise<ErasePreview> {
  await requireComplianceManager(ctx);
  const settings = await requireEnabled(ctx, module);
  const { store, people } = await everyRecordOf(
    ctx,
    settings.modules,
    await seen(ctx, module, id, false),
  );
  return {
    people: await namedFor(
      ctx,
      people.map(({ email: _email, others: _others, ...person }) => person),
    ),
    activities: activitiesOf(store, people),
    canBlock: addressesOf(people).length > 0,
  };
}

/**
 * An erasure reaches every record of the person. Those of a team module that the one who erases
 * does not administer are named by their id alone (ADR 0046).
 */
async function namedFor<T extends { module: string; name: string }>(
  ctx: OrgContext,
  records: readonly T[],
): Promise<T[]> {
  const closed = await closedSetups(ctx);
  return records.map((one) => (closed.has(one.module) ? { ...one, name: "" } : one));
}

/** A repeating activity goes on, but its later occurrences no longer name the person. */
async function forgetInSeries(
  tx: Transaction,
  orgId: string,
  refs: readonly RecordRef[],
  email: string,
) {
  const ids = new Set(refs.map(({ id }) => id));
  const names = (value: unknown): boolean =>
    typeof value === "string"
      ? ids.has(value) || (email !== "" && value.toLowerCase().includes(email))
      : value !== null && typeof value === "object" && Object.values(value).some(names);
  const words = [...ids, ...(email ? [email] : [])];
  const rows = rowsOf(
    await tx.execute(sql`SELECT id, template FROM activity_series s
      WHERE s.organization_id = ${orgId} AND EXISTS (SELECT 1
        FROM jsonb_array_elements_text(${JSON.stringify(words)}::jsonb) AS w(word)
        WHERE strpos(lower(s.template::text), lower(w.word)) > 0)
      ORDER BY s.id FOR UPDATE`),
  );
  for (const { id, template } of rows) {
    const left = Object.fromEntries(
      Object.entries(template as Record<string, unknown>).flatMap(([name, value]) => {
        if (!names(value)) return [[name, value]];
        // A subject must not end up empty, or no further occurrence could be made.
        if (typeof value === "string" && !ids.has(value))
          return [[name, value.toLowerCase().split(email).join("…")]];
        return Array.isArray(value) ? [[name, value.filter((item) => !names(item))]] : [];
      }),
    );
    await tx.execute(sql`UPDATE activity_series SET template = ${JSON.stringify(left)}::jsonb
      WHERE organization_id = ${orgId} AND id = ${id}`);
  }
}

async function forgetBookings(
  tx: Transaction,
  orgId: string,
  refs: readonly RecordRef[],
  email: string,
) {
  const list = JSON.stringify(refs);
  await tx.execute(sql`DELETE FROM calendar_bookings b WHERE b.organization_id = ${orgId}
    AND ((${email} <> '' AND b.email = ${email})
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(${list}::jsonb) AS x
        WHERE (b.record_module, b.record_id) = (x->>'module', x->>'id')
          OR (b.parent_module, b.parent_id) = (x->>'module', x->>'id')))`);
}

async function forget(tx: Transaction, orgId: string, refs: readonly RecordRef[], email: string) {
  const list = JSON.stringify(refs.map(({ module, id }) => ({ module, id })));
  // Before the function below empties the payload by which a submission is found. What it noted
  // of the visitor, such as the id of a click on an advertisement, belongs to the person too.
  await tx.execute(sql`UPDATE webform_submissions w SET attribution = NULL
    WHERE w.organization_id = ${orgId} AND w.attribution IS NOT NULL
      AND ((${email} <> '' AND strpos(lower(w.payload::text), ${email}) > 0)
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(${list}::jsonb) AS x
          WHERE (w.record_module, w.record_id) = (x->>'module', x->>'id')))`);
  await tx.execute(sql`SELECT compliance_forget(
    ARRAY(SELECT x->>'module' FROM jsonb_array_elements(${list}::jsonb) AS x),
    ARRAY(SELECT x->>'id' FROM jsonb_array_elements(${list}::jsonb) AS x),
    ${email})`);
  // The numbers of a mass e-mail stay true; whom it went to is forgotten.
  await tx.execute(sql`UPDATE mass_mail_recipients r SET record_id = NULL
    FROM mass_mails m, jsonb_array_elements(${list}::jsonb) AS x
    WHERE r.organization_id = ${orgId} AND m.organization_id = r.organization_id
      AND m.id = r.mass_mail_id AND m.module = x->>'module' AND r.record_id = x->>'id'`);
  await tx.execute(sql`UPDATE macro_run_records r SET record_id = NULL
    FROM macro_runs m, jsonb_array_elements(${list}::jsonb) AS x
    WHERE r.organization_id = ${orgId} AND m.organization_id = r.organization_id
      AND m.id = r.run_id AND m.module = x->>'module' AND r.record_id = x->>'id'`);
  // A signal goes with its notifications, and a run of a circuit with the data of its steps.
  await tx.execute(sql`DELETE FROM signals s WHERE s.organization_id = ${orgId}
    AND ((${email} <> '' AND strpos(lower(concat_ws(' ', s.subject, s.message)), ${email}) > 0)
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(${list}::jsonb) AS x
        WHERE (s.record_module, s.record_id) = (x->>'module', x->>'id')
          OR (s.cause_module, s.cause_id) = (x->>'module', x->>'id')))`);
  // As with a message its author deletes: the conversation keeps its order.
  if (email)
    await tx.execute(sql`UPDATE chat_messages SET body = '', deleted_at = now(),
        changed_seq = nextval('chat_change_seq')
      WHERE organization_id = ${orgId} AND deleted_at IS NULL
        AND strpos(lower(body), ${email}) > 0`);
  await forgetInSeries(tx, orgId, refs, email);
  await unlinkPathFinderRecords(tx, orgId, refs, email);
  const words = JSON.stringify([...refs.map(({ id }) => `"${id}"`), ...(email ? [email] : [])]);
  const names = (text: SQL) => sql`EXISTS (SELECT 1
    FROM jsonb_array_elements_text(${words}::jsonb) AS w(word) WHERE strpos(lower(${text}), w.word) > 0)`;
  await tx.execute(sql`DELETE FROM circuit_runs r WHERE r.organization_id = ${orgId}
    AND (${names(sql`concat_ws(' ', r.input::text, r.output::text, r.message)`)}
      OR EXISTS (SELECT 1 FROM circuit_steps s WHERE s.organization_id = ${orgId}
        AND s.run_id = r.id
        AND ${names(sql`concat_ws(' ', s.input::text, s.output::text, s.progress::text, s.message)`)}))`);
}

export interface EraseResult {
  records: number;
  notes: number;
  attachments: number;
  unlinked: number;
  /** Shown once and kept nowhere: other records whose own text still names the person. */
  mentions: { module: string; id: string; name: string }[];
  /** Files that could not be deleted now. */
  filesLeft: number;
}

/**
 * The copies of the person in the sandboxes of the organization (ADR 0043), also in those that are
 * switched off. Copied records keep their id; one entered there is found by the address.
 */
async function eraseInSandboxes(ctx: OrgContext, blobs: BlobStore, wanted: readonly Person[]) {
  const copies = await withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(
        sql`SELECT copy_id FROM sandboxes WHERE organization_id = ${ctx.orgId} ORDER BY id`,
      ),
    ),
  );
  const ids = new Set(wanted.map(({ module, id }) => `${module}/${id}`));
  const emails = new Set(wanted.map(({ email }) => email).filter(Boolean));
  for (const { copy_id } of copies) {
    const inside = { ...ctx, orgId: String(copy_id) };
    const store = await recordStoreOf(inside);
    const modules = await peopleModules(inside, [
      ...new Set([...wanted.map(({ module }) => module), "Leads", "Contacts"]),
    ]);
    const people = keepingShared(
      store,
      modules,
      peopleIn(
        store,
        modules,
        ({ module, id, email }) => ids.has(`${module}/${id}`) || emails.has(email),
      ),
    );
    // Texts may name the person even where the record itself was not copied.
    await eraseEverywhere(inside, blobs, store, people, wanted);
  }
}

/**
 * Erases a person for good (ADR 0042). What lies beside the records goes first, so a failure in
 * between leaves the person in place and the step can simply be repeated.
 */
export async function erasePerson(
  ctx: OrgContext,
  blobs: BlobStore,
  module: string,
  id: string,
  options: {
    block: boolean;
    /** How many records the administrator saw in the preview. */
    expected: number;
  },
): Promise<EraseResult> {
  await requireComplianceManager(ctx);
  const settings = await requireEnabled(ctx, module);
  const { store, people } = await everyRecordOf(
    ctx,
    settings.modules,
    await seen(ctx, module, id, false),
  );
  if (people.length !== options.expected)
    throw new ConflictError(
      errorText("eraseChanged", "The records of this person have changed. Check the list again."),
    );
  if (people.some((person) => store.awaitsApproval(person.id))) throw busy();
  await eraseInSandboxes(ctx, blobs, people);
  const result = await eraseEverywhere(ctx, blobs, store, people, people, options.block);
  // Again for a sandbox that was rebuilt in the meantime.
  await eraseInSandboxes(ctx, blobs, people);
  return result;
}

const busy = () =>
  new ConflictError(
    errorText("eraseBusy", "A record of this person is being saved right now. Try again."),
  );

/** `named` are the names and addresses to look for; `block` is left out where no receipt is kept. */
async function eraseEverywhere(
  ctx: OrgContext,
  blobs: BlobStore,
  store: FixtureStore,
  people: readonly Person[],
  named: readonly Person[],
  block?: boolean,
): Promise<EraseResult> {
  if (people.some((person) => store.awaitsApproval(person.id))) throw busy();
  const emails = addressesOf([...people, ...named]);
  const texts = emails.length ? emails : [""];
  // Shorter names are words of their own too often, as in the audit log.
  const words = [
    ...emails,
    ...[...people, ...named].map((person) => person.name.trim()).filter((name) => name.length >= 5),
  ];
  const mailFiles: string[] = [];
  const bookingRecords: RecordRef[] = [];
  const receipts = await withOrg(ctx, async (tx) => {
    const parents = JSON.stringify(people.map(({ module, id }) => ({ module, id })));
    const booked = rowsOf(
      await tx.execute(sql`
      SELECT b.record_module, b.record_id FROM calendar_bookings b
      WHERE b.organization_id = ${ctx.orgId} AND (
        b.email IN (SELECT jsonb_array_elements_text(${JSON.stringify(emails)}::jsonb))
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(${parents}::jsonb) AS p
          WHERE (b.parent_module, b.parent_id) = (p->>'module', p->>'id')))`),
    );
    append(
      bookingRecords,
      booked.map((row) => ({ module: String(row.record_module), id: String(row.record_id) })),
    );
    for (const email of texts) {
      await forget(tx, ctx.orgId, [...people, ...bookingRecords], email);
      append(mailFiles, await forgetInMail(tx, ctx.orgId, people, email));
    }
    await forgetInTransfers(tx, ctx.orgId, people, words);
    await forgetInStickyNotes(tx, ctx.orgId, words);
    await forgetMerges(tx, ctx.orgId);
    const subjects = [...new Set(people.map((person) => subjectOf(ctx.orgId, person)))];
    if (subjects.length) {
      await tx.execute(sql`DELETE FROM compliance_consents WHERE organization_id = ${ctx.orgId}
        AND subject IN ${listOf(subjects)}`);
      await tx.execute(sql`DELETE FROM compliance_history WHERE organization_id = ${ctx.orgId}
        AND subject IN ${listOf(subjects)}`);
    }
    if (block === undefined) return [];
    const blocked = block && emails.length ? emails : [null];
    const ids: string[] = [];
    for (const [index, email] of blocked.entries()) {
      // One line per address; only the first counts the records.
      const [row] = rowsOf(
        await tx.execute(sql`INSERT INTO compliance_erasures
            (organization_id, subject, records, erased_by)
          VALUES (${ctx.orgId}, ${email && addressSubject(ctx.orgId, email)},
            ${index === 0 ? people.length : 1}, ${ctx.userId}) RETURNING id`),
      );
      ids.push(String(row?.id));
    }
    return ids;
  });
  let result: ReturnType<typeof eraseFromState>;
  try {
    result = await store.transact(() =>
      eraseFromState(store, [...people, ...bookingRecords], {
        emails,
        names: [...people, ...named].map((person) => person.name),
        nameField: (name) => bundleOf(name)?.displayNameField,
      }),
    );
  } catch (error) {
    if (receipts.length)
      await withOrg(ctx, (tx) =>
        tx.execute(sql`DELETE FROM compliance_erasures WHERE organization_id = ${ctx.orgId}
          AND id::text IN ${listOf(receipts)}`),
      );
    throw error;
  }
  // Again with the notes and files, and with what was written while the records were still there.
  await withOrg(ctx, async (tx) => {
    for (const email of texts) {
      await forget(tx, ctx.orgId, result.gone, email);
      await forgetBookings(tx, ctx.orgId, result.gone, email);
      append(mailFiles, await forgetInMail(tx, ctx.orgId, result.gone, email));
    }
    await forgetInTransfers(tx, ctx.orgId, result.gone, words);
    await forgetInStickyNotes(tx, ctx.orgId, words);
    await forgetMerges(tx, ctx.orgId);
    const names = JSON.stringify([...people, ...named].map((person) => person.name.trim()));
    await tx.execute(
      sql`SELECT compliance_forget_names(ARRAY(SELECT jsonb_array_elements_text(${names}::jsonb)))`,
    );
  });
  await releaseContentBlobs(ctx, blobs, mailFiles);
  const left = new Set(result.attachmentFiles);
  for (const file of result.attachmentFiles)
    try {
      await blobs.delete({ orgId: ctx.orgId, attachmentId: file });
      left.delete(file);
    } catch (error) {
      console.error("A file of an erased person was not deleted", error);
    }
  await store.transact(() => {
    const rows = store.modules.get("Attachments");
    if (!rows?.attachmentCleanupIntents?.length) return;
    store.modules = new Map(store.modules).set("Attachments", {
      ...rows,
      attachmentCleanupIntents: rows.attachmentCleanupIntents.filter(
        ({ attachmentId }) =>
          left.has(attachmentId) || !result.attachmentFiles.includes(attachmentId),
      ),
    });
  });
  await deleteRecordFiles(ctx, blobs, result.fileIds);
  return {
    records: people.length,
    notes: result.notes,
    attachments: result.attachments,
    unlinked: result.unlinked,
    mentions: await namedFor(ctx, result.mentions),
    filesLeft: left.size,
  };
}

/** The addresses among `emails` of people who were erased and must not come in with a file. */
export async function erasedAddresses(
  ctx: OrgContext,
  emails: readonly string[],
): Promise<Set<string>> {
  const home = await governing(ctx);
  const bySubject = new Map(
    emails.flatMap((email) =>
      email.trim() ? [[addressSubject(home.orgId, email), email.trim().toLowerCase()]] : [],
    ),
  );
  if (!bySubject.size) return new Set();
  const { rows } = await withOrg(home, (tx) =>
    tx.execute(sql`SELECT DISTINCT subject FROM compliance_erasures
      WHERE organization_id = ${home.orgId} AND subject IN ${listOf([...bySubject.keys()])}`),
  );
  return new Set(rows.flatMap((row) => bySubject.get(String(row.subject)) ?? []));
}

import { zonedDay } from "../../format";
import { turnTaker } from "../../turns";
import {
  type AbmLabels,
  type AbmSegment,
  type AbmSettings,
  type AbmStep,
  type EngagementChannel,
  isChannel,
  isMember,
  type RecordAbm,
  type StoredAbm,
  TECHNIQUES,
  type Technique,
  techniqueLabels,
} from "../abm";
import { APPOINTMENTS } from "../booking";
import type { FieldDefinition, FieldValue, RecordData } from "../contract";
import { homeAmount } from "../currencies";
import { AmountSum } from "../decimal";
import { isJsonObject } from "../json";
import { labelOf } from "../segmentation";
import type { FixtureModuleStore } from "./hooks";
import { rowsByParent } from "./rollups";
import { peopleOf, SIGNAL_MODULES, signalsOf } from "./scoring";
import { countSegments, tester } from "./segmentation";

/** Server-only field: what the last calculation found for the account. */
export const ABM_KEY = "$abm";
/** How many changes of its labels an account remembers. */
const PATH = 60;

type Modules = ReadonlyMap<string, FixtureModuleStore>;
type Fields = ReadonlyMap<string, FieldDefinition>;
export type AbmSettingsMap = ReadonlyMap<string, AbmSettings>;
export type AbmSegments = ReadonlyMap<string, AbmSegment>;
type Counted = Omit<StoredAbm, "path"> & { labels: AbmLabels };

/** A message and the records it is linked to, `module` as the record store names it. */
export interface MailTouch {
  sent: boolean;
  refs: readonly { module: string; id: string }[];
}

export const abmSettings = (map: AbmSettingsMap): AbmSettings | undefined => {
  const settings = map.get("settings");
  return settings?.active ? settings : undefined;
};
export const storedAbm = (record: RecordData | undefined): StoredAbm | undefined =>
  record?.fields[ABM_KEY] as unknown as StoredAbm | undefined;
export const labelsNow = (stored: StoredAbm | undefined): AbmLabels | undefined =>
  stored?.path.at(-1)?.[1];

/** How a deal ended, by the category of its stage; a record without stages is a sale. */
export function outcomes(module: string, fields: Fields) {
  if (module !== "Deals") return () => "Closed Won" as const;
  const categories = new Map(
    fields
      .get("Stage")
      ?.picklist?.map(({ storedValue, stage }) => [storedValue, stage?.category] as const),
  );
  return ({ fields: { Stage } }: RecordData) =>
    typeof Stage === "string" ? categories.get(Stage) : undefined;
}

/** When something happened: the time of the activity, or else when the record was made. */
const TIME_FIELDS: Readonly<Record<string, readonly string[]>> = {
  Calls: ["Call_Start_Time"],
  Events: ["Start_DateTime"],
  Tasks: ["Closed_Time"],
  [APPOINTMENTS]: ["Appointment_Start_Time"],
};
const LINKS = ["Who_Id", "What_Id", "Appointment_For", "Account_Name", "Deal_Name", "Related_To"];

/** Points per account for what happened with it, its contacts and its deals. */
async function countEngagement(
  { mapping, engagement }: AbmSettings,
  modules: Modules,
  mails: readonly MailTouch[],
  now: Date,
): Promise<ReadonlyMap<string, number>> {
  const totals = new Map<string, number>();
  if (!engagement) return totals;
  const turn = turnTaker();
  const { accounts, contacts, deals } = mapping;
  const since = now.getTime() - engagement.days * 86_400_000;
  /** The account that a record belongs to, by one step at most. */
  const accountOf = (module: string, id: string): string | undefined => {
    if (module === accounts.module) return id;
    const via = [contacts, deals].find((item) => item?.module === module);
    const ref = via && modules.get(module)?.records.get(id)?.fields[via.link];
    return isJsonObject(ref) && ref.module === accounts.module && typeof ref.id === "string"
      ? ref.id
      : undefined;
  };
  /** Something counts once for an account, however many of its people took part. */
  const add = (refs: readonly { module: string; id: string }[], channels: readonly string[]) => {
    let points = 0;
    for (const name of channels) if (isChannel(name)) points += engagement.points[name] ?? 0;
    if (!points) return;
    const ids = new Set(refs.map(({ module, id }) => accountOf(module, id)));
    for (const id of ids) if (id) totals.set(id, (totals.get(id) ?? 0) + points);
  };
  for (const module of SIGNAL_MODULES)
    for (const record of modules.get(module)?.records.values() ?? []) {
      const wait = turn();
      if (wait) await wait;
      const { fields } = record;
      const time = [...(TIME_FIELDS[module] ?? []), "Created_Time"]
        .map((name) => fields[name])
        .find((value) => typeof value === "string" && value);
      const at = typeof time === "string" ? Date.parse(time) : Number.NaN;
      // What is only planned did not happen yet.
      if (!(at >= since && at <= now.getTime())) continue;
      const refs = LINKS.flatMap((name) => {
        const ref = fields[name];
        return isJsonObject(ref) && typeof ref.module === "string" && typeof ref.id === "string"
          ? [{ module: ref.module, id: ref.id }]
          : [];
      });
      if (contacts?.module === "Contacts")
        refs.push(
          ...peopleOf(module, record, "Contacts").map((id) => ({ module: "Contacts", id })),
        );
      add(refs, signalsOf(module, record));
    }
  const channel = (sent: boolean): EngagementChannel => (sent ? "email_sent" : "email_received");
  for (const { refs, sent } of mails) {
    add(refs, [channel(sent)]);
    const wait = turn();
    if (wait) await wait;
  }
  return totals;
}

/** The accounts that take part. */
async function entered(
  { mapping, entry, timeZone }: AbmSettings,
  modules: Modules,
  fieldsOf: (module: string) => Fields,
  now: Date,
  isWon: (row: RecordData) => boolean,
  top: number,
): Promise<ReadonlySet<string>> {
  const { accounts, deals } = mapping;
  const targets = modules.get(accounts.module)?.records ?? new Map<string, RecordData>();
  if (entry.mode === "all") return new Set(targets.keys());
  const turn = turnTaker();
  const found = new Set<string>();
  if (entry.mode === "criteria") {
    const included = tester(entry.criteria, fieldsOf(accounts.module), now, timeZone);
    for (const target of targets.values()) {
      if (included(target)) found.add(target.id);
      const wait = turn();
      if (wait) await wait;
    }
    return found;
  }
  const byAccount = rowsByParent(
    modules.get(deals.module)?.records ?? new Map(),
    deals.link,
    accounts.module,
  );
  const totals: [string, number][] = [];
  for (const id of targets.keys()) {
    const sum = new AmountSum();
    for (const row of byAccount.get(id) ?? []) {
      const amount = row.fields[deals.amount];
      if (isWon(row) && typeof amount === "number") sum.add(homeAmount(row.fields, amount));
    }
    const total = sum.total().round(2);
    if (total > 0) totals.push([id, total]);
    const wait = turn();
    if (wait) await wait;
  }
  totals.sort((a, b) => b[1] - a[1]);
  for (const [id] of totals.slice(0, top)) found.add(id);
  return found;
}

/**
 * What each account of the programme gets, from one moment of the store. The scores by recency,
 * frequency and monetary value are the count of a segmentation over the deals that were won.
 */
export async function countAbm(
  settings: AbmSettings,
  modules: Modules,
  fieldsOf: (module: string) => Fields,
  mails: readonly MailTouch[],
  now: Date,
  top: number,
): Promise<ReadonlyMap<string, Counted>> {
  const { mapping, rfm, firmographics, engagement, timeZone } = settings;
  const { accounts, deals } = mapping;
  const outcome = outcomes(deals.module, fieldsOf(deals.module));
  const isWon = (row: RecordData) => outcome(row) === "Closed Won";
  const targets = await entered(settings, modules, fieldsOf, now, isWon, top);
  const scored = rfm
    ? await countSegments(
        {
          ...{ id: "abm", epoch: 0, timeZone, module: accounts.module, criteria: null },
          ...{ source: deals.module, link: deals.link, sourceCriteria: null },
          ...{ recencyField: deals.date, frequencyField: null, monetaryField: deals.amount },
          ...{ maxScore: rfm.maxScore, method: rfm.method, bounds: rfm.bounds },
        },
        modules,
        fieldsOf,
        now,
        { targets, rows: isWon },
      )
    : undefined;
  const points = await countEngagement(settings, modules, mails, now);
  const accountFields = fieldsOf(accounts.module);
  const firms = (firmographics?.labels ?? []).map(({ id, criteria }) => ({
    id,
    fits: tester(criteria, accountFields, now, timeZone),
  }));
  const levels = [...(engagement?.labels ?? [])].sort((a, b) => b.from - a.from);
  const turn = turnTaker();
  const result = new Map<string, Counted>();
  for (const id of targets) {
    const record = modules.get(accounts.module)?.records.get(id);
    if (!record) continue;
    const found = scored?.get(id);
    const score = engagement ? Math.min(100, points.get(id) ?? 0) : null;
    result.set(id, {
      rfm: found
        ? {
            scores: found.scores,
            lastDay: found.lastDay,
            count: found.count,
            total: found.total,
          }
        : null,
      points: score,
      labels: [
        found && rfm ? (labelOf(rfm.labels, found.scores)?.id ?? null) : null,
        firms.find(({ fits }) => fits(record))?.id ?? null,
        score === null ? null : (levels.find(({ from }) => score >= from)?.id ?? null),
      ],
    });
    const wait = turn();
    if (wait) await wait;
  }
  return result;
}

const sameLabels = (a: AbmLabels | undefined, b: AbmLabels | undefined) =>
  a === b || (a !== undefined && b !== undefined && a.every((value, index) => value === b[index]));

function nextPath(path: readonly AbmStep[], day: string, labels: AbmLabels | undefined) {
  if (sameLabels(path.at(-1)?.[1], labels)) return path;
  // Two calculations of one day leave the later one.
  const before = path.at(-1)?.[0] === day ? path.slice(0, -1) : path;
  if (before.length && sameLabels(before.at(-1)?.[1], labels)) return before;
  const step: AbmStep = labels ? [day, labels] : [day];
  return [...before, step].slice(-PATH);
}

/** The account with the outcome of a calculation; the same object when nothing is new. */
export function withAbm(record: RecordData, counted: Counted | undefined, day: string): RecordData {
  const before = storedAbm(record);
  if (!counted && !before) return record;
  const path = nextPath(before?.path ?? [], day, counted?.labels);
  const rfm = counted?.rfm ?? null;
  const points = counted?.points ?? null;
  if (
    before &&
    path === before.path &&
    points === before.points &&
    (rfm === before.rfm ||
      (rfm &&
        before.rfm &&
        rfm.lastDay === before.rfm.lastDay &&
        rfm.count === before.rfm.count &&
        rfm.total === before.rfm.total &&
        rfm.scores.every((value, index) => value === before.rfm?.scores[index])))
  )
    return record;
  const next: StoredAbm = { rfm, points, path };
  return { ...record, fields: { ...record.fields, [ABM_KEY]: next as unknown as FieldValue } };
}

const names = new WeakMap<AbmSettings, ReadonlyMap<string, string>>();
/** Name of a label by technique and id; one that was removed since has none. */
export function labelName(settings: AbmSettings, technique: Technique, id: string | null) {
  let known = names.get(settings);
  if (!known) {
    known = new Map(
      TECHNIQUES.flatMap((name) =>
        techniqueLabels(settings, name).map(
          (label) => [`${name} ${label.id}`, label.name] as const,
        ),
      ),
    );
    names.set(settings, known);
  }
  return id === null ? null : (known.get(`${technique} ${id}`) ?? null);
}

const memberships = new WeakMap<AbmSegments, Map<string, readonly AbmSegment[]>>();
/** The segments with these labels; accounts share few combinations, so each is worked out once. */
export function segmentsOf(segments: AbmSegments, labels: AbmLabels): readonly AbmSegment[] {
  const known = memberships.get(segments) ?? new Map<string, readonly AbmSegment[]>();
  memberships.set(segments, known);
  const key = JSON.stringify(labels);
  const cached = known.get(key);
  if (cached) return cached;
  const found = [...segments.values()].filter((segment) => isMember(segment, labels));
  known.set(key, found);
  return found;
}

/** The label fields as readers see them. */
export function projectedAbm(
  module: string,
  record: RecordData,
  map: AbmSettingsMap,
  segments: AbmSegments,
): Record<string, FieldValue> {
  const settings = abmSettings(map);
  const stored = settings?.mapping.accounts.module === module ? storedAbm(record) : undefined;
  const labels = labelsNow(stored);
  const name = (index: 0 | 1 | 2) =>
    settings && labels ? labelName(settings, TECHNIQUES[index], labels[index]) : null;
  return {
    ABM_RFM__s: name(0),
    ABM_Firmographics__s: name(1),
    ABM_Engagement__s: name(2),
    ABM_Engagement_Score__s: labels && settings?.engagement ? (stored?.points ?? null) : null,
    ABM_Segments__s:
      (labels &&
        segmentsOf(segments, labels)
          .map((segment) => segment.name)
          .join(", ")) ||
      null,
  };
}

export function abmSummary(
  module: string,
  record: RecordData,
  map: AbmSettingsMap,
  segments: AbmSegments,
): RecordAbm | null {
  const settings = abmSettings(map);
  const stored = storedAbm(record);
  const labels = labelsNow(stored);
  if (settings?.mapping.accounts.module !== module || !stored || !labels) return null;
  return {
    labels: {
      rfm: labelName(settings, "rfm", labels[0]),
      firmographics: labelName(settings, "firmographics", labels[1]),
      engagement: labelName(settings, "engagement", labels[2]),
    },
    techniques: TECHNIQUES.filter((technique) => settings[technique] !== null),
    points: settings.engagement ? stored.points : null,
    scores: settings.rfm ? (stored.rfm?.scores ?? null) : null,
    segments: segmentsOf(segments, labels).map(({ id, name }) => ({ id, name })),
    countedAt: settings.run?.finishedAt ?? null,
  };
}

export const dayOf = (value: string, timeZone: string) =>
  value.length > 10 ? zonedDay(new Date(value), timeZone) : value;

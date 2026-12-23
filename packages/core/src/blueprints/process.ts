import { criteriaTree } from "../automation/model";
import { ConflictError, errorText, ForbiddenError, ValidationError } from "../errors";
import type { FieldDefinition, JsonObject, RecordData } from "../records/contract";
import { type CriteriaRuntime, matches } from "../records/fixture/query";
import { PIPELINE_FIELD } from "../records/pipelines";
import { sameValue } from "../records/same-value";
import { isEmptyValue } from "../records/validation-rules";
import {
  type BlueprintEventAction,
  type BlueprintMembership,
  type BlueprintTransition,
  type DuringItem,
  membershipKey,
  type PublishedDefinition,
  processStates,
  type StoredBlueprint,
  stateOf,
  transitionsFrom,
} from "./model";

/** The part of an organization's record state that belongs to blueprints. */
export interface BlueprintState {
  blueprints: ReadonlyMap<string, StoredBlueprint>;
  blueprintRecords: ReadonlyMap<string, BlueprintMembership>;
}

export type FieldMap = ReadonlyMap<string, FieldDefinition>;

export interface ActiveProcess {
  blueprint: StoredBlueprint;
  definition: PublishedDefinition;
  membership: BlueprintMembership;
  state: string;
  transitions: readonly BlueprintTransition[];
}

/** A blueprint of a pipeline holds only the deals of that pipeline. */
const inPipeline = ({ pipeline }: StoredBlueprint, record: RecordData) =>
  pipeline === undefined || record.fields[PIPELINE_FIELD] === pipeline;

const isClosed = (record: RecordData) => record.fields.Converted__s === true;

/**
 * The process that holds a record now. Worked out from the present blueprint and value every
 * time: whatever happens to either, a record is only held while a transition can lead it on.
 */
export function processOf(
  { blueprints, blueprintRecords }: BlueprintState,
  module: string,
  record: RecordData,
  fields: FieldMap,
): ActiveProcess | null {
  const membership = blueprintRecords.get(membershipKey(module, record.id));
  const blueprint = membership && blueprints.get(membership.blueprintId);
  const definition = blueprint?.published;
  if (!membership || !definition || isClosed(record) || !fields.has(blueprint.field)) return null;
  if (!inPipeline(blueprint, record)) return null;
  const state = stateOf(record.fields[blueprint.field]);
  const transitions = transitionsFrom(definition, state);
  return transitions.length ? { blueprint, definition, membership, state, transitions } : null;
}

/** The first switched-on blueprint of the module that takes the record in its present state. */
export function entryFor(
  { blueprints }: Pick<BlueprintState, "blueprints">,
  module: string,
  record: RecordData,
  fields: FieldMap,
  runtime: CriteriaRuntime,
): StoredBlueprint | null {
  if (isClosed(record)) return null;
  return (
    [...blueprints.values()]
      .filter((blueprint) => blueprint.module === module && blueprint.enabled)
      .sort((a, b) => a.position - b.position)
      .find((blueprint) => accepts(blueprint, record, fields, runtime)) ?? null
  );
}

/** Whether a record can enter: it meets the criteria and a transition leads on from its value. */
export function accepts(
  blueprint: StoredBlueprint,
  record: RecordData,
  fields: FieldMap,
  runtime: CriteriaRuntime,
): boolean {
  const { published, field, excluded } = blueprint;
  if (!published || !fields.has(field) || excluded?.includes(record.id)) return false;
  if (!inPipeline(blueprint, record)) return false;
  if (!transitionsFrom(published, stateOf(record.fields[field])).length) return false;
  const tree = criteriaTree(published.criteria);
  return !tree || matches(record, tree, runtime, fields);
}

export interface TransitionSubmission {
  note: string;
  /** Ids of the ticked checklist entries. */
  ticked: readonly string[];
  /** Files put on the record for this transition, already checked against the record. */
  attachments: number;
  /** Kiosks the person has finished on the record since it came into its state. */
  kiosks?: readonly string[];
}

/** A transition somebody is taking; checked again inside the write, where nothing else can move. */
export interface TransitionWrite {
  module: string;
  recordId: string;
  blueprintId: string;
  version: number;
  transitionId: string;
  /** The state the person saw. */
  from: string;
  allowed(transition: BlueprintTransition, record: RecordData): boolean;
  submission: TransitionSubmission;
}

export interface RecordChange {
  module: string;
  id: string;
  before: RecordData | undefined;
  after: RecordData | undefined;
  /** The record is in the recycle bin and can come back. */
  recoverable: boolean;
}

export interface BlueprintEvent {
  module: string;
  recordId: string;
  payload: JsonObject;
}

export const movedOn = () =>
  new ConflictError(
    errorText(
      "blueprintMoved",
      "The record has moved on in the meantime. Look at its present state and try again.",
    ),
  );

const required = () => errorText("requiredField", "This field is required.");

/** Where a message of the form belongs: a field by its name, anything else by its item. */
export const itemPath = (item: DuringItem) =>
  item.kind === "field" ? item.field : `during.${item.id}`;

/** What still misses before the transition can be taken. */
export function submissionErrors(
  transition: BlueprintTransition,
  submission: TransitionSubmission,
  record: RecordData,
  fields: FieldMap,
  runtime: CriteriaRuntime,
): Record<string, ReturnType<typeof errorText>[]> {
  const errors: Record<string, ReturnType<typeof errorText>[]> = {};
  const ticked = new Set(submission.ticked);
  for (const item of transition.during) {
    const at = itemPath(item);
    if (item.kind === "field") {
      // A field that was deleted after the blueprint was published asks for nothing.
      if (!fields.has(item.field)) continue;
      const empty = isEmptyValue(record.fields[item.field]);
      if (empty && item.required) errors[at] = [required()];
      const tree = !empty && item.validation ? criteriaTree(item.validation.criteria) : null;
      if (tree && !matches(record, tree, runtime, fields))
        errors[at] = [
          errorText("validationRule", item.validation?.message ?? "", {
            message: item.validation?.message ?? "",
          }),
        ];
    } else if (item.kind === "note" && item.required && !submission.note.trim())
      errors[at] = [required()];
    else if (item.kind === "attachment" && item.required && !submission.attachments)
      errors[at] = [errorText("blueprintAttachment", "Attach at least one file.")];
    else if (item.kind === "kiosk" && item.required && !submission.kiosks?.includes(item.kiosk))
      errors[at] = [errorText("blueprintKiosk", "Go through the kiosk to its end first.")];
    else if (
      item.kind === "checklist" &&
      item.required &&
      !item.options.every((option) => ticked.has(option.id))
    )
      errors[at] = [errorText("blueprintChecklist", "Tick every entry of the checklist.")];
  }
  return errors;
}

export function assertTransition({
  transition,
  record,
  fields,
  runtime,
}: {
  transition: BlueprintTransition;
  record: RecordData;
  fields: FieldMap;
  runtime: CriteriaRuntime;
}): void {
  const tree = criteriaTree(transition.before.criteria);
  if (tree && !matches(record, tree, runtime, fields))
    throw new ConflictError(
      errorText("blueprintCriteria", "The record does not meet the conditions of this transition."),
    );
}

/** Changes a person makes; conversions and automated work move the process along instead. */
const byHand = (mechanism: string) => !/^(convert|restore|delete|purge)/.test(mechanism);

/**
 * Keeps the processes in step with one commit: takes records in, moves them on, lets them out,
 * and refuses a change of the state field that is no transition. Runs inside the write.
 */
export function settleProcesses(input: {
  state: BlueprintState;
  changes: Iterable<RecordChange>;
  mechanism: string;
  /** False for workflows and other automated work, which may set the field. */
  manual: boolean;
  transition?: TransitionWrite;
  fieldsOf: (module: string) => FieldMap;
  /** The record as criteria see it. */
  read: (module: string, record: RecordData) => RecordData;
  runtime: CriteriaRuntime;
}): { records: ReadonlyMap<string, BlueprintMembership>; events: readonly BlueprintEvent[] } {
  const { state, mechanism, fieldsOf, runtime } = input;
  const now = runtime.now.toISOString();
  const events: BlueprintEvent[] = [];
  let members: Map<string, BlueprintMembership> | undefined;
  const write = () => {
    members ??= new Map(state.blueprintRecords);
    return members;
  };
  const watched = new Set(
    [...state.blueprints.values()].flatMap(({ enabled, module }) => (enabled ? [module] : [])),
  );
  for (const { module, id, before, after, recoverable } of input.changes) {
    const key = membershipKey(module, id);
    const membership = state.blueprintRecords.get(key);
    if (!after) {
      if (membership && !recoverable) write().delete(key);
      continue;
    }
    if (!membership && !watched.has(module)) continue;
    const { transition } = input;
    const taking =
      transition?.module === module && transition.recordId === id && mechanism === "update"
        ? transition
        : undefined;
    if (!taking && before && (before === after || sameValue(before.fields, after.fields))) continue;
    const fields = fieldsOf(module);
    const stored = membership && state.blueprints.get(membership.blueprintId);
    const blueprint = stored && fields.has(stored.field) ? stored : undefined;
    if (taking && !blueprint?.published) throw movedOn();
    // A process that is gone keeps nobody from entering another one.
    if (membership && !blueprint?.published) write().delete(key);
    if (membership && blueprint?.published) {
      const { published } = blueprint;
      const held = before && processOf(state, module, before, fields);
      const labels = new Map(
        processStates(fields.get(blueprint.field) as FieldDefinition).map((item) => [
          item.value,
          item.label,
        ]),
      );
      const was = stateOf(before?.fields[blueprint.field]);
      const is = stateOf(after.fields[blueprint.field]);
      const note = (action: BlueprintEventAction, extra: JsonObject = {}) =>
        events.push({
          module,
          recordId: id,
          payload: {
            blueprintId: blueprint.id,
            blueprint: blueprint.name,
            field: blueprint.field,
            action,
            from: was,
            fromLabel: labels.get(was) ?? was,
            to: is,
            toLabel: labels.get(is) ?? is,
            seconds: Math.max(
              0,
              Math.round((runtime.now.getTime() - Date.parse(membership.since)) / 1000),
            ),
            ...extra,
          },
        });
      if (taking) {
        if (
          !held ||
          held.blueprint.id !== taking.blueprintId ||
          held.definition.version !== taking.version ||
          held.state !== taking.from
        )
          throw movedOn();
        const chosen = held.transitions.find((item) => item.id === taking.transitionId);
        if (!chosen) throw movedOn();
        if (!taking.allowed(chosen, before))
          throw new ForbiddenError(undefined, "permission_denied");
        assertTransition({
          transition: chosen,
          record: input.read(module, before),
          fields,
          runtime,
        });
        const { submission } = taking;
        const errors = submissionErrors(
          chosen,
          submission,
          input.read(module, after),
          fields,
          runtime,
        );
        if (Object.keys(errors).length) throw new ValidationError(errors, undefined, "mandatory");
        const ticked = chosen.during.flatMap((item) =>
          item.kind === "checklist"
            ? item.options.flatMap((option) =>
                submission.ticked.includes(option.id) ? [`${item.title}: ${option.label}`] : [],
              )
            : [],
        );
        note("transition", {
          transitionId: chosen.id,
          transition: chosen.name,
          ...(ticked.length ? { checklist: ticked } : {}),
        });
      } else {
        const moved = !inPipeline(blueprint, after);
        if (was === is && !moved) {
          if (isClosed(after)) {
            note("left");
            write().delete(key);
          }
          continue;
        }
        if (held && was !== is && input.manual && byHand(mechanism)) {
          const text = errorText(
            "recordInBlueprint",
            `This field is changed only through the blueprint "${blueprint.name}" the record is in.`,
            { name: blueprint.name },
          );
          throw new ValidationError({ [blueprint.field]: [text] }, text, "rule");
        }
        note("moved");
      }
      if (
        transitionsFrom(published, is).length &&
        !isClosed(after) &&
        inPipeline(blueprint, after)
      ) {
        const { drafts: _drafts, ...rest } = membership;
        write().set(key, { ...rest, since: now });
      } else {
        note(published.states.some(({ value }) => value === is) ? "completed" : "left");
        write().delete(key);
      }
      // The other pipeline may have a process of its own.
      if (inPipeline(blueprint, after)) continue;
    }
    // A record that comes back from the recycle bin does not start a process it never had.
    if (mechanism === "restore") continue;
    const entered = entryFor(state, module, input.read(module, after), fields, runtime);
    if (!entered) continue;
    write().set(key, {
      module,
      recordId: id,
      blueprintId: entered.id,
      enteredAt: now,
      since: now,
    });
    events.push(enteredEvent(entered, after, fields));
  }
  return { records: members ?? state.blueprintRecords, events };
}

export function enteredEvent(
  blueprint: StoredBlueprint,
  record: RecordData,
  fields: FieldMap,
): BlueprintEvent {
  const to = stateOf(record.fields[blueprint.field]);
  const field = fields.get(blueprint.field);
  const label = field && processStates(field).find(({ value }) => value === to)?.label;
  return {
    module: blueprint.module,
    recordId: record.id,
    payload: {
      blueprintId: blueprint.id,
      blueprint: blueprint.name,
      field: blueprint.field,
      action: "entered" satisfies BlueprintEventAction,
      to,
      toLabel: label ?? to,
    },
  };
}

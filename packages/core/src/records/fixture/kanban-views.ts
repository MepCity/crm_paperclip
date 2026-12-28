import { errorText, type FieldErrorInput, NotFoundError, ValidationError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import type { ModuleMetadata } from "../contract";
import {
  KANBAN_HEADER_STYLES,
  KANBAN_SHARE_TARGETS,
  type KanbanSharedTo,
  type KanbanView,
  type KanbanViewInput,
  type KanbanViewUser,
} from "../kanban-views";
import type { FixtureStore } from "./store";

export interface ModuleKanbanState {
  views: readonly KanbanView[];
  nextId: bigint;
}

const FIRST_ID = 6000000000000000001n;
const NUMERIC_TYPES = new Set(["currency", "integer", "double", "bigint"]);

const seeds: Readonly<Record<string, KanbanViewInput & { sharedTo: KanbanSharedTo }>> = {
  Deals: {
    name: "STAGEVIEW",
    categorizeBy: "Stage",
    aggregateBy: "Amount",
    headerStyle: "mono_color",
    sharedTo: "everyone",
    fields: [
      "Deal_Name",
      "Stage",
      "Account_Name",
      "Owner",
      "Contact_Name",
      "Amount",
      "Closing_Date",
    ],
  },
  Projects: {
    name: "STATUSVIEW",
    categorizeBy: "Status",
    aggregateBy: "Budget",
    headerStyle: "mono_color",
    sharedTo: "everyone",
    fields: ["Project_Name", "Account_Name", "Owner", "Progress", "End_Date", "Budget"],
  },
};

const copy = <T>(value: T): T => structuredClone(value);

function seeded(module: string, userId: string): ModuleKanbanState | undefined {
  const seed = seeds[module];
  if (!seed) return undefined;
  const user: KanbanViewUser = { id: userId, name: userId };
  const view = { id: String(FIRST_ID), ...copy(seed) };
  return {
    views: [{ ...view, createdBy: { ...user }, modifiedBy: { ...user } }],
    nextId: FIRST_ID + 1n,
  };
}

/** The views every organization starts with, created by its first user. */
export function seedKanbanViews(userId: string): Map<string, ModuleKanbanState> {
  return new Map(
    Object.keys(seeds).flatMap((module) => {
      const state = seeded(module, userId);
      return state ? [[module, state] as const] : [];
    }),
  );
}

/** Interim rules; validation errors use the same field-code shape as record forms. */
function validate(
  metadata: ModuleMetadata,
  displayNameField: string,
  input: KanbanViewInput,
  siblings: readonly KanbanView[],
): KanbanViewInput & { sharedTo: KanbanSharedTo } {
  const errors: FieldErrorInput = {};
  const fieldOf = (name: string) => metadata.fields.find((field) => field.apiName === name);
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) errors.name = [errorText("enterName", "Enter a name.")];
  else if (siblings.some((view) => view.name.toLowerCase() === name.toLowerCase()))
    errors.name = [errorText("viewNameTaken", "A view with this name already exists.")];
  const categorize = fieldOf(input.categorizeBy);
  if (categorize?.dataType !== "picklist")
    errors.categorizeBy = [
      errorText("chooseSinglePicklist", "Choose a single-select picklist field."),
    ];
  if (input.aggregateBy !== null) {
    const aggregate = fieldOf(input.aggregateBy);
    if (!aggregate || !NUMERIC_TYPES.has(aggregate.dataType))
      errors.aggregateBy = [errorText("chooseNumericField", "Choose a currency or number field.")];
  }
  if (!(KANBAN_HEADER_STYLES as readonly string[]).includes(input.headerStyle))
    errors.headerStyle = [errorText("chooseHeaderStyle", "Choose a supported header style.")];
  const fields = Array.isArray(input.fields) ? input.fields : [];
  if (!fields.length)
    errors.fields = [errorText("chooseAtLeastOneField", "Choose at least one field.")];
  else if (fields.some((field) => !fieldOf(field)))
    errors.fields = [errorText("knownFields", "Choose known field API names.")];
  else if (new Set(fields).size !== fields.length)
    errors.fields = [errorText("chooseFieldOnce", "Choose each field once.")];
  else if (!fields.includes(displayNameField))
    errors.fields = [errorText("cardNeedsName", "The record name field must be on the card.")];
  if (Object.keys(errors).length) throw new ValidationError(errors);
  const sharedTo = input.sharedTo ?? "only_me";
  if (!(KANBAN_SHARE_TARGETS as readonly string[]).includes(sharedTo))
    errors.sharedTo = [errorText("chooseViewAudience", "Choose who can see this view.")];
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return {
    sharedTo,
    name,
    categorizeBy: input.categorizeBy,
    aggregateBy: input.aggregateBy,
    headerStyle: input.headerStyle,
    fields: [...fields],
  };
}

export interface FixtureKanbanViews {
  list(module: string): readonly KanbanView[];
  get(module: string, id: string): KanbanView;
  create(module: string, input: KanbanViewInput): KanbanView | Promise<KanbanView>;
  update(module: string, id: string, input: KanbanViewInput): KanbanView | Promise<KanbanView>;
}

/** Org-scoped Kanban view store with the same lifetime as the fixture records. */
export function createFixtureKanbanViews(
  ctx: OrgContext,
  metadataOf: (module: string) => { metadata: ModuleMetadata; displayNameField: string },
  store: Pick<FixtureStore, "kanban" | "transact">,
): FixtureKanbanViews {
  const user: KanbanViewUser = { id: ctx.userId, name: ctx.userId };
  const state = (module: string): ModuleKanbanState => {
    metadataOf(module);
    // An organization older than the module has nothing stored for it and starts with the same view.
    return store.kanban.get(module) ?? seeded(module, user.id) ?? { views: [], nextId: FIRST_ID };
  };
  /** "Only me" views are visible to their creator alone. */
  const visible = (view: KanbanView) =>
    view.sharedTo === "everyone" || view.createdBy.id === user.id;
  const find = (module: string, id: string) => {
    const view = state(module).views.find((candidate) => candidate.id === id && visible(candidate));
    if (!view) throw new NotFoundError(errorText("viewNotFound", "View not found."));
    return view;
  };
  const save = (module: string, next: ModuleKanbanState) => {
    store.kanban = new Map(store.kanban).set(module, next);
  };
  return {
    list: (module) => copy(state(module).views.filter(visible)),
    get: (module, id) => copy(find(module, id)),
    create: (module, input) =>
      store.transact(() => {
        const { views, nextId } = state(module);
        const { metadata, displayNameField } = metadataOf(module);
        const view: KanbanView = {
          id: String(nextId),
          ...validate(metadata, displayNameField, input, views),
          createdBy: { ...user },
          modifiedBy: { ...user },
        };
        save(module, { views: [...views, view], nextId: nextId + 1n });
        return copy(view);
      }),
    update: (module, id, input) =>
      store.transact(() => {
        const { views, nextId } = state(module);
        const current = find(module, id);
        const { metadata, displayNameField } = metadataOf(module);
        const { sharedTo: _sharedTo, ...rest } = validate(
          metadata,
          displayNameField,
          input,
          views.filter((view) => view.id !== id),
        );
        const updated: KanbanView = { ...current, ...rest, modifiedBy: { ...user } };
        save(module, { views: views.map((view) => (view.id === id ? updated : view)), nextId });
        return copy(updated);
      }),
  };
}

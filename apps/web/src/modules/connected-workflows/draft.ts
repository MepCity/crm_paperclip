import type {
  ConnectedAction,
  ConnectedDefinition,
  ConnectedTrigger,
  CreateRecordAction,
  FieldValueRow,
  UpdateRecordsAction,
} from "@crm/core/automation/connected";
import { isConnectable, pointsTo } from "@crm/core/automation/connected";
import type { ActionItem } from "@crm/core/automation/model";
import type { RuleCriteria } from "@crm/core/automation/pattern";
import type { FieldDefinition } from "@crm/core/records";
import { freePlace } from "@/components/flow/layout";
import {
  type ActionDraft,
  type ConditionDraft,
  conditionCriteria,
  conditionDraft,
  newKey,
} from "@/modules/automation-rules/draft";

export interface OtherDraft {
  key: string;
  module: string;
  match: "any" | "all";
  condition: ConditionDraft;
}
export type CreateDraft = CreateRecordAction & { key: string };
export type UpdateDraft = Omit<UpdateRecordsAction, "criteria"> & {
  key: string;
  condition: ConditionDraft;
};
export interface TriggerDraft extends Pick<ConnectedTrigger, "id" | "on" | "field"> {
  condition: ConditionDraft;
  others: readonly OtherDraft[];
  creates: readonly CreateDraft[];
  updates: readonly UpdateDraft[];
  notifications: readonly ActionDraft[];
}
export interface ModuleDraft {
  module: string;
  x: number;
  y: number;
  triggers: readonly TriggerDraft[];
}

const emptyCondition: ConditionDraft = { all: false, rows: [], pattern: "" };

/** The same rows as a list that may change, which is what the schema describes. */
const criteriaOf = (condition: ConditionDraft) =>
  conditionCriteria(condition) as ConnectedTrigger["criteria"];

export const definitionDraft = ({ modules }: ConnectedDefinition): ModuleDraft[] =>
  modules.map(({ triggers, ...module }) => ({
    ...module,
    triggers: triggers.map(({ criteria, others, actions, ...trigger }) => {
      const draft: TriggerDraft = {
        ...trigger,
        condition: conditionDraft(criteria as RuleCriteria | null),
        others: others.map(({ criteria: own, ...other }) => ({
          key: newKey(),
          ...other,
          condition: conditionDraft(own as RuleCriteria),
        })),
        creates: actions.flatMap((action) =>
          action.kind === "create_record" ? [{ key: newKey(), ...action }] : [],
        ),
        updates: actions.flatMap((action) => {
          if (action.kind !== "update_records") return [];
          const { criteria: which, ...rest } = action;
          return [
            {
              key: newKey(),
              ...rest,
              condition: which ? conditionDraft(which as RuleCriteria) : emptyCondition,
            },
          ];
        }),
        notifications: actions.flatMap((action) =>
          action.kind === "create_record" || action.kind === "update_records"
            ? []
            : [{ key: newKey(), action: action as ActionItem }],
        ),
      };
      return draft;
    }),
  }));

export const draftDefinition = (modules: readonly ModuleDraft[]): ConnectedDefinition => ({
  modules: modules.map(({ triggers, ...module }) => ({
    ...module,
    triggers: triggers.map(
      ({ id, on, field, condition, others, creates, updates, notifications }) => ({
        id,
        on,
        field: on === "field" ? field : null,
        criteria: criteriaOf(condition),
        others: others.map(({ module: of, match, condition: own }) => ({
          module: of,
          match,
          criteria: criteriaOf(own) ?? { rows: [], pattern: "" },
        })),
        actions: [
          ...creates.map(({ key: _key, ...action }): ConnectedAction => action),
          ...updates.map(
            ({ key: _key, condition: which, ...action }): ConnectedAction => ({
              ...action,
              criteria: action.target === "selected" ? criteriaOf(which) : null,
            }),
          ),
          ...notifications.map(({ action }) => action as ConnectedAction),
        ],
      }),
    ),
  })) as ConnectedDefinition["modules"],
});

export const newTrigger = (): TriggerDraft => ({
  id: crypto.randomUUID(),
  on: "create",
  field: null,
  condition: { all: true, rows: [], pattern: "" },
  others: [],
  creates: [],
  updates: [],
  notifications: [],
});

export const addModule = (
  modules: readonly ModuleDraft[],
  module: string,
  after?: string,
): ModuleDraft[] => {
  if (modules.some((other) => other.module === module)) return [...modules];
  const from = modules.find((other) => other.module === after) ?? modules[0];
  const boxes = modules.map(({ x, y, triggers }) => ({ x, y, outlets: triggers }));
  return [...modules, { module, ...freePlace(boxes, from), triggers: [] }];
};

/** Takes a module out with everything that names it. */
export const removeModule = (modules: readonly ModuleDraft[], module: string): ModuleDraft[] =>
  modules
    .filter((other) => other.module !== module)
    .map((other) => ({
      ...other,
      triggers: other.triggers.map((trigger) => ({
        ...trigger,
        others: trigger.others.filter((item) => item.module !== module),
        creates: trigger.creates.filter((item) => item.module !== module),
        updates: trigger.updates.filter((item) => item.module !== module),
      })),
    }));

export const newOther = (module: string): OtherDraft => ({
  key: newKey(),
  module,
  match: "any",
  condition: emptyCondition,
});

/** Rows a new record starts with: its link back, and the fields it cannot do without. */
export function startRows(fields: readonly FieldDefinition[], source: string): FieldValueRow[] {
  const link = fields.find((field) => isConnectable(field) && pointsTo(field, source));
  const required = fields.filter(
    (field) =>
      field.required &&
      isConnectable(field) &&
      field.dataType !== "ownerlookup" &&
      field.defaultValue === undefined &&
      field !== link,
  );
  return [
    ...(link ? [{ field: link.apiName, from: { kind: "record" as const } }] : []),
    ...required.map(({ apiName }) => ({
      field: apiName,
      from: { kind: "value" as const, value: null },
    })),
  ];
}
export const newCreate = (): CreateDraft => ({
  key: newKey(),
  kind: "create_record",
  module: "",
  values: [],
});
export const newUpdate = (module: string): UpdateDraft => ({
  key: newKey(),
  kind: "update_records",
  module,
  target: "all",
  condition: emptyCondition,
  values: [{ field: "", from: { kind: "value", value: null } }],
});

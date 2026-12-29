import { randomUUID } from "node:crypto";
import { isClosedTeamModule } from "../access/evaluate";
import type { AccessSnapshot } from "../access/types";
import { type AccessLoader, configures } from "../access-gate";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  SchemaStaleError,
} from "../errors";
import { DEFAULT_ORGANIZATION_TIME_ZONE } from "../format";
import { createRecordAccessChecker } from "../records/access-policy";
import { isAddress, MAX_ADDRESS_API_NAME } from "../records/address-fields";
import {
  lookupTargetModules,
  type PicklistOption,
  type RelatedListSort,
} from "../records/contract";
import { conversionFits } from "../records/conversion-fit";
import { isSystemFieldId } from "../records/currencies";
import { parentChoices } from "../records/field-dependencies";
import { addressFieldsOf, concealedFields } from "../records/field-visibility";
import {
  historyBundle,
  historyDefinitions,
  stageHistoryDetails,
  workedOutOf,
} from "../records/fixture/picklist-history";
import { lineItemLookups } from "../records/fixture/query";
import type { ModuleNamePair } from "../records/made-modules";
import { isPicklistHistoryModule } from "../records/picklist-history";
import { STAGE_FIELD_ID } from "../records/pipelines";
import { linkRelation } from "../records/record-links";
import {
  isLookupRelatedListKey,
  linkedRelatedColumnKeys,
  lookupRelatedListId,
  RELATED_LIST_COLUMN_LIMIT,
} from "../records/related-list-ids";
import { isReservedFieldName } from "../records/reserved-names";
import { sortedField } from "../records/sortable";
import type { SubformFormat } from "../records/subform";
import { criteriaFields, ruleFields } from "../records/validation-rules";
import type { OrgContext } from "../tenancy/types";
import { foldCase } from "../text";
import type { CustomizationCommand } from "./commands";
import { schemaRevision } from "./coordinator";
import { fitsBusinessCard } from "./field-types";
import {
  canUseSet,
  type GlobalSet,
  joinedValues,
  MAX_SET_FIELDS,
  noneOf,
  replacedDefault,
  setOptions,
  withoutNone,
} from "./global-sets";
import { withFieldPlaced, withFieldRemoved } from "./layout-placement";
import {
  type FieldCommand,
  type LayoutSaveResult,
  parseRequest,
  remapLayout,
  saveLayoutDraft,
} from "./layout-save";
import {
  CustomizationConflictError,
  type FieldSetPublication,
  type InMemoryCustomizationAdapter,
} from "./memory";
import { refusal, refusalText, usedRefusal } from "./refusals";
import { invalid } from "./resolver";
import type {
  ConversionMapping,
  CustomizationField,
  CustomizationPatch,
  EffectiveModuleDefinition,
  FieldDependencyDefinition,
  FieldProperties,
  LayoutDefinition,
  RuleStamp,
} from "./types";

/** Something outside the field itself that names it, such as a report or a workflow rule. */
export interface FieldUse {
  kind: string;
  name: string;
  /** Module of the thing, where it is another one or the thing has no name. */
  module?: string;
}

interface Stamp {
  by: string;
  at: string;
}
const modified = ({ by, at }: Stamp) => ({ modifiedBy: by, modifiedTime: at });

function existingRule<Rule extends { id: string }>(rules: readonly Rule[], id: string): Rule {
  const rule = rules.find((candidate) => candidate.id === id);
  if (!rule) throw new NotFoundError(refusalText("ruleMissing"));
  return rule;
}

/** Changes the rule in place, or adds a new one at the end. */
function saveRule<Rule extends RuleStamp & { id: string }>(
  rules: readonly Rule[],
  ruleId: string | undefined,
  input: Omit<Rule, "id" | keyof RuleStamp>,
  stamp: Stamp,
): { id: string; rules: readonly Rule[] } {
  if (ruleId === undefined) {
    const id = randomUUID();
    const created = { createdBy: stamp.by, createdTime: stamp.at, ...modified(stamp) };
    return { id, rules: [...rules, { ...input, id, ...created } as Rule] };
  }
  const { createdBy, createdTime } = existingRule(rules, ruleId);
  const next = { ...input, id: ruleId, createdBy, createdTime, ...modified(stamp) } as Rule;
  return { id: ruleId, rules: rules.map((rule) => (rule.id === ruleId ? next : rule)) };
}

/** The server keeps the list of removed columns; what a caller says about it is not used. */
const withRemoved = (next: SubformFormat, before?: SubformFormat): SubformFormat => {
  const { removed: _, ...given } = next;
  const kept = new Set(next.columns.map((column) => column.apiName));
  const gone = (before?.columns ?? []).map(({ apiName }) => apiName).filter((n) => !kept.has(n));
  const removed = [...(before?.removed ?? []), ...gone];
  return removed.length ? { ...given, removed } : given;
};
const withRemovedColumns = (
  { fields }: EffectiveModuleDefinition,
  { fieldId, properties }: Extract<CustomizationCommand, { type: "field.patch" }>,
) => {
  const before = fields.find((field) => field.id === fieldId)?.subform;
  return properties.subform && before
    ? { ...properties, subform: withRemoved(properties.subform, before) }
    : properties;
};
/** What an administrator maps has to exist; the resolver drops what disappears later. */
function assertDependencyValues(
  current: EffectiveModuleDefinition,
  { parent, child, values }: Pick<FieldDependencyDefinition, "parent" | "child" | "values">,
): void {
  const options = (id: string) =>
    new Set(
      parentChoices(current.fields.find((field) => field.id === id) ?? {}).map(
        (option) => option.storedValue,
      ),
    );
  const [parents, children] = [options(parent), options(child)];
  for (const [value, mapped] of Object.entries(values))
    if (!parents.has(value) || mapped.some((item) => !children.has(item)))
      throw refusal("values", "Unknown option.", "dependencyValue");
}

/** Authenticated command boundary. The caller supplies a freshly resolved OrgContext. */
export class CustomizationService {
  private readonly context: OrgContext;
  constructor(
    context: OrgContext,
    private readonly metadata: InMemoryCustomizationAdapter,
    private readonly enabled: boolean,
    private readonly now: () => Date = () => new Date(),
    private readonly access?: AccessLoader,
    /** Refuses a name another module is shown with; without it only given names are compared. */
    private readonly assertNamesFree?: (module: string, names: ModuleNamePair) => void,
    /** Everything that names a field; without it only the module definitions are checked. */
    private readonly usesOf?: (
      module: string,
      fieldId: string,
      /** Only what uses one of these stored values. */
      values?: readonly string[],
    ) => Promise<readonly FieldUse[]>,
    /** Fields that are masked for anybody, with the profiles that may see them (ADR 0053). */
    private readonly masksOf?: (
      module: string,
    ) => Promise<ReadonlyMap<string, { profiles: readonly string[] }>>,
    private readonly fieldSetBuilder?: (
      module: string,
    ) => Promise<(field: CustomizationField, name: string) => GlobalSet>,
    private readonly sectionNameKeys?: (
      module: string,
    ) => Promise<readonly ((name: string) => string)[]>,
    private readonly relatedListCatalog?: {
      nameField(module: string): string | undefined;
    },
  ) {
    this.context = { ...context };
  }

  private snapshot: AccessSnapshot | undefined;

  /**
   * Resolves `admin.moduleCustomization` (ADR 0017 §7.3), and in a team module its administrators
   * (ADR 0046). Until called, only the administrator membership may customise; call it once per
   * request before `assertAllowed`/`capabilities`.
   */
  async prepare(): Promise<this> {
    this.snapshot = await this.access?.(this.context);
    return this;
  }

  private mayCustomize(module: string): boolean {
    return (
      this.context.role === "admin" ||
      (this.snapshot !== undefined && configures(this.snapshot, module))
    );
  }

  assertAllowed(module: string): void {
    if (this.snapshot && isClosedTeamModule(this.snapshot, module))
      throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
    if (
      isPicklistHistoryModule(module) ||
      !this.enabled ||
      !this.metadata.coordinated ||
      !this.mayCustomize(module)
    )
      throw new ForbiddenError();
  }

  capabilities(module: string) {
    const allowed =
      !isPicklistHistoryModule(module) &&
      this.enabled &&
      this.metadata.coordinated &&
      this.mayCustomize(module);
    return {
      fields: allowed,
      layouts: allowed && module !== "Attachments",
      module: allowed,
    };
  }

  /** The rules as the settings screens and the API show them, inactive ones included. */
  async validationRules(module: string) {
    this.assertAllowed(module);
    const current = await this.metadata.readEffective(this.context.orgId, module);
    return { revision: schemaRevision(current), rules: current.validationRules };
  }

  async layoutRules(module: string) {
    this.assertAllowed(module);
    const current = await this.metadata.readEffective(this.context.orgId, module);
    return { revision: schemaRevision(current), rules: current.layoutRules };
  }

  async fieldDependencies(module: string) {
    this.assertAllowed(module);
    const current = await this.metadata.readEffective(this.context.orgId, module);
    return { revision: schemaRevision(current), dependencies: current.fieldDependencies };
  }

  /** What has to be changed before the field can be deleted. */
  async fieldUses(module: string, fieldId: string): Promise<readonly FieldUse[]> {
    this.assertAllowed(module);
    if (!this.usesOf) return [];
    const current = await this.metadata.readEffective(this.context.orgId, module);
    const field = current.fields.find(({ id }) => id === fieldId);
    const ids = [fieldId];
    if (field && isAddress(field))
      ids.push(
        ...current.fields
          .filter((part) => part.addressPart?.parent === field.apiName)
          .map(({ id }) => id),
      );
    return (await Promise.all(ids.map((id) => this.usesOf?.(module, id) ?? []))).flat();
  }

  /** The set a field is to take its values from; a default outside of it is refused. */
  private joinSet(
    id: string,
    field: Pick<CustomizationField, "apiName" | "dataType" | "formula" | "rollup">,
    given: Pick<Partial<CustomizationField>, "picklist" | "defaultValue">,
    checkCapacity = true,
  ) {
    const { orgId } = this.context;
    const set = this.metadata.globalSets(orgId)?.get(id);
    if (!set) throw refusal("globalSet", "Unknown global set.", "globalSetMissing");
    if (!canUseSet(field)) throw refusal("globalSet", "Unusable field.", "globalSetField");
    if (withoutNone(given.picklist).length)
      throw refusal("picklist", "The set has the values.", "globalSetOwnsValues");
    if (checkCapacity && (this.metadata.fieldsOnSets(orgId).get(id)?.length ?? 0) >= MAX_SET_FIELDS)
      throw refusal("globalSet", "Too many fields.", "globalSetFieldLimit", {
        max: String(MAX_SET_FIELDS),
      });
    return set;
  }

  private assertSetDefault(
    options: readonly PicklistOption[] | undefined,
    value: CustomizationField["defaultValue"],
  ) {
    const offered = new Set<unknown>(options?.map(({ storedValue }) => storedValue));
    if (value != null && ![value].flat().every((item) => offered.has(item)))
      throw refusal("defaultValue", "The default value does not fit the field.", "defaultMisfit");
  }

  /** What a changed field takes from its global set, leaves there or brings into it. */
  private async withSet(
    module: string,
    current: EffectiveModuleDefinition,
    command: Extract<CustomizationCommand, { type: "field.patch" }>,
    properties: Partial<FieldProperties>,
    checkCapacity: boolean,
  ): Promise<Pick<CustomizationPatch, "fieldPatches" | "replaceValues">> {
    const { fieldId, replaceValues: chosen } = command;
    const field = current.fields.find(({ id }) => id === fieldId);
    const plain = { fieldPatches: { [fieldId]: properties } };
    if (!field) return plain;
    const target = properties.globalSet === undefined ? field.globalSet : properties.globalSet;
    if (!target) {
      if (!field.globalSet) return plain;
      // Off the set, the field goes on with what it offered.
      const own = {
        picklist: field.picklist ?? [],
        defaultValue: field.defaultValue ?? null,
        ...properties,
        globalSet: null,
      };
      return { fieldPatches: { [fieldId]: own } };
    }
    if (target === field.globalSet) {
      if (properties.picklist)
        throw refusal("picklist", "The set has the values.", "globalSetOwnsValues");
      this.assertSetDefault(field.picklist, properties.defaultValue);
      return plain;
    }
    const set = this.joinSet(target, field, properties, checkCapacity);
    const joined = joinedValues(field.picklist, set, chosen);
    await this.assertValuesFree(
      module,
      fieldId,
      joined.map(({ option }) => option),
    );
    const replaced = Object.fromEntries(
      joined.flatMap(({ option, to }) => (to === undefined ? [] : [[option.storedValue, to]])),
    );
    const picklist = noneOf(properties.picklist ?? field.picklist);
    this.assertSetDefault([...picklist, ...setOptions(set)], properties.defaultValue);
    const defaultValue =
      properties.defaultValue === undefined
        ? replacedDefault(field.defaultValue, replaced)
        : properties.defaultValue;
    return {
      fieldPatches: {
        [fieldId]: {
          ...properties,
          picklist,
          ...(defaultValue === null && !("defaultValue" in properties) ? {} : { defaultValue }),
        },
      },
      ...(Object.keys(replaced).length ? { replaceValues: { [fieldId]: replaced } } : {}),
    };
  }

  /** Rules and other definitions keep the value they name, so it cannot go. */
  async assertValuesFree(
    module: string,
    fieldId: string,
    options: readonly PicklistOption[],
  ): Promise<void> {
    if (!options.length || !this.usesOf) return;
    const values = options.map(({ storedValue }) => storedValue);
    if (!(await this.usesOf(module, fieldId, values)).length) return;
    for (const { storedValue, displayValue } of options) {
      const uses = await this.usesOf(module, fieldId, [storedValue]);
      if (uses.length) throw usedRefusal("picklist", "valueInUse", uses, { option: displayValue });
    }
  }

  /** A mapping copies a value only between fields that can hold the same kind of value. */
  private assertMapping(mapping: ConversionMapping): void {
    const fieldsOf = (module: string) =>
      new Map(
        this.metadata
          .readEffectiveSync(this.context.orgId, module)
          .fields.map((field) => [field.apiName, field]),
      );
    const leads = fieldsOf("Leads");
    for (const [module, targets] of Object.entries(mapping)) {
      const fields = fieldsOf(module);
      for (const [to, from] of Object.entries(targets ?? {})) {
        if (from === null) continue;
        const target = fields.get(to);
        const source = leads.get(from);
        if (!target || target.readOnly || !source || !conversionFits(source, target))
          throw refusal(to, "This lead field does not fit.", "mappingMisfit", {
            field: target?.label ?? to,
          });
      }
    }
  }

  /** A rule that decides by a masked value would tell it to everybody it is shown to. */
  private async assertUnmasked(module: string, names: readonly string[]): Promise<void> {
    const masks = await this.masksOf?.(module);
    const masked = names.find((name) => masks?.has(name));
    if (!masked) return;
    const { fields } = this.metadata.readEffectiveSync(this.context.orgId, module);
    throw refusal("field", "The field is masked.", "ruleMasked", {
      field: fields.find(({ apiName }) => apiName === masked)?.label ?? masked,
    });
  }

  /** A masked value may only be copied to a field that is masked for the same people. */
  private async assertMaskedCopies(mapping: ConversionMapping): Promise<void> {
    const masks = await this.masksOf?.("Leads");
    if (!masks?.size) return;
    for (const [module, targets] of Object.entries(mapping)) {
      const there = await this.masksOf?.(module);
      for (const [to, from] of Object.entries(targets ?? {})) {
        const source = from === null ? undefined : masks.get(from);
        if (!source) continue;
        const target = there?.get(to);
        if (target?.profiles.every((id) => source.profiles.includes(id))) continue;
        const { fields } = this.metadata.readEffectiveSync(this.context.orgId, module);
        throw refusal(to, "The lead field is masked.", "mappingMasked", {
          field: fields.find(({ apiName }) => apiName === to)?.label ?? to,
        });
      }
    }
  }

  /** Every module that a field or a column of its rows points to. */
  private assertTargets(
    module: string,
    field: Pick<Partial<CustomizationField>, "lookup" | "subform" | "rollup"> | undefined,
  ): void {
    for (const one of [field, ...(field?.subform?.columns ?? [])])
      if (one?.lookup?.module) this.assertTarget(module, one.lookup.module);
    // Sums are the same for everybody who opens the module that shows them.
    const summed = field?.rollup?.module;
    if (summed && summed !== module && this.snapshot?.teamModules?.has(summed))
      throw refusal("rollup", "The source is a team module.", "lookupTeamModule");
  }

  private assertTarget(module: string, target: string): void {
    const { snapshot } = this;
    if (
      !this.metadata.organizationHas(this.context.orgId, target) ||
      (snapshot && isClosedTeamModule(snapshot, target))
    )
      throw refusal("lookup", "The organization has no such module.", "lookupTarget");
    // Everybody who opens the pointing module would meet records of the few.
    if (snapshot?.teamModules?.has(target) && !snapshot.teamModules.has(module))
      throw refusal("lookup", "The target is a team module.", "lookupTeamModule");
  }

  private guardNames(
    module: string,
    labels: { singularLabel?: string | undefined; pluralLabel?: string | undefined },
  ): void {
    const { orgId } = this.context;
    const current = this.metadata.moduleNames(orgId);
    if (this.assertNamesFree) {
      const own = this.metadata.readEffectiveSync(orgId, module);
      this.assertNamesFree(module, {
        singular: labels.singularLabel ?? own.singularLabel,
        plural: labels.pluralLabel ?? own.pluralLabel,
      });
      return;
    }
    const same = (one: string | undefined, other: string | undefined) =>
      one !== undefined && other !== undefined && foldCase(one) === foldCase(other);
    for (const [other, names] of current)
      if (
        other !== module &&
        (same(labels.singularLabel, names.singularLabel) ||
          same(labels.pluralLabel, names.pluralLabel))
      )
        throw refusal("customization", `${other} has this name.`, "moduleNameTaken");
  }

  async execute(
    module: string,
    input: unknown,
    allowed: readonly CustomizationCommand["type"][],
  ): Promise<{
    revision: string;
    savedLayout?: LayoutSaveResult;
    addedFields?: readonly string[];
  }> {
    this.assertAllowed(module);
    const { command, expectedRevision } = parseRequest(input);
    if (!allowed.includes(command.type)) invalid("Command is not supported by this route.");
    const current = await this.metadata.readEffective(this.context.orgId, module);
    if (expectedRevision !== schemaRevision(current))
      throw new SchemaStaleError(schemaRevision(current));
    if (module === "Attachments" && "ruleId" in command) invalid("Files have no rules.");
    const stamp = { by: this.context.userId, at: this.now().toISOString() };
    if (command.type === "field.rename") {
      // A sandbox keeps production's masking rules, which still name the field there.
      if (this.context.sandboxOf)
        throw new ConflictError(
          errorText("sandboxOnly", "This cannot be done inside a sandbox. Go back to production."),
        );
      const { orgId, userId: actorId } = this.context;
      const hiddenModules =
        this.context.role === "admin" || !this.snapshot
          ? []
          : [...(this.snapshot.teamModules?.keys() ?? [])].filter(
              (name) => !this.mayCustomize(name),
            );
      try {
        const next = await this.metadata.renameField(
          orgId,
          module,
          current.revision,
          command.fieldId,
          command.apiName,
          hiddenModules,
          {
            actorId,
            operation: command.type,
            targetIds: [command.fieldId],
            timestamp: stamp.at,
          },
        );
        return { revision: schemaRevision(next) };
      } catch (error) {
        if (error instanceof CustomizationConflictError)
          throw new SchemaStaleError(this.metadata.revision(orgId, module));
        throw error;
      }
    }
    const patch: CustomizationPatch = {};
    let guard: (() => void) | undefined;
    const targetIds: string[] = [];
    let addedFields: readonly string[] | undefined;
    const setLayout = (layout: LayoutDefinition) => {
      if (module === "Attachments" || layout.id !== current.layouts[0]?.id || !layout.isDefault)
        invalid("Only the existing default layout can be changed.");
      patch.layouts = [layout];
      targetIds.push(layout.id);
    };
    if (command.type === "layout.save") {
      setLayout(command.layout);
      const retired = this.metadata.retiredFields(this.context.orgId, module);
      const restoring = new Set(command.restore);
      const beforeEdits = restoring.size
        ? {
            ...current,
            fields: [...current.fields, ...retired.filter(({ id }) => restoring.has(id))],
          }
        : current;
      return saveLayoutDraft({
        command,
        current,
        retired,
        actorId: this.context.userId,
        timestamp: stamp.at,
        plan: (field) => this.planField(module, beforeEdits, field, true),
        publish: (patch, audit, guard, sets) =>
          this.publish(module, current, patch, audit, guard, sets),
        createSet: command.patch.some(({ setName }) => setName)
          ? await this.fieldSetBuilder?.(module)
          : undefined,
        assertSetCapacity: (changes) => this.assertSetCapacity(changes),
      });
    }
    if ("layout" in command && command.layout) setLayout(command.layout);
    switch (command.type) {
      case "fields.create": {
        const plans: Awaited<ReturnType<typeof this.planField>>[] = [];
        const ids = new Map<string, string>();
        const joining = new Map<string, number>();
        for (const { field, renumber } of command.fields) {
          if (ids.has(field.apiName)) invalid("Give each new field a different API name.");
          const planned = await this.planField(
            module,
            current,
            { type: "field.create", field, renumber },
            true,
          );
          plans.push(planned);
          ids.set(field.apiName, planned.id);
          if (field.globalSet)
            joining.set(field.globalSet, (joining.get(field.globalSet) ?? 0) + 1);
        }
        patch.addFields = plans.flatMap(({ patch }) => patch.addFields ?? []);
        const numbered = plans.flatMap(({ patch }) => patch.renumber ?? []);
        if (numbered[0])
          patch.renumber = {
            ...numbered[0],
            fieldIds: numbered.flatMap(({ fieldIds }) => fieldIds),
          };
        guard = () => {
          this.assertSetCapacity([...joining].map(([id, count]) => [id, count, "globalSet"]));
          for (const planned of plans) planned.guard?.();
        };
        // Layouts refer to new fields by API name until their identities are generated here.
        patch.layouts = [remapLayout(command.layout, ids)];
        addedFields = [...ids.values()];
        targetIds.push(...addedFields);
        break;
      }
      case "field.create":
      case "field.patch":
      case "field.retire":
      case "field.restore": {
        const planned = await this.planField(module, current, command);
        Object.assign(patch, planned.patch);
        guard = planned.guard;
        if (command.type === "field.create") {
          const shown = current.layouts[0];
          if (command.placed && !command.layout && shown)
            setLayout(withFieldPlaced(shown, command.field.apiName));
          if (patch.layouts)
            patch.layouts = patch.layouts.map((layout) =>
              remapLayout(layout, new Map([[command.field.apiName, planned.id]])),
            );
        }
        const layout = planned.patch.layouts?.[0];
        if (layout) setLayout(layout);
        targetIds.push(planned.id);
        break;
      }
      case "module.patch": {
        const { defaultLayoutId, ...labels } = command.properties;
        if (defaultLayoutId !== undefined && defaultLayoutId !== current.layouts[0]?.id)
          invalid("Unknown default layout.");
        guard = () => this.guardNames(module, labels);
        patch.moduleProperties = labels;
        targetIds.push(module);
        break;
      }
      case "layout.patch":
        break;
      case "relatedList.columns": {
        const { module: listed } = command;
        guard = () => {
          const { key, legacy, fields } = this.relatedListFields(
            module,
            command,
            current.relatedListColumns,
          );
          patch.relatedListColumns = { [key]: { module: listed, fields } };
          // An order by a column that is no longer there could be neither seen nor changed; that of
          // a deleted field would come back with the field, without its column.
          const sorts = Object.entries(current.relatedListSorts ?? {});
          const kept = sorts.filter(
            ([id, sort]) =>
              (id !== key && id !== legacy) ||
              sort.module !== listed ||
              fields.includes(sort.field),
          );
          if (kept.length < sorts.length) patch.relatedListSorts = Object.fromEntries(kept);
        };
        break;
      }
      case "relatedList.sort": {
        const { listId, module: listed, sort } = command;
        guard = () => {
          const { key, linked, source, hidden, fieldsOf } = this.relatedList(
            module,
            listId,
            listed,
          );
          const { [key]: _, ...others }: Record<string, RelatedListSort> =
            current.relatedListSorts ?? {};
          if (linked?.legacy) delete others[linked.legacy];
          if (sort) {
            const readable = (name: string) =>
              name === listed
                ? source.fields.filter(({ apiName }) => !hidden?.has(apiName))
                : fieldsOf(name);
            if (!sortedField(listed, sort.field, readable))
              invalid("Choose an active field that the list can be sorted by.");
          }
          patch.relatedListSorts = sort
            ? { ...others, [key]: { module: listed, ...sort } }
            : others;
        };
        break;
      }
      case "businessCard.save": {
        const { card } = command;
        if (module === "Attachments" || card.layoutId !== current.layouts[0]?.id)
          invalid("Only the existing default layout can be changed.");
        const fields = new Map(current.fields.map((field) => [field.id, field]));
        if (card.fields.some((fieldId) => !fitsBusinessCard(fields.get(fieldId))))
          invalid("The card can show only fields that the record page shows.");
        patch.businessCard = card;
        targetIds.push(card.layoutId);
        break;
      }
      case "conversion.patch":
        if (module !== "Leads") invalid("Only leads are converted.");
        this.assertMapping(command.mapping);
        await this.assertMaskedCopies(command.mapping);
        patch.conversionMapping = command.mapping;
        targetIds.push(module);
        break;
      case "validationRule.save": {
        await this.assertUnmasked(module, ruleFields(command.rule));
        const saved = saveRule(current.validationRules, command.ruleId, command.rule, stamp);
        patch.validationRules = saved.rules;
        targetIds.push(saved.id, command.rule.field);
        break;
      }
      case "validationRule.activate":
      case "validationRule.delete": {
        const { ruleId } = command;
        const { field } = existingRule(current.validationRules, ruleId);
        patch.validationRules =
          command.type === "validationRule.delete"
            ? current.validationRules.filter((rule) => rule.id !== ruleId)
            : current.validationRules.map((rule) =>
                rule.id === ruleId ? { ...rule, active: command.active, ...modified(stamp) } : rule,
              );
        targetIds.push(ruleId, field);
        break;
      }
      case "layoutRule.save": {
        await this.assertUnmasked(module, [
          command.rule.primaryField,
          ...command.rule.conditions.flatMap(({ criteria }) => criteriaFields(criteria)),
        ]);
        const saved = saveRule(current.layoutRules, command.ruleId, command.rule, stamp);
        patch.layoutRules = saved.rules;
        targetIds.push(saved.id, command.rule.primaryField);
        break;
      }
      case "layoutRule.activate":
      case "layoutRule.delete": {
        const { ruleId } = command;
        const { primaryField } = existingRule(current.layoutRules, ruleId);
        patch.layoutRules =
          command.type === "layoutRule.delete"
            ? current.layoutRules.filter((rule) => rule.id !== ruleId)
            : current.layoutRules.map((rule) =>
                rule.id === ruleId ? { ...rule, active: command.active, ...modified(stamp) } : rule,
              );
        targetIds.push(ruleId, primaryField);
        break;
      }
      case "fieldDependency.save": {
        assertDependencyValues(current, command.rule);
        const values = Object.fromEntries(
          Object.entries(command.rule.values).filter(([, children]) => children.length),
        );
        const rule = { ...command.rule, values };
        const saved = saveRule(current.fieldDependencies, command.ruleId, rule, stamp);
        patch.fieldDependencies = saved.rules;
        targetIds.push(saved.id, rule.parent, rule.child);
        break;
      }
      case "fieldDependency.delete": {
        const { parent, child } = existingRule(current.fieldDependencies, command.ruleId);
        patch.fieldDependencies = current.fieldDependencies.filter(
          (rule) => rule.id !== command.ruleId,
        );
        targetIds.push(command.ruleId, parent, child);
        break;
      }
    }
    const next = await this.publish(
      module,
      current,
      patch,
      {
        actorId: this.context.userId,
        operation: command.type,
        targetIds,
        timestamp: stamp.at,
      },
      guard,
    );
    return { revision: schemaRevision(next) };
  }

  /** A list on the pages of `parent`, as far as the person who sets it up may know it. */
  private relatedList(parent: string, listId: string, module: string) {
    const { orgId } = this.context;
    const fieldsOf = (name: string) =>
      this.metadata.organizationHas(orgId, name)
        ? this.metadata.readEffectiveSync(orgId, name).fields
        : undefined;
    const historyOf = (name: string) => {
      if (name === "DealHistory") return stageHistoryDetails(fieldsOf("Deals") ?? []);
      const found = historyDefinitions(this.metadata.customizations(orgId)).get(name);
      return found && historyBundle(found, fieldsOf(found.parent) ?? []);
    };
    const access =
      this.snapshot &&
      createRecordAccessChecker(
        this.snapshot,
        undefined,
        concealedFields(fieldsOf),
        undefined,
        undefined,
        undefined,
        undefined,
        addressFieldsOf(fieldsOf),
        (name) => {
          const history = historyOf(name);
          return (
            history && {
              parent: history.parent,
              value: history.value,
              sources: history.sources,
              madeOf: () => workedOutOf(history, fieldsOf).madeOf,
            }
          );
        },
      );
    const history = module === "DealHistory" ? undefined : historyOf(module);
    const kept =
      history?.parent === parent && history.enabled && !history.retired ? history : undefined;
    if (
      !(kept || this.metadata.organizationHas(orgId, module)) ||
      (access && !access.canView(module))
    )
      invalid("Unknown related list.");
    const source = kept?.bundle.metadata ?? this.metadata.readEffectiveSync(orgId, module);
    const hidden = access?.hiddenFields(module);
    const linked = listId.startsWith("linked-")
      ? linkedRelatedColumnKeys(parent, module, source.fields).find(
          ({ key, legacy, field }) => (key === listId || legacy === listId) && !hidden?.has(field),
        )
      : undefined;
    // A relation makes a list, whichever module it is; there is no table of lists to be in.
    const leading = source.fields.filter(
      (field) =>
        (field.dataType === "lookup" || field.dataType === "multi_module_lookup") &&
        lookupTargetModules(field).includes(parent) &&
        !hidden?.has(field.apiName),
    );
    const known = isLookupRelatedListKey(listId)
      ? linked !== undefined ||
        leading.some((field) => lookupRelatedListId(module, field.apiName) === listId)
      : leading.length > 0 ||
        linkRelation(parent, module) !== undefined ||
        lineItemLookups(source.fields).some(
          (field) =>
            lookupTargetModules(field).includes(parent) &&
            !hidden?.has(field.apiName.split(".")[0] ?? ""),
        );
    if (!known) invalid("Unknown related list.");
    const name = kept ? undefined : this.relatedListCatalog?.nameField(module);
    const absent = access?.absentFields(module);
    const readableFieldsOf = (other: string) => {
      const concealed = access?.hiddenFields(other);
      return access && !access.canView(other)
        ? undefined
        : fieldsOf(other)?.filter(({ apiName }) => !concealed?.has(apiName));
    };
    return {
      ...{ key: linked?.key ?? listId, linked, name, source, hidden, absent },
      fieldsOf: readableFieldsOf,
    };
  }

  private relatedListFields(
    parent: string,
    { listId, module, fields }: Extract<CustomizationCommand, { type: "relatedList.columns" }>,
    saved: EffectiveModuleDefinition["relatedListColumns"],
  ) {
    const { key, linked, name, source, absent } = this.relatedList(parent, listId, module);
    const previous = saved?.[key] ?? (linked?.legacy ? saved?.[linked.legacy] : undefined);
    const active = new Set(source.fields.map((field) => field.apiName));
    if (
      !name ||
      fields[0] !== name ||
      fields.some((field) => !active.has(field) || absent?.has(field))
    )
      invalid("Choose active related list fields with the name field first.");
    // A person who can set up the page may still be unable to see some saved columns.
    const selected = [...fields];
    if (previous?.module === module)
      previous.fields.forEach((field, index) => {
        if (active.has(field) && absent?.has(field)) selected.splice(Math.max(1, index), 0, field);
      });
    if (selected.length > RELATED_LIST_COLUMN_LIMIT) invalid("Too many related list columns.");
    return { key, legacy: linked?.legacy, fields: selected };
  }

  private assertSetCapacity(changes: readonly (readonly [string, number, string])[]) {
    if (!changes.length) return;
    const counts = this.metadata.fieldsOnSets(this.context.orgId);
    for (const [id, count, fieldId] of changes)
      if (count > 0 && (counts.get(id)?.length ?? 0) + count > MAX_SET_FIELDS)
        throw refusal(fieldId, "Too many fields.", "globalSetFieldLimit", {
          max: String(MAX_SET_FIELDS),
        });
  }

  private async planField(
    module: string,
    current: EffectiveModuleDefinition,
    command: FieldCommand,
    inBatch = false,
  ) {
    if (
      "fieldId" in command &&
      isSystemFieldId(command.fieldId) &&
      !(
        command.type === "field.patch" &&
        Object.keys(command.properties).every((name) => ["label", "tooltip"].includes(name))
      )
    )
      throw refusal("customization", "The server keeps this field.", "fieldProtected");
    const patch: CustomizationPatch = {};
    let guard: (() => void) | undefined;
    const shown = !inBatch && !command.layout ? current.layouts[0] : undefined;
    const id = "fieldId" in command ? command.fieldId : randomUUID();
    const renumber = (fieldId: string) => {
      const { orgTimeZone, timeZone = DEFAULT_ORGANIZATION_TIME_ZONE } = this.context;
      patch.renumber = { fieldIds: [fieldId], timeZone: orgTimeZone ?? timeZone };
    };
    switch (command.type) {
      case "field.create": {
        if (isReservedFieldName(command.field.apiName))
          throw refusal("fields", "The server uses this API name.", "fieldNameReserved");
        guard = () => this.assertTargets(module, command.field);
        const { globalSet } = command.field;
        if (globalSet) {
          const set = this.joinSet(globalSet, command.field, command.field, !inBatch);
          this.assertSetDefault(
            [...(command.field.picklist ?? []), ...setOptions(set)],
            command.field.defaultValue,
          );
        }
        patch.addFields = [
          {
            ...command.field,
            ...(isAddress(command.field)
              ? { apiName: command.field.apiName.slice(0, MAX_ADDRESS_API_NAME) }
              : {}),
            ...(command.field.subform ? { subform: withRemoved(command.field.subform) } : {}),
            id,
            lifecycle: "active",
          },
        ];
        if (command.renumber) renumber(id);
        break;
      }
      case "field.patch": {
        if (!Object.keys(command.properties).length && !command.renumber)
          invalid("No field properties were changed.");
        // No form asks for a value the system gives, and every new record would be refused.
        const field = current.fields.find(({ id }) => id === command.fieldId);
        if (command.properties.required && field && !field.required && !field.views.create)
          throw refusal("customization", "The system gives this value.", "fieldProtected");
        if (module === "Deals" && command.fieldId === STAGE_FIELD_ID && command.properties.picklist)
          throw refusal("picklist", "Stages carry a probability.", "stagesOwnPage");
        guard = () => this.assertTargets(module, command.properties);
        Object.assign(
          patch,
          await this.withSet(
            module,
            current,
            command,
            withRemovedColumns(current, command),
            !inBatch,
          ),
        );
        if (command.renumber) renumber(command.fieldId);
        break;
      }
      case "field.retire": {
        const uses = await this.fieldUses(module, command.fieldId);
        if (uses.length)
          throw usedRefusal(
            current.fields.find(({ id }) => id === command.fieldId)?.apiName ?? "field",
            "fieldInUse",
            uses,
          );
        const field = current.fields.find(({ id }) => id === command.fieldId);
        if (shown && field && isAddress(field))
          patch.layouts = [withFieldRemoved(shown, command.fieldId)];
        patch.retireFields = [command.fieldId];
        break;
      }
      case "field.restore": {
        const retired = this.metadata
          .retiredFields(this.context.orgId, module)
          .find((field) => field.id === command.fieldId);
        if (shown && retired && isAddress(retired))
          patch.layouts = [withFieldPlaced(shown, command.fieldId)];
        patch.restoreFields = [command.fieldId];
        guard = () => {
          // The module the field pointed to may have been deleted in the meantime.
          this.assertTargets(
            module,
            this.metadata
              .retiredFields(this.context.orgId, module)
              .find((field) => field.id === command.fieldId),
          );
        };
        break;
      }
    }
    return { patch, guard, id };
  }

  private async publish(
    module: string,
    current: EffectiveModuleDefinition,
    patch: CustomizationPatch,
    audit: Parameters<InMemoryCustomizationAdapter["applyPatch"]>[4],
    guard?: () => void,
    sets?: readonly FieldSetPublication[],
  ) {
    let checkSectionNames: (() => void) | undefined;
    const layout = patch.layouts?.[0];
    if (layout) {
      const prior = new Map(
        current.layouts[0]?.sections.map(({ id, label }) => [id, label.trim()]),
      );
      const changed = layout.sections.filter(({ id, label }) => prior.get(id) !== label.trim());
      if (changed.length) {
        const keys = (await this.sectionNameKeys?.(module)) ?? [
          (name: string) => name.toLowerCase(),
        ];
        for (const key of keys) {
          const counts = new Map<string, number>();
          for (const { label } of layout.sections) {
            const name = key(label.trim());
            counts.set(name, (counts.get(name) ?? 0) + 1);
          }
          const duplicate = changed.find(({ label }) => (counts.get(key(label.trim())) ?? 0) > 1);
          if (!duplicate) continue;
          checkSectionNames = () => {
            throw refusal(
              duplicate.id,
              "This section already exists. Use section.",
              "sectionNameTaken",
            );
          };
          break;
        }
      }
    }
    return this.metadata
      .applyPatch(
        this.context.orgId,
        module,
        current.revision,
        patch,
        audit,
        guard,
        sets,
        checkSectionNames,
      )
      .catch((error: unknown) => {
        if (error instanceof CustomizationConflictError)
          throw new SchemaStaleError(this.metadata.revision(this.context.orgId, module));
        throw error;
      });
  }
}

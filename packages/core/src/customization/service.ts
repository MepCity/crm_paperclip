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
import { isAddress, MAX_ADDRESS_API_NAME } from "../records/address-fields";
import type { PicklistOption } from "../records/contract";
import { conversionFits } from "../records/conversion-fit";
import { isSystemFieldId } from "../records/currencies";
import { parentChoices } from "../records/field-dependencies";
import type { ModuleNamePair } from "../records/made-modules";
import { STAGE_FIELD_ID } from "../records/pipelines";
import { isReservedFieldName } from "../records/reserved-names";
import type { SubformFormat } from "../records/subform";
import { criteriaFields, ruleFields } from "../records/validation-rules";
import type { OrgContext } from "../tenancy/types";
import { foldCase } from "../text";
import { type CustomizationCommand, customizationRequestSchema } from "./commands";
import { schemaRevision } from "./coordinator";
import { fitsBusinessCard } from "./field-types";
import {
  canUseSet,
  joinedValues,
  MAX_SET_FIELDS,
  noneOf,
  replacedDefault,
  setOptions,
  withoutNone,
} from "./global-sets";
import { withFieldPlaced, withFieldRemoved } from "./layout-placement";
import { CustomizationConflictError, type InMemoryCustomizationAdapter } from "./memory";
import { refusal, refusalText, usedRefusal } from "./refusals";
import { invalid } from "./resolver";
import { parse } from "./schema";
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
    if (!this.enabled || !this.metadata.coordinated || !this.mayCustomize(module))
      throw new ForbiddenError();
  }

  capabilities(module: string) {
    const allowed = this.enabled && this.metadata.coordinated && this.mayCustomize(module);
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
    adding = 1,
  ) {
    const { orgId } = this.context;
    const set = this.metadata.globalSets(orgId)?.get(id);
    if (!set) throw refusal("globalSet", "Unknown global set.", "globalSetMissing");
    if (!canUseSet(field)) throw refusal("globalSet", "Unusable field.", "globalSetField");
    if (withoutNone(given.picklist).length)
      throw refusal("picklist", "The set has the values.", "globalSetOwnsValues");
    if ((this.metadata.fieldsOnSets(orgId).get(id)?.length ?? 0) + adding > MAX_SET_FIELDS)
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
    const set = this.joinSet(target, field, properties);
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
  ): Promise<{ revision: string; addedFields?: readonly string[] }> {
    this.assertAllowed(module);
    const { command, expectedRevision } = parse(customizationRequestSchema, input);
    if (!allowed.includes(command.type)) invalid("Command is not supported by this route.");
    const current = await this.metadata.readEffective(this.context.orgId, module);
    if (expectedRevision !== schemaRevision(current))
      throw new SchemaStaleError(schemaRevision(current));
    if (module === "Attachments" && "ruleId" in command) invalid("Files have no rules.");
    if (
      "fieldId" in command &&
      isSystemFieldId(command.fieldId) &&
      !(
        command.type === "field.patch" &&
        Object.keys(command.properties).every((name) => ["label", "tooltip"].includes(name))
      )
    )
      throw refusal("customization", "The server keeps this field.", "fieldProtected");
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
    const renumber = (...fieldIds: string[]) => {
      const { orgTimeZone, timeZone = DEFAULT_ORGANIZATION_TIME_ZONE } = this.context;
      patch.renumber = { fieldIds, timeZone: orgTimeZone ?? timeZone };
    };
    if ("layout" in command && command.layout) setLayout(command.layout);
    switch (command.type) {
      case "field.create":
      case "fields.create": {
        const entries = command.type === "field.create" ? [command] : command.fields;
        const shown = current.layouts[0];
        if (command.type === "field.create" && command.placed && !command.layout && shown)
          setLayout(withFieldPlaced(shown, command.field.apiName));
        const ids = new Map<string, string>();
        const numbered: string[] = [];
        const counts = new Map<string, number>();
        for (const { field } of entries)
          if (field.globalSet) counts.set(field.globalSet, (counts.get(field.globalSet) ?? 0) + 1);
        patch.addFields = entries.map(({ field, renumber: assignNumbers }) => {
          if (isReservedFieldName(field.apiName))
            throw refusal("fields", "The server uses this API name.", "fieldNameReserved");
          if (ids.has(field.apiName)) invalid("Give each new field a different API name.");
          const id = randomUUID();
          ids.set(field.apiName, id);
          if (assignNumbers) numbered.push(id);
          return {
            ...field,
            apiName: isAddress(field)
              ? field.apiName.slice(0, MAX_ADDRESS_API_NAME)
              : field.apiName,
            ...(field.subform ? { subform: withRemoved(field.subform) } : {}),
            id,
            lifecycle: "active",
          };
        });
        guard = () => {
          for (const { field } of entries) {
            this.assertTargets(module, field);
            if (field.globalSet) {
              const set = this.joinSet(field.globalSet, field, field, counts.get(field.globalSet));
              this.assertSetDefault(
                [...(field.picklist ?? []), ...setOptions(set)],
                field.defaultValue,
              );
            }
          }
        };
        // Layouts refer to new fields by API name until their identities are generated here.
        const identity = (value: string) => ids.get(value) ?? value;
        if (patch.layouts)
          patch.layouts = patch.layouts.map((layout) => ({
            ...layout,
            sections: layout.sections.map((section) => ({
              ...section,
              fields: section.fields.map(identity),
              columns: section.columns.map((column) => column.map(identity)),
            })),
          }));
        if (numbered.length) renumber(...numbered);
        if (command.type === "fields.create") addedFields = [...ids.values()];
        targetIds.push(...ids.values());
        break;
      }
      case "field.patch": {
        // No form asks for a value the system gives, and every new record would be refused.
        const field = current.fields.find(({ id }) => id === command.fieldId);
        if (command.properties.required && field && !field.required && !field.views.create)
          throw refusal("customization", "The system gives this value.", "fieldProtected");
        if (module === "Deals" && command.fieldId === STAGE_FIELD_ID && command.properties.picklist)
          throw refusal("picklist", "Stages carry a probability.", "stagesOwnPage");
        guard = () => this.assertTargets(module, command.properties);
        Object.assign(
          patch,
          await this.withSet(module, current, command, withRemovedColumns(current, command)),
        );
        if (command.renumber) renumber(command.fieldId);
        targetIds.push(command.fieldId);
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
        if (field && isAddress(field) && !command.layout && current.layouts[0])
          setLayout(withFieldRemoved(current.layouts[0], field.id));
        patch.retireFields = [command.fieldId];
        targetIds.push(command.fieldId);
        break;
      }
      case "field.restore": {
        const retired = this.metadata
          .retiredFields(this.context.orgId, module)
          .find(({ id }) => id === command.fieldId);
        if (retired && isAddress(retired) && !command.layout && current.layouts[0])
          setLayout(withFieldPlaced(current.layouts[0], retired.id));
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
        targetIds.push(command.fieldId);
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
    // The adapter compares the revision again in the commit that publishes the patch.
    const audit = {
      actorId: this.context.userId,
      operation: command.type,
      targetIds,
      timestamp: stamp.at,
    };
    const next = await this.metadata
      .applyPatch(this.context.orgId, module, current.revision, patch, audit, guard)
      .catch((error: unknown) => {
        if (error instanceof CustomizationConflictError)
          throw new SchemaStaleError(this.metadata.revision(this.context.orgId, module));
        throw error;
      });
    return { revision: schemaRevision(next), ...(addedFields ? { addedFields } : {}) };
  }
}

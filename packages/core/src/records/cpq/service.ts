import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { AccessLoader } from "../../access-gate";
import type { RuleCriteria } from "../../automation/pattern";
import { criteriaProblem } from "../../automation/validate";
import {
  ConflictError,
  type ErrorText,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import { foldCase } from "../../text";
import type { FieldDefinition } from "../contract";
import { Decimal } from "../decimal";
import { fixtureSchemaCoordinator } from "../fixture/metadata-projection";
import { openRecordStore, readyStore } from "../fixture/open-store";
import type { FixtureStore } from "../fixture/store";
import { LINE_ITEM_DECIMALS } from "../line-items";
import { activeRules, inOrder } from "./apply";
import {
  CPQ_LIMITS,
  type CpqKind,
  type CpqRule,
  documentCriteriaFields,
  type GuidedFlowInput,
  guidedFields,
  guidedFlowSchema,
  lineCriteriaFields,
  type PriceRuleInput,
  type ProductQuantity,
  type ProductRule,
  type ProductRuleInput,
  priceRuleSchema,
  productRuleSchema,
} from "./model";
import { rangeProblems } from "./pricing";
import { requirementCircle } from "./products";

type Problems = Record<string, ErrorText[]>;
export type CpqAction = "view" | "create" | "edit" | "delete";

const TEXTS = {
  cpqName: "Enter a name of at most 100 characters.",
  cpqNameTaken: "Another rule already has this name.",
  cpqDescription: "Enter at most 1000 characters.",
  cpqCriteria: "Complete the conditions.",
  cpqProducts: "Choose between 1 and 5 products.",
  cpqProductGone: "This product no longer exists.",
  cpqProductTwice: "Choose every product only once.",
  cpqAnyProduct: "A volume price needs named products.",
  cpqValue: "Enter a number of at least 0 with at most 9 decimals.",
  cpqPercent: "Enter a percentage from 0 to 100.",
  cpqMarkup: "Enter a percentage from 0 to 1000.",
  cpqRangeWhole: "Enter a whole number of at least 1.",
  cpqRangeOrder: "The end of a range cannot be before its beginning.",
  cpqRangeOverlap: "Ranges cannot overlap.",
  cpqRanges: "Add between 1 and 50 ranges.",
  cpqQuantity: "Enter a number above 0 with at most 9 decimals.",
  cpqFormulaAny: "A formula needs named products.",
  cpqContradiction: "A product cannot be excluded and added by the same rule.",
  cpqCircle: "These products would require each other for ever: {products}.",
  cpqLimits: "The smallest number of units cannot be above the largest.",
  cpqNoAction: "Choose at least one thing the rule does.",
  cpqCompanions: "Choose at most 50 products.",
  cpqQuestions: "Add between 1 and 10 questions.",
  cpqQuestionTitle: "Enter a title of at most 100 characters.",
  cpqQuestionText: "Enter a question of at most 250 characters.",
  cpqInputs: "Choose at least one field for every question and at most 18 for all of them.",
  cpqInputField: "Choose a field that can be asked about.",
  cpqInputTwice: "Ask about every field only once in a question.",
  cpqFixed: "The module and the type of a rule cannot be changed.",
  cpqLimit: "An organization can have at most 500 rules of a kind.",
  cpqMissing: "This rule no longer exists.",
  cpqStale: "Somebody else changed this rule. Reload the page.",
  invalidChange: "This change is not possible.",
} as const;
type TextKey = keyof typeof TEXTS;
const text = (key: TextKey, params?: Record<string, string>) =>
  errorText(
    key,
    Object.entries(params ?? {}).reduce(
      (filled, [name, value]) => filled.replace(`{${name}}`, value),
      TEXTS[key] as string,
    ),
    params,
  );

function schemaProblems(issues: readonly z.core.$ZodIssue[]): Problems {
  const problems: Problems = {};
  for (const issue of issues) {
    const path = issue.path.map(String);
    const at = path.indexOf("criteria");
    const last = path.at(-1);
    const key: TextKey =
      at >= 0
        ? "cpqCriteria"
        : last === "name"
          ? "cpqName"
          : last === "description"
            ? "cpqDescription"
            : last === "questions"
              ? "cpqQuestions"
              : last === "title"
                ? "cpqQuestionTitle"
                : last === "text"
                  ? "cpqQuestionText"
                  : last === "inputs"
                    ? "cpqInputs"
                    : path.at(-3) === "inputs"
                      ? "cpqInputField"
                      : last === "products"
                        ? "cpqProducts"
                        : last === "required" || last === "suggested" || last === "excluded"
                          ? "cpqCompanions"
                          : last === "ranges"
                            ? "cpqRanges"
                            : last === "value"
                              ? path.includes("quantity")
                                ? "cpqQuantity"
                                : "cpqValue"
                              : last === "multiplier" ||
                                  last === "Quantity" ||
                                  last === "min" ||
                                  last === "max"
                                ? "cpqQuantity"
                                : last === "from" || last === "to"
                                  ? "cpqRangeWhole"
                                  : "invalidChange";
    problems[(at >= 0 ? path.slice(0, at + 1) : path).join(".") || "rule"] = [text(key)];
  }
  return problems;
}

/** What a rule is checked against. */
interface Known {
  document: ReadonlyMap<string, FieldDefinition>;
  line: ReadonlyMap<string, FieldDefinition>;
  product: (id: string) => boolean;
  productName: (id: string) => string;
  /** The fields a question may ask about. */
  guided: (module: "Products" | "Vendors") => ReadonlySet<string>;
  /** The switched-on product rules of the same module, without the checked one. */
  productRules: () => readonly ProductRule[];
}
const byName = (fields: readonly FieldDefinition[]) =>
  new Map(fields.map((field) => [field.apiName, field]));

function checker() {
  const problems: Problems = {};
  const add = (path: string, key: TextKey) => {
    problems[path] ??= [text(key)];
  };
  return {
    problems,
    add,
    criteria(
      path: string,
      criteria: RuleCriteria | null,
      fields: ReadonlyMap<string, FieldDefinition>,
    ) {
      if (
        criteria &&
        (criteria.rows.some(({ field }) => !fields.has(field)) || criteriaProblem(criteria, fields))
      )
        add(path, "cpqCriteria");
    },
  };
}

/** A list price may be above the unit price; a discount never takes more than all of it. */
const MOST_PERCENT = { List_Price: 1000, Discount: 100 } as const;

function checkPriceRule(rule: PriceRuleInput, known: Known): Problems {
  const { problems, add, criteria } = checker();
  criteria("criteria", rule.criteria, known.document);
  const seen = new Set<string | null>();
  rule.products.forEach(({ productId, criteria: own, price }, index) => {
    const at = `products.${index}`;
    if (seen.has(productId)) add(`${at}.productId`, "cpqProductTwice");
    seen.add(productId);
    if (productId === null) {
      if (rule.type === "volume") add(`${at}.productId`, "cpqAnyProduct");
      // Behind "any product" another one would never be asked.
      if (rule.products.length > 1) add("products", "invalidChange");
    } else if (!known.product(productId)) add(`${at}.productId`, "cpqProductGone");
    criteria(`${at}.criteria`, own, known.line);
    if (price.kind !== rule.type) add(`${at}.price`, "invalidChange");
    const value = (path: string, amount: number) => {
      if (amount < 0 || Decimal.of(amount).round(LINE_ITEM_DECIMALS) !== amount)
        add(path, "cpqValue");
      else if (price.base === "rate" && amount > MOST_PERCENT[rule.field])
        add(path, rule.field === "Discount" ? "cpqPercent" : "cpqMarkup");
    };
    if (price.kind === "direct") {
      value(`${at}.price.value`, price.value);
      return;
    }
    price.ranges.forEach((range, row) => {
      value(`${at}.price.ranges.${row}.value`, range.value);
    });
    for (const [where, problem] of rangeProblems(price.ranges))
      add(
        `${at}.price.ranges.${where}`,
        problem === "whole"
          ? "cpqRangeWhole"
          : problem === "order"
            ? "cpqRangeOrder"
            : "cpqRangeOverlap",
      );
  });
  return problems;
}

const CIRCLE = " → ";
/** Refuses products that would bring each other for ever. */
function circleOf(
  rule: Pick<ProductRule, "products" | "required">,
  known: Pick<Known, "productName" | "productRules">,
): ErrorText | null {
  const circle = requirementCircle([...known.productRules(), rule]);
  if (!circle) return null;
  const products = [...circle, circle[0] as string].map(known.productName).join(CIRCLE);
  return text("cpqCircle", { products });
}

function checkProductRule(rule: ProductRuleInput, known: Known): Problems {
  const { problems, add, criteria } = checker();
  criteria("criteria", rule.criteria, known.document);
  const own = new Set<string | null>();
  rule.products.forEach(({ productId, criteria: condition }, index) => {
    const at = `products.${index}`;
    if (own.has(productId)) add(`${at}.productId`, "cpqProductTwice");
    own.add(productId);
    if (productId === null) {
      if (rule.products.length > 1) add("products", "invalidChange");
    } else if (!known.product(productId)) add(`${at}.productId`, "cpqProductGone");
    criteria(`${at}.criteria`, condition, known.line);
  });
  const positive = (path: string, value: number) => {
    if (value <= 0 || Decimal.of(value).round(LINE_ITEM_DECIMALS) !== value)
      add(path, "cpqQuantity");
  };
  const quantity = (path: string, value: ProductQuantity) => {
    if (value.kind === "absolute") return positive(`${path}.value`, value.value);
    positive(`${path}.multiplier`, value.multiplier);
    if (own.has(null)) add(path, "cpqFormulaAny");
  };
  const named = (place: string, ids: readonly string[]) => {
    const seen = new Set<string>();
    ids.forEach((productId, index) => {
      const path = `${place}.${index}.productId`;
      if (seen.has(productId)) add(path, "cpqProductTwice");
      seen.add(productId);
      if (!known.product(productId)) add(path, "cpqProductGone");
    });
  };
  for (const place of ["required", "suggested"] as const) {
    named(
      place,
      rule[place].map(({ productId }) => productId),
    );
    rule[place].forEach((one, index) => {
      quantity(`${place}.${index}.quantity`, one.quantity);
    });
  }
  named("excluded", rule.excluded);
  const brought = new Set([...rule.required, ...rule.suggested].map(({ productId }) => productId));
  rule.excluded.forEach((productId, index) => {
    if (own.has(productId) || brought.has(productId))
      add(`excluded.${index}.productId`, "cpqContradiction");
  });
  if (rule.update?.Quantity != null) positive("update.Quantity", rule.update.Quantity);
  const { min = null, max = null } = rule.limits ?? {};
  if (min !== null) positive("limits.min", min);
  if (max !== null) positive("limits.max", max);
  if (min !== null && max !== null && min > max) add("limits.max", "cpqLimits");
  const acts =
    brought.size > 0 ||
    rule.excluded.length > 0 ||
    rule.update?.Quantity != null ||
    Boolean(rule.update?.Description) ||
    min !== null ||
    max !== null;
  if (!acts) add("actions", "cpqNoAction");
  // A rule that is off is checked once somebody switches it on.
  const circle = rule.active ? circleOf(rule, known) : null;
  if (circle) problems.required = [circle];
  return problems;
}

function checkGuidedFlow({ questions }: GuidedFlowInput, known: Known): Problems {
  const { problems, add } = checker();
  const all = questions.reduce((sum, { inputs }) => sum + inputs.length, 0);
  if (all > CPQ_LIMITS.inputs) add("questions", "cpqInputs");
  questions.forEach(({ inputs }, index) => {
    const seen = new Set<string>();
    inputs.forEach(({ module, field }, at) => {
      const path = `questions.${index}.inputs.${at}`;
      if (!known.guided(module).has(field)) add(path, "cpqInputField");
      if (seen.has(`${module}.${field}`)) add(path, "cpqInputTwice");
      seen.add(`${module}.${field}`);
    });
  });
  return problems;
}

/** Each kind of rule: how it is read, what it is checked for and who may change it. */
const KINDS = {
  price: { schema: priceRuleSchema, check: checkPriceRule, feature: "priceRules" },
  product: { schema: productRuleSchema, check: checkProductRule, feature: "productRules" },
  // A flow changes how a form is filled in, like its layout, so the same people make it (a guess).
  guided: { schema: guidedFlowSchema, check: checkGuidedFlow, feature: null },
} as const;
type RuleOf<Kind extends CpqKind> = Extract<CpqRule, { kind: Kind }>;
type InputOf<Kind extends CpqKind> = z.infer<(typeof KINDS)[Kind]["schema"]>;
interface KindOf<Input> {
  schema: z.ZodType<Input>;
  check: (rule: Input, known: Known) => Problems;
}

/** Whether the profile lets this member do something with the rules of a kind. */
export async function cpqPermitted(
  context: OrgContext,
  kind: CpqKind,
  action: CpqAction,
  load?: AccessLoader,
): Promise<boolean> {
  if (context.role === "admin") return true;
  if (!load) return false;
  const { profileKind, permissions } = await load(context);
  if (profileKind === "administrator") return true;
  const { feature } = KINDS[kind];
  if (!feature) return permissions.admin.moduleCustomization;
  const rights = permissions.features[feature];
  return rights.view && rights[action];
}

/** The rules of one kind of an organization, in the order they are tried. */
export class CpqService<Kind extends CpqKind> {
  constructor(
    private readonly context: OrgContext,
    private readonly kind: Kind,
    private readonly options: { access?: AccessLoader; now?: () => Date } = {},
  ) {}

  private now = () => this.options.now?.() ?? new Date();

  private async open(action: CpqAction): Promise<FixtureStore> {
    if (!(await cpqPermitted(this.context, this.kind, action, this.options.access)))
      throw new ForbiddenError(undefined, "permission_denied");
    await openRecordStore(this.context, this.now);
    const store = readyStore(this.context, this.now);
    if (!store) throw new Error("Organization records are not open.");
    return store;
  }

  private all(store: FixtureStore): RuleOf<Kind>[] {
    return [...store.cpqRules.values()]
      .filter((rule): rule is RuleOf<Kind> => rule.kind === this.kind)
      .sort(inOrder);
  }

  private existing(store: FixtureStore, id: string): RuleOf<Kind> {
    const rule = store.cpqRules.get(id);
    if (rule?.kind !== this.kind) throw new NotFoundError(text("cpqMissing"));
    return rule as RuleOf<Kind>;
  }

  async list(): Promise<readonly RuleOf<Kind>[]> {
    return this.all(await this.open("view"));
  }

  async get(id: string): Promise<RuleOf<Kind>> {
    return this.existing(await this.open("view"), id);
  }

  /** What the products a rule names are called today; a deleted one is left out. */
  async productNames(ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const records = (await this.open("view")).modules.get("Products")?.records;
    return new Map(
      ids.flatMap((id) => {
        const product = records?.get(id);
        return product ? [[id, String(product.fields.Product_Name ?? "")] as const] : [];
      }),
    );
  }

  /** What a rule of this module may name, apart from the one with the id `own`. */
  private known(store: FixtureStore, module: string, own: string | undefined): Known {
    const { metadata } = store.schema ?? fixtureSchemaCoordinator();
    const fields = (name: string) => metadata.readEffectiveSync(this.context.orgId, name).fields;
    const products = store.modules.get("Products")?.records;
    return {
      document: byName(documentCriteriaFields(fields(module))),
      line: byName(lineCriteriaFields(fields("Products"))),
      product: (id) => products?.has(id) === true,
      productName: (id) => String(products?.get(id)?.fields.Product_Name ?? id),
      guided: (name) => new Set(guidedFields(name, fields(name)).map(({ apiName }) => apiName)),
      productRules: () =>
        activeRules(store.cpqRules, "product", module).filter(({ id }) => id !== own),
    };
  }

  private parse(store: FixtureStore, input: unknown, own: string | undefined): InputOf<Kind> {
    const { schema, check } = KINDS[this.kind] as unknown as KindOf<InputOf<Kind>>;
    const result = schema.safeParse(input);
    if (!result.success) throw new ValidationError(schemaProblems(result.error.issues));
    const problems = check(result.data, this.known(store, result.data.module, own));
    if (Object.keys(problems).length) throw new ValidationError(problems);
    return result.data;
  }

  /** Stores a new rule, or `before` with something changed. */
  private put(store: FixtureStore, value: object, before?: RuleOf<Kind>): RuleOf<Kind> {
    const stamp = this.now().toISOString();
    const rule = {
      ...before,
      ...value,
      kind: this.kind,
      id: before?.id ?? randomUUID(),
      revision: (before?.revision ?? 0) + 1,
      createdBy: before?.createdBy ?? this.context.userId,
      createdAt: before?.createdAt ?? stamp,
      updatedBy: this.context.userId,
      updatedAt: stamp,
    } as RuleOf<Kind>;
    store.cpqRules = new Map(store.cpqRules).set(rule.id, rule);
    return rule;
  }

  private assertRoom(others: readonly RuleOf<Kind>[]): void {
    if (others.length >= CPQ_LIMITS.rules) throw new ValidationError({ rule: [text("cpqLimit")] });
  }

  /** Creates a rule behind the others, or replaces `current` while it still has that revision. */
  async save(
    input: unknown,
    current?: { id: string; revision: number },
  ): Promise<{ rule: RuleOf<Kind>; before: RuleOf<Kind> | undefined }> {
    const store = await this.open(current ? "edit" : "create");
    return this.unit(store, () => {
      const before = current && this.existing(store, current.id);
      if (before && before.revision !== current.revision) throw new ConflictError(text("cpqStale"));
      const value = this.parse(store, input, before?.id);
      const others = this.all(store).filter(({ id }) => id !== before?.id);
      if (others.some(({ name }) => foldCase(name) === foldCase(value.name)))
        throw new ValidationError({ name: [text("cpqNameTaken")] });
      if (before && (before.module !== value.module || !sameTarget(before, value)))
        throw new ValidationError({ module: [text("cpqFixed")] });
      if (!before) this.assertRoom(others);
      const position = before?.position ?? (others.at(-1)?.position ?? 0) + 1;
      return { rule: this.put(store, { ...value, position }, before), before };
    });
  }

  async setActive(id: string, active: boolean): Promise<RuleOf<Kind>> {
    const store = await this.open("edit");
    return this.unit(store, () => {
      const rule = this.existing(store, id);
      if (rule.active === active) return rule;
      const circle =
        active && isProductRule(rule) && circleOf(rule, this.known(store, rule.module, id));
      if (circle) throw new ValidationError({ required: [circle] });
      return this.put(store, { active }, rule);
    });
  }

  /** A switched-off copy behind the others, so it can be changed before it counts. */
  async clone(id: string): Promise<RuleOf<Kind>> {
    const store = await this.open("create");
    return this.unit(store, () => {
      const rule = this.existing(store, id);
      const others = this.all(store);
      this.assertRoom(others);
      const taken = new Set(others.map(({ name }) => foldCase(name)));
      let name = rule.name;
      for (let count = 2; taken.has(foldCase(name)); count++) {
        const suffix = ` ${count}`;
        name = `${rule.name.slice(0, CPQ_LIMITS.name - suffix.length).trimEnd()}${suffix}`;
      }
      const position = (others.at(-1)?.position ?? 0) + 1;
      return this.put(store, { ...rule, name, active: false, position });
    });
  }

  /** `ids` name every rule of the kind once, in the new order. */
  async reorder(ids: readonly string[]): Promise<void> {
    const store = await this.open("edit");
    await this.unit(store, () => {
      const known = new Set(this.all(store).map(({ id }) => id));
      if (ids.length !== known.size || new Set([...ids, ...known]).size !== known.size)
        throw new ConflictError(text("cpqStale"));
      const rules = new Map(store.cpqRules);
      ids.forEach((id, index) => {
        const rule = this.existing(store, id);
        if (rule.position !== index + 1) rules.set(id, { ...rule, position: index + 1 });
      });
      store.cpqRules = rules;
    });
  }

  /** Documents keep the prices the rule gave them. */
  async remove(id: string): Promise<RuleOf<Kind>> {
    const store = await this.open("delete");
    return this.unit(store, () => {
      const rule = this.existing(store, id);
      const rules = new Map(store.cpqRules);
      rules.delete(id);
      store.cpqRules = rules;
      return rule;
    });
  }

  private unit<T>(store: FixtureStore, work: () => T): Promise<T> {
    const run = async () => work();
    return store.startUnit(run) ?? run();
  }
}

const isProductRule = (rule: CpqRule): rule is ProductRule => rule.kind === "product";

/** Its popup asks for these once; the design of the rule depends on them. */
function sameTarget(
  before: CpqRule,
  next: PriceRuleInput | ProductRuleInput | GuidedFlowInput,
): boolean {
  return (
    before.kind !== "price" ||
    ("type" in next && before.type === next.type && before.field === next.field)
  );
}

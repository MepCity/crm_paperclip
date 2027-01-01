import { sql } from "drizzle-orm";
import { getAccessSnapshot } from "../access/context";
import { closedSetups } from "../access/team-setup";
import { adminPermitted } from "../access-gate";
import { rowsOf } from "../approvals/shared";
import type { CanvasDefinition } from "../canvas/model";
import {
  ConflictError,
  type ErrorText,
  errorText,
  ForbiddenError,
  parseInput,
  ValidationError,
} from "../errors";
import { registrationSettingsIn } from "../partners/registration-store";
import type { FieldDefinition } from "../records/contract";
import { conversionCopies } from "../records/fixture";
import { fieldUses } from "../records/fixture/field-uses";
import { bundleOf, moduleNamesOf } from "../records/fixture/made/store";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import { recordStoreOf } from "../records/fixture/people";
import { DEAL_REGISTRATIONS } from "../records/partners";
import { criteriaFields } from "../records/validation-rules";
import { assertNotSandbox, withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import type { WizardDefinition } from "../wizards/model";
import {
  isMaskable,
  MASKING_LIMITS,
  type MaskedType,
  type MaskingInput,
  type MaskingSettings,
  MIN_STARS,
  maskingInputSchema,
  type StoredMaskRule,
  stylesOf,
} from "./model";
import { governingMasking, readMasking } from "./store";

export const isMaskingManager = (ctx: OrgContext): Promise<boolean> =>
  adminPermitted(ctx, "moduleCustomization", getAccessSnapshot);

export async function requireMaskingManager(ctx: OrgContext): Promise<void> {
  if (!(await isMaskingManager(ctx))) throw new ForbiddenError(undefined, "permission_denied");
}

/** The settings without the team modules somebody else sets up (ADR 0046). */
function openPart(settings: MaskingSettings, closed: ReadonlySet<string>): MaskingSettings {
  if (!closed.size) return settings;
  const fields = Object.entries(settings.fields).filter(([module]) => !closed.has(module));
  return { ...settings, fields: Object.fromEntries(fields) };
}

export const maskingSettings = async (ctx: OrgContext): Promise<MaskingSettings> =>
  openPart(await withOrg(ctx, (tx) => readMasking(tx, ctx.orgId)), await closedSetups(ctx));

export interface MaskableField {
  apiName: string;
  label: string;
  type: MaskedType;
  custom: boolean;
}
export interface MaskableModule {
  module: string;
  fields: MaskableField[];
  /** Where converting a record, or approving a deal registration, copies these values. */
  copies: { from: string; module: string; to: string; label: string; custom: boolean }[];
}

/** Modules without a page of their own have no fields to mask. */
const LEFT_OUT = new Set([
  "Notes",
  "Attachments",
  "DealHistory",
  "Contact_Roles",
  "Campaign_Members",
  "Project_Milestones",
  "Project_Time_Logs",
  "Project_Templates",
]);

/** Every field that can be masked, by module. */
export async function maskableModules(ctx: OrgContext): Promise<MaskableModule[]> {
  const { made } = await recordStoreOf(ctx);
  const closed = await closedSetups(ctx);
  const port = fixtureCustomizationPort();
  const nameOf = async (module: string, name: string) => {
    const field = port.hasModule(module)
      ? (await port.readEffective(ctx.orgId, module)).fields.find(({ apiName }) => apiName === name)
      : undefined;
    return { label: field?.label ?? name, custom: Boolean(field?.custom) };
  };
  /** Conversions copy the fields an organization added, so those are told apart here. */
  const fieldsOf = (module: string): FieldDefinition[] => {
    if (!port.hasModule(module)) return [];
    const own = new Set(bundleOf(module)?.metadata.fields.map(({ apiName }) => apiName));
    return port
      .readEffectiveSync(ctx.orgId, module)
      .fields.map((field) => ({ ...field, custom: !own.has(field.apiName) }));
  };
  const found: MaskableModule[] = [];
  const { mapping } = await withOrg(ctx, (tx) => registrationSettingsIn(tx, ctx.orgId));
  const approved = Object.entries(mapping).flatMap(([module, pairs]) =>
    Object.entries(pairs).map(([to, from]) => ({ from, module, to })),
  );
  for (const module of moduleNamesOf(made)) {
    if (LEFT_OUT.has(module) || closed.has(module) || !port.hasModule(module)) continue;
    const effective = await port.readEffective(ctx.orgId, module);
    const nameField = bundleOf(module)?.displayNameField;
    const fields = effective.fields.flatMap((field) =>
      isMaskable(module, field, nameField)
        ? [
            {
              apiName: field.apiName,
              label: field.label,
              type: field.dataType as MaskedType,
              custom: !field.id.startsWith("system:") && Boolean(field.custom),
            },
          ]
        : [],
    );
    if (!fields.length) continue;
    const names = new Set(fields.map(({ apiName }) => apiName));
    found.push({
      module,
      fields,
      copies: await Promise.all(
        [
          ...conversionCopies(module, fieldsOf, effective.conversionMapping),
          ...(module === DEAL_REGISTRATIONS ? approved : []),
        ]
          .filter(({ from }) => names.has(from))
          .map(async (copy) => ({ ...copy, ...(await nameOf(copy.module, copy.to)) })),
      ),
    });
  }
  return found;
}

/** Canvas designs and wizards that decide by the value of a field, by `Module.Field`. */
async function decidedByRules(ctx: OrgContext): Promise<Map<string, string>> {
  const rows = await withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`
        SELECT 'canvas' AS kind, name, module, definition FROM canvas_designs
          WHERE organization_id = ${ctx.orgId}
        UNION ALL SELECT 'wizard', name, module, definition FROM wizards
          WHERE organization_id = ${ctx.orgId}`),
    ),
  );
  const used = new Map<string, string>();
  for (const { kind, name, module, definition } of rows) {
    const fields =
      kind === "canvas"
        ? (definition as CanvasDefinition).rules.flatMap(({ criteria }) => criteriaFields(criteria))
        : wizardRuleFields(definition as WizardDefinition);
    for (const field of fields) used.set(`${module}.${field}`, String(name));
  }
  return used;
}

/** Fields that a condition of a wizard reads. */
export const wizardRuleFields = ({ screens }: Pick<WizardDefinition, "screens">): string[] =>
  screens.flatMap(({ rules, buttons }) =>
    [
      ...rules.map(({ criteria }) => criteria),
      ...buttons.map(({ visibility }) => visibility.criteria),
    ].flatMap((criteria) => criteria?.rows.map(({ field }) => field) ?? []),
  );

/**
 * What is wrong with the masks that are asked for, by `module.field`. A rule that shows or refuses
 * something by a value would tell it, and a conversion would copy it into the open.
 */
async function problemsOf(
  ctx: OrgContext,
  fields: MaskingInput["fields"],
  stored: MaskingSettings,
): Promise<{ problems: Record<string, ErrorText[]>; kept: MaskingSettings["fields"] }> {
  // What was stored while masking was off was never checked, and nothing kept rules away from it.
  const before = stored.enabled ? stored.fields : {};
  const modules = new Map((await maskableModules(ctx)).map((entry) => [entry.module, entry]));
  const problems: Record<string, ErrorText[]> = {};
  const kept: Record<string, Record<string, StoredMaskRule>> = {};
  const inRules = await decidedByRules(ctx);
  for (const [module, rules] of Object.entries(fields)) {
    const known = modules.get(module);
    // A module or field that is gone since takes its mask along.
    if (!known) continue;
    const byName = new Map(known.fields.map((field) => [field.apiName, field]));
    const own: Record<string, StoredMaskRule> = {};
    for (const [name, rule] of Object.entries(rules)) {
      const field = byName.get(name);
      if (!field) {
        if (!stored.fields[module]?.[name])
          problems[`${module}.${name}`] = [
            errorText("maskingField", "This field cannot be masked."),
          ];
        continue;
      }
      if (!stylesOf(field.type).includes(rule.style))
        problems[`${module}.${name}`] = [
          errorText("maskingStyle", "This kind of field can only be masked completely."),
        ];
      own[name] = { ...rule, profiles: [...new Set(rule.profiles)], type: field.type };
    }
    if (Object.keys(own).length > MASKING_LIMITS.fieldsPerModule)
      problems[module] = [
        errorText(
          "maskingLimit",
          `At most ${MASKING_LIMITS.fieldsPerModule} fields of a module can be masked.`,
          { max: String(MASKING_LIMITS.fieldsPerModule) },
        ),
      ];
    if (Object.keys(own).length) kept[module] = own;
  }
  for (const [module, rules] of Object.entries(kept)) {
    const effective = await fixtureCustomizationPort().readEffective(ctx.orgId, module);
    for (const [name, rule] of Object.entries(rules)) {
      const key = `${module}.${name}`;
      const id = effective.fields.find((field) => field.apiName === name)?.id;
      const uses = before[module]?.[name]
        ? []
        : (await fieldUses(ctx, module, id ?? "")).filter(({ kind }) =>
            ["validationRule", "layoutRule"].includes(kind),
          );
      const design = inRules.get(key);
      const texts = [...uses, ...(design ? [{ kind: "design", name: design }] : [])].map((use) => {
        // A validation rule goes by the name of its field, which a screen shows in its language.
        const field =
          use.kind === "validationRule"
            ? effective.fields.find(({ label }) => label === use.name)
            : undefined;
        return errorText("maskingRule", `Used by the rules of: ${use.name}.`, {
          uses: use.name,
          ...(field ? { field: field.apiName, custom: field.custom ? 1 : 0 } : {}),
        });
      });
      if (texts.length) problems[key] ??= texts;
      for (const copy of modules.get(module)?.copies ?? []) {
        if (copy.from !== name) continue;
        const target = kept[copy.module]?.[copy.to];
        if (target?.profiles.every((id) => rule.profiles.includes(id))) continue;
        const place = { module: copy.module, field: copy.to };
        const there = `${copy.module}: ${copy.label}`;
        problems[key] ??= [
          module === DEAL_REGISTRATIONS
            ? errorText(
                "maskingCopyRegistration",
                `Approving a registration copies the value to ${there}. Mask that field for the same profiles, or take it out of the registration mapping.`,
                place,
              )
            : errorText(
                "maskingCopy",
                `Converting copies the value to ${there}. Mask that field for the same profiles, or take it out of the conversion mapping.`,
                place,
              ),
        ];
      }
    }
  }
  return { problems, kept };
}

const changed = () =>
  new ConflictError(
    errorText("maskingChanged", "Somebody else changed these settings. Reload the page."),
  );

/** The page as it was sent; what is wrong with a mask is told by its `Module.Field`. */
function readInput(raw: unknown): MaskingInput {
  const parsed = maskingInputSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const rules = parsed.error.issues.filter(
    ({ path }) => path[0] === "fields" && path.length > 2 && path.at(-1) === "count",
  );
  if (rules.length !== parsed.error.issues.length) return parseInput(maskingInputSchema, raw);
  const { characters } = MASKING_LIMITS;
  throw new ValidationError(
    Object.fromEntries(
      rules.map(({ path }) => [
        `${String(path[1])}.${String(path[2])}`,
        [
          errorText(
            "maskingCount",
            `Enter how many characters to mask, from ${MIN_STARS} to ${characters}.`,
            { min: MIN_STARS, max: characters },
          ),
        ],
      ]),
    ),
  );
}

/** Stores the whole page; answers with what an audit entry needs to know. */
export async function saveMaskingSettings(
  ctx: OrgContext,
  raw: unknown,
  revision: number,
): Promise<{ settings: MaskingSettings; before: MaskingSettings }> {
  await requireMaskingManager(ctx);
  await assertNotSandbox(ctx.orgId);
  const input = readInput(raw);
  const { problems, kept } = await problemsOf(ctx, input.fields, await maskingSettings(ctx));
  // Settings that are switched off hide nothing, so they may be put right later.
  if (input.enabled && Object.keys(problems).length) throw new ValidationError(problems);
  const closed = await closedSetups(ctx);
  const json = (value: unknown) => sql`${JSON.stringify(value)}::jsonb`;
  return withOrg(ctx, async (tx) => {
    const before = await readMasking(tx, ctx.orgId, sql`FOR UPDATE`);
    if (before.revision !== revision) throw changed();
    // The masks of team modules this person does not set up stay as they are.
    const others = Object.entries(before.fields).filter(([module]) => closed.has(module));
    const fields = { ...kept, ...Object.fromEntries(others) };
    const { rows } = await tx.execute(sql`
      INSERT INTO field_masking (organization_id, enabled, fields, exits, templates, updated_by)
      VALUES (${ctx.orgId}, ${input.enabled}, ${json(fields)}, ${json(input.exits)}, ${input.templates},
        ${ctx.userId})
      ON CONFLICT (organization_id) DO UPDATE SET enabled = excluded.enabled,
        fields = excluded.fields, exits = excluded.exits, templates = excluded.templates,
        updated_by = excluded.updated_by, updated_at = now(),
        revision = field_masking.revision + 1
      WHERE field_masking.revision = ${revision}
      RETURNING revision`);
    if (!rows.length) throw changed();
    return { settings: openPart(await readMasking(tx, ctx.orgId), closed), before };
  });
}

/** The fields of a module that are masked for anybody; nothing may be decided by their values. */
export async function maskedFieldsOf(
  ctx: OrgContext,
  module: string,
): Promise<ReadonlyMap<string, StoredMaskRule>> {
  const settings = await governingMasking(ctx);
  return new Map(Object.entries(settings?.fields[module] ?? {}));
}

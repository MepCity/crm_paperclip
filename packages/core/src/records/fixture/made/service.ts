import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getAccessSnapshot } from "../../../access/context";
import { isClosedTeamModule } from "../../../access/evaluate";
import { closedTeamSetups } from "../../../access/team-setup";
import { type AccessLoader, adminPermitted, configures } from "../../../access-gate";
import { newFieldSchema } from "../../../customization/commands";
import { refusal, refusalText } from "../../../customization/refusals";
import { emptySnapshot, immutable, resolveEffectiveModule } from "../../../customization/resolver";
import { parse } from "../../../customization/schema";
import type {
  CustomizationField,
  CustomizationSnapshot,
  LayoutDefinition,
} from "../../../customization/types";
import {
  AppError,
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../errors";
import type { OrgContext } from "../../../tenancy/types";
import { isAddress, MAX_ADDRESS_API_NAME } from "../../address-fields";
import {
  isMadeModule,
  MADE_NAME_FIELD,
  MAX_MADE_MODULES,
  type MadeModule,
  type MadeModuleName,
  type MadeModuleSummary,
  type ModuleNamePair,
  madeModuleName,
  madeModuleNumber,
  parseModuleNames,
  type ShownNames,
  takenModuleName,
} from "../../made-modules";
import { baselineFieldId, baselineLayoutId } from "../../metadata";
import { fixtureCustomizationPort } from "../metadata-projection";
import { loadedStore, openRecordStore, readyStore } from "../open-store";
import type { FixtureStore } from "../store";
import type { ModuleSettingsUse } from "./cleanup";
import { contentsOf, type ModuleContents, removeModuleState } from "./removal";
import { bundleOf, hasModule, madeModulesOf } from "./store";

/** What a module needs outside the record state; every step can be repeated. */
export interface MadeModuleSteps {
  assertProfiles(ctx: OrgContext, ids: readonly string[]): Promise<void>;
  access(ctx: OrgContext, module: string, profileIds: readonly string[]): Promise<void>;
  /** Refuses a teamspace the person is not in. */
  assertTeamspace(ctx: OrgContext, teamspaceId: string): Promise<void>;
  team(
    ctx: OrgContext,
    module: string,
    place: { teamspaceId: string; folderId: string | null },
    founderId: string,
  ): Promise<void>;
  settingsUse(ctx: OrgContext, module: string): Promise<ModuleSettingsUse>;
  cleanup(ctx: OrgContext, module: string): Promise<void>;
}

export interface MadeModuleOptions {
  steps: MadeModuleSteps;
  access?: AccessLoader;
  /** The built-in modules under every name they are shown with, in every language. */
  builtInNames: ShownNames;
  now?: () => Date;
}

export interface MadeModuleInput {
  singular: unknown;
  plural: unknown;
  profileIds: readonly string[];
  /** Language of the labels the module starts with. */
  language?: "en" | "tr";
}

export interface TeamModuleInput {
  singular: unknown;
  plural: unknown;
  teamspaceId: string;
  /** A folder of the teamspace; null puts the module below the folders. */
  folderId: string | null;
  /** Fields besides the ones every module has, as a create command of a field carries them. */
  fields?: unknown;
  language?: "en" | "tr";
}
/** Most fields a module can be made with; more are added on its page of fields. */
export const MAX_STARTING_FIELDS = 50;
/** They need another module or a table of their own, and are added once the module is there. */
const LATER_FIELDS: ReadonlySet<string> = new Set(["lookup", "multiselectlookup", "subform"]);

/** What an administrator reads before a module is deleted for good. */
export interface ModuleDeletion extends ModuleContents, ModuleSettingsUse {
  /** Fields of other modules that have to go first; none means the module can be deleted. */
  pointers: readonly { module: string; label: string }[];
  /** Whether a team module that this person does not set up has such fields too. */
  teamPointers: boolean;
}

/** Labels are texts of the organization from then on: shown as they are in every language. */
const STARTER_LABELS = {
  en: { name: "{0} Name", image: "{0} Image", information: "{0} Information" },
  tr: { name: "{0} Adı", image: "{0} Görseli", information: "{0} Bilgileri" },
} as const;

async function storeOf(ctx: OrgContext, now: () => Date): Promise<FixtureStore> {
  await openRecordStore(ctx, now);
  const store = readyStore(ctx, now);
  if (!store) throw new Error("Organization records are not open.");
  return store;
}

const summaryOf = (
  names: ReturnType<ReturnType<typeof fixtureCustomizationPort>["moduleNames"]>,
  apiName: string,
  entry: MadeModule,
): MadeModuleSummary => ({
  apiName,
  singular: names.get(apiName)?.singularLabel ?? apiName,
  plural: names.get(apiName)?.pluralLabel ?? apiName,
  hidden: entry.hidden,
  ...(entry.team ? { team: true as const } : {}),
});

/** The made modules of an opened organization, in menu order. */
export function madeModulesSync(orgId: string): MadeModuleSummary[] {
  const names = fixtureCustomizationPort().moduleNames(orgId);
  return madeModulesOf(loadedStore(orgId)?.made).map(([name, entry]) =>
    summaryOf(names, name, entry),
  );
}

/** Loads the organization, so that the synchronous readers of this file answer. */
export async function openModules(ctx: OrgContext): Promise<void> {
  await storeOf(ctx, () => new Date());
}

/** The one answer to whether an organization has a module, for code outside the record service. */
export async function organizationHasModule(ctx: OrgContext, module: string): Promise<boolean> {
  if (!hasModule((await storeOf(ctx, () => new Date())).made, module)) return false;
  return !isMadeModule(module) || !isClosedTeamModule(await getAccessSnapshot(ctx), module);
}

/** The names people see: what the organization called a module, otherwise the built-in ones. */
export function shownModuleNames(orgId: string, builtInNames: ShownNames): ShownNames {
  const shown = new Map(builtInNames);
  const own = fixtureCustomizationPort().moduleNames(orgId);
  const made = loadedStore(orgId)?.made;
  for (const [module, { singularLabel, pluralLabel }] of own) {
    if (!hasModule(made, module)) continue;
    const names = [singularLabel, pluralLabel].filter((name) => name !== undefined);
    // Only a module with both names of its own gives the built-in ones free.
    shown.set(module, names.length === 2 ? names : [...(shown.get(module) ?? []), ...names]);
  }
  return shown;
}

export function assertModuleNamesFree(
  orgId: string,
  names: ModuleNamePair,
  builtInNames: ShownNames,
  own?: string,
): void {
  const field = takenModuleName(names, shownModuleNames(orgId, builtInNames), own);
  if (!field) return;
  const text = errorText("moduleNameTaken", "Another module already has this name.");
  throw new ValidationError({ [field]: [text] }, text);
}

function starterSnapshot(
  module: string,
  { singular, plural }: ModuleNamePair,
  language: "en" | "tr",
  fields: readonly CustomizationField[] = [],
): CustomizationSnapshot {
  const port = fixtureCustomizationPort();
  const baseline = port.baselineOf(module);
  const label = (key: keyof (typeof STARTER_LABELS)["en"]) =>
    STARTER_LABELS[language][key].replace("{0}", () => singular);
  return {
    ...emptySnapshot(baseline),
    revision: 1,
    moduleProperties: { singularLabel: singular, pluralLabel: plural },
    fieldPatches: { [baselineFieldId(MADE_NAME_FIELD)]: { label: label("name") } },
    fields,
    layouts: baseline.layouts.map((layout) => ({
      ...layout,
      id: baselineLayoutId(module),
      label: "Standard",
      sections: layout.sections.map((section, index) => ({
        ...section,
        label: label(index === 0 ? "image" : "information"),
        ...(index === 1 && fields.length ? withFields(section, fields) : {}),
      })),
    })),
  };
}

type Section = LayoutDefinition["sections"][number];
/** The fields chosen for a module come right after its name, in both columns by turns. */
function withFields(section: Section, fields: readonly CustomizationField[]) {
  const [name, ...rest] = section.fields;
  const ids = fields.map(({ id }) => id);
  const [left = [], right = []] = section.columns;
  const [first, ...others] = left;
  const turn = (index: number) => ids.filter((_, place) => place % 2 === index);
  return {
    fields: [...(name ? [name] : []), ...ids, ...rest],
    columns: [
      [...(first ? [first] : []), ...turn(1), ...others],
      [...turn(0), ...right],
    ],
  };
}

function startingFields(input: unknown): CustomizationField[] {
  const fields = parse(z.array(newFieldSchema).max(MAX_STARTING_FIELDS), input ?? []);
  if (fields.some(({ dataType }) => LATER_FIELDS.has(dataType)))
    throw refusal("fields", "Unsupported field type.", "startingField");
  return fields.map((field) => ({
    ...field,
    apiName: isAddress(field) ? field.apiName.slice(0, MAX_ADDRESS_API_NAME) : field.apiName,
    id: randomUUID(),
    lifecycle: "active",
  }));
}

function existing(store: FixtureStore, module: string): MadeModule {
  const entry = store.made.get(module);
  if (!entry || entry.deletedTime)
    throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
  return entry;
}

/** Finishes steps that follow the commit of a module; a crash in between leaves them to the next. */
const running = new Map<string, Promise<void>>();
async function finishSteps(ctx: OrgContext, store: FixtureStore, options: MadeModuleOptions) {
  // Steps of a change made after the running pass began need a pass of their own.
  for (let other = running.get(ctx.orgId); other; other = running.get(ctx.orgId))
    await other.catch(() => {});
  const work = (async () => {
    for (const [module, { pending, createdBy }] of store.made) {
      if (!pending) continue;
      if (pending.step === "access") await options.steps.access(ctx, module, pending.profileIds);
      else if (pending.step === "team") await options.steps.team(ctx, module, pending, createdBy);
      else await options.steps.cleanup(ctx, module);
      await store.transact(() => {
        const entry = store.made.get(module);
        // Deleted while its rights were being written: the cleanup is still to come.
        if (entry?.pending?.step !== pending.step) return;
        const { pending: _done, ...finished } = entry;
        store.made = new Map(store.made).set(module, finished);
      });
    }
  })().finally(() => running.delete(ctx.orgId));
  running.set(ctx.orgId, work);
  return work;
}

export class MadeModuleService {
  private readonly now: () => Date;
  constructor(
    private readonly ctx: OrgContext,
    private readonly options: MadeModuleOptions,
  ) {
    this.now = options.now ?? (() => new Date());
  }

  private async assertAllowed(
    key: "moduleCustomization" | "createTeamModule" = "moduleCustomization",
  ): Promise<void> {
    if (!(await adminPermitted(this.ctx, key, this.options.access)))
      throw new ForbiddenError(undefined, "permission_denied");
  }

  /** In a team module its own administrators do what moduleCustomization allows elsewhere. */
  private async assertConfigures(modules: readonly string[]): Promise<void> {
    if (this.ctx.role === "admin") return;
    const snapshot = await this.options.access?.(this.ctx);
    if (!snapshot) throw new ForbiddenError(undefined, "permission_denied");
    if (modules.some((module) => isClosedTeamModule(snapshot, module)))
      throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
    if (!modules.every((module) => configures(snapshot, module)))
      throw new ForbiddenError(undefined, "permission_denied");
  }

  /** The module exists even when a step fails; the next reader of the list tries again. */
  private async finish(store: FixtureStore): Promise<void> {
    if (![...store.made.values()].some((entry) => entry.pending)) return;
    try {
      await finishSteps(this.ctx, store, this.options);
    } catch (error) {
      console.error("A made module is waiting for its rights", error);
    }
  }

  async list(): Promise<MadeModuleSummary[]> {
    const store = await storeOf(this.ctx, this.now);
    await this.finish(store);
    return madeModulesSync(this.ctx.orgId);
  }

  async create(input: MadeModuleInput): Promise<MadeModuleSummary> {
    await this.assertAllowed();
    const names = parseModuleNames(input);
    const profileIds = [...new Set(input.profileIds)];
    await this.options.steps.assertProfiles(this.ctx, profileIds);
    return this.found(names, { pending: { step: "access", profileIds } }, [], input.language);
  }

  /** A module for the people its founder adds, in a teamspace the founder is in (ADR 0046). */
  async createTeam(input: TeamModuleInput): Promise<MadeModuleSummary> {
    await this.assertAllowed("createTeamModule");
    const names = parseModuleNames(input);
    const { teamspaceId, folderId } = input;
    await this.options.steps.assertTeamspace(this.ctx, teamspaceId);
    return this.found(
      names,
      { team: true, pending: { step: "team", teamspaceId, folderId } },
      startingFields(input.fields),
      input.language,
    );
  }

  private async found(
    names: ModuleNamePair,
    kind: Pick<MadeModule, "team" | "pending">,
    fields: readonly CustomizationField[],
    language: "en" | "tr" = "en",
  ): Promise<MadeModuleSummary> {
    const { ctx } = this;
    const store = await storeOf(ctx, this.now);
    const module = await store.transact(() => {
      if (madeModulesOf(store.made).length >= MAX_MADE_MODULES)
        throw new AppError(
          "conflict",
          errorText(
            "moduleLimit",
            `An organization can have at most ${MAX_MADE_MODULES} modules of its own.`,
            { max: MAX_MADE_MODULES },
          ),
        );
      assertModuleNamesFree(ctx.orgId, names, this.options.builtInNames);
      // Never one that was given out. A sandbox goes on behind its gap; production fills up from
      // below, so that a module deployed from there does not bring both to the same next number.
      const given = new Set([...store.made.keys()].map(madeModuleNumber));
      let number = ctx.sandboxOf ? Math.max(0, ...given) + 1 : 1;
      while (given.has(number)) number++;
      const name = madeModuleName(number);
      const bundle = bundleOf(name);
      if (!bundle) throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
      const stamp = this.now().toISOString();
      const last = Math.max(0, ...madeModulesOf(store.made).map(([, entry]) => entry.position));
      store.made = new Map(store.made).set(name, {
        number,
        hidden: false,
        position: last + 1,
        createdBy: ctx.userId,
        createdTime: stamp,
        ...kind,
      });
      const snapshot = starterSnapshot(name, names, language, fields);
      // Says what is wrong with a field before anything is stored.
      if (fields.length)
        resolveEffectiveModule(fixtureCustomizationPort().baselineOf(name), snapshot);
      store.modules = new Map(store.modules).set(name, {
        records: new Map(),
        nextId: bundle.initialNextId,
      });
      store.customization = new Map(store.customization).set(
        name,
        immutable(
          structuredClone({
            snapshot,
            audit: [
              {
                actorId: ctx.userId,
                operation: "module.create",
                targetIds: [name],
                timestamp: stamp,
                revision: 1,
              },
            ],
          }),
        ),
      );
      return name;
    });
    await this.finish(store);
    return { apiName: module, ...names, hidden: false, ...(kind.team ? { team: true } : {}) };
  }

  /** Shows or hides modules; the ones named also take their common places in the given order. */
  async arrange(entries: readonly { apiName: string; visible?: boolean }[]): Promise<void> {
    await this.assertConfigures(entries.map(({ apiName }) => apiName));
    const store = await storeOf(this.ctx, this.now);
    if (new Set(entries.map(({ apiName }) => apiName)).size !== entries.length)
      throw new ValidationError({
        modules: [errorText("eachModuleOnce", "Name each module once.")],
      });
    await store.transact(() => {
      const current = entries.map(({ apiName }) => existing(store, apiName));
      const places = current.map(({ position }) => position).sort((a, b) => a - b);
      const made = new Map(store.made);
      entries.forEach(({ apiName, visible }, index) => {
        const entry = existing(store, apiName);
        made.set(apiName, {
          ...entry,
          position: places[index] ?? entry.position,
          hidden: visible === undefined ? entry.hidden : !visible,
        });
      });
      store.made = made;
    });
  }

  /** Fields of other modules that point to this one, without naming a closed team module. */
  private async pointers(): Promise<
    (module: string) => Pick<ModuleDeletion, "pointers" | "teamPointers">
  > {
    const closed = await closedTeamSetups(this.ctx, this.options.access);
    return (module) => {
      const found = fixtureCustomizationPort().pointersTo(this.ctx.orgId, module);
      const pointers = found.filter((pointer) => !closed.has(pointer.module));
      return { pointers, teamPointers: pointers.length < found.length };
    };
  }

  async deletion(module: string): Promise<ModuleDeletion> {
    await this.assertConfigures([module]);
    const store = await storeOf(this.ctx, this.now);
    existing(store, module);
    const used = await this.options.steps.settingsUse(this.ctx, module);
    return {
      ...contentsOf(store, module),
      ...used,
      ...(await this.pointers())(module),
    };
  }

  /** Deletes the module, its records and its settings for good; answers with its last name. */
  async delete(module: string): Promise<string> {
    await this.assertConfigures([module]);
    const store = await storeOf(this.ctx, this.now);
    const pointersTo = await this.pointers();
    const lastName = await store.transact(() => {
      const entry = existing(store, module);
      const { pointers, teamPointers } = pointersTo(module);
      const [pointer] = pointers;
      if (pointer)
        throw new ConflictError(
          errorText(
            "moduleInUse",
            `The field "${pointer.label}" of another module points to this module. Remove it first.`,
            { field: pointer.label },
          ),
        );
      if (teamPointers) throw new ConflictError(refusalText("globalSetTeam"));
      const { plural } = summaryOf(
        fixtureCustomizationPort().moduleNames(this.ctx.orgId),
        module,
        entry,
      );
      removeModuleState(store, module);
      // The number stays taken, so an old address never opens another module.
      store.made = new Map(store.made).set(module, {
        ...entry,
        deletedTime: this.now().toISOString(),
        lastName: plural,
        pending: { step: "cleanup" },
      });
      return plural;
    });
    await this.finish(store);
    return lastName;
  }
}

/** Names of the modules deleted for good, for the audit log. */
export async function deletedModuleNames(ctx: OrgContext): Promise<Record<string, string>> {
  await openModules(ctx);
  return Object.fromEntries(
    [...(loadedStore(ctx.orgId)?.made ?? [])].flatMap(([name, { lastName, team }]) =>
      lastName && (!team || ctx.role === "admin") ? [[name, lastName]] : [],
    ),
  );
}

/**
 * API names of the made modules, hidden ones included, for code that lists modules. Without the
 * team modules this person is not in.
 */
export async function madeModuleNames(ctx: OrgContext): Promise<MadeModuleName[]> {
  await openModules(ctx);
  const names = madeModulesSync(ctx.orgId)
    .map(({ apiName }) => apiName)
    .filter(isMadeModule);
  if (!names.length) return names;
  const snapshot = await getAccessSnapshot(ctx);
  return names.filter((module) => !isClosedTeamModule(snapshot, module));
}

/** The made modules whose rights the profiles of the organization decide: no team modules. */
export async function sharedMadeModules(ctx: OrgContext): Promise<MadeModuleName[]> {
  await openModules(ctx);
  return madeModulesSync(ctx.orgId)
    .filter(({ team }) => !team)
    .map(({ apiName }) => apiName)
    .filter(isMadeModule);
}

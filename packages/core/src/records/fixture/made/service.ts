import { type AccessLoader, adminPermitted } from "../../../access-gate";
import { emptySnapshot, immutable } from "../../../customization/resolver";
import type { CustomizationSnapshot } from "../../../customization/types";
import {
  AppError,
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../errors";
import type { OrgContext } from "../../../tenancy/types";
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

/** What an administrator reads before a module is deleted for good. */
export interface ModuleDeletion extends ModuleContents, ModuleSettingsUse {
  /** Fields of other modules that have to go first; none means the module can be deleted. */
  pointers: readonly { module: string; label: string }[];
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
  return hasModule((await storeOf(ctx, () => new Date())).made, module);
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
    layouts: baseline.layouts.map((layout) => ({
      ...layout,
      id: baselineLayoutId(module),
      sections: layout.sections.map((section, index) => ({
        ...section,
        label: label(index === 0 ? "image" : "information"),
      })),
    })),
  };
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
    for (const [module, { pending }] of store.made) {
      if (!pending) continue;
      if (pending.step === "access") await options.steps.access(ctx, module, pending.profileIds);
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

  private async assertAllowed(): Promise<void> {
    if (!(await adminPermitted(this.ctx, "moduleCustomization", this.options.access)))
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
        pending: { step: "access", profileIds },
      });
      store.modules = new Map(store.modules).set(name, {
        records: new Map(),
        nextId: bundle.initialNextId,
      });
      store.customization = new Map(store.customization).set(
        name,
        immutable(
          structuredClone({
            snapshot: starterSnapshot(name, names, input.language ?? "en"),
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
    return { apiName: module, ...names, hidden: false };
  }

  /** Shows or hides modules; the ones named also take their common places in the given order. */
  async arrange(entries: readonly { apiName: string; visible?: boolean }[]): Promise<void> {
    await this.assertAllowed();
    const store = await storeOf(this.ctx, this.now);
    if (new Set(entries.map(({ apiName }) => apiName)).size !== entries.length)
      throw new ValidationError({ modules: ["Name each module once."] });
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

  async deletion(module: string): Promise<ModuleDeletion> {
    await this.assertAllowed();
    const store = await storeOf(this.ctx, this.now);
    existing(store, module);
    const used = await this.options.steps.settingsUse(this.ctx, module);
    return {
      ...contentsOf(store, module),
      ...used,
      pointers: fixtureCustomizationPort().pointersTo(this.ctx.orgId, module),
    };
  }

  /** Deletes the module, its records and its settings for good; answers with its last name. */
  async delete(module: string): Promise<string> {
    await this.assertAllowed();
    const store = await storeOf(this.ctx, this.now);
    const lastName = await store.transact(() => {
      const entry = existing(store, module);
      const [pointer] = fixtureCustomizationPort().pointersTo(this.ctx.orgId, module);
      if (pointer)
        throw new ConflictError(
          errorText(
            "moduleInUse",
            `The field "${pointer.label}" of another module points to this module. Remove it first.`,
            { field: pointer.label },
          ),
        );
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

/** API names of the made modules, hidden ones included, for code that lists modules. */
/** Names of the modules deleted for good, for the audit log. */
export async function deletedModuleNames(ctx: OrgContext): Promise<Record<string, string>> {
  await openModules(ctx);
  return Object.fromEntries(
    [...(loadedStore(ctx.orgId)?.made ?? [])].flatMap(([name, { lastName }]) =>
      lastName ? [[name, lastName]] : [],
    ),
  );
}

export async function madeModuleNames(ctx: OrgContext): Promise<MadeModuleName[]> {
  await openModules(ctx);
  return madeModulesSync(ctx.orgId)
    .map(({ apiName }) => apiName)
    .filter(isMadeModule);
}

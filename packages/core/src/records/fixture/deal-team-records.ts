import { randomUUID } from "node:crypto";
import type { z } from "zod";
import {
  ConflictError,
  type ErrorText,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../errors";
import { foldCase } from "../../text";
import type { RecordAccessChecker } from "../access-policy";
import type { FieldValue, RecordData } from "../contract";
import {
  DEAL_TEAM_FIELD,
  DEAL_TEAM_LIMITS,
  DEAL_TEAM_MODULE,
  type DealTeamService,
  type DealTeamSettings,
  type DealTeamSettingsInput,
  dealTeamSettingsSchema,
  defaultSplit,
  OWNER_ROLE,
  type PreferredMember,
  percentFor,
  preferredTeamSchema,
  SPLIT_KINDS,
  SPLIT_LIMITS,
  type SplitKind,
  type SplitShare,
  sumOf,
  type TeamMember,
  type TeamMemberInput,
  type TeamRole,
  teamMemberSchema,
} from "../deal-team";
import { PROJECTS } from "../projects";
import { sameValue } from "../same-value";
import type { Territory } from "../territories";
import {
  activeTeams,
  DEAL_TEAM_KEY,
  type DealTeamState,
  dealCurrency,
  hasLeft,
  linesOf,
  ownerOf,
  storedTeam,
  TEAM_SETTINGS,
  teamValue,
} from "./deal-team";
import type { FixtureModuleStore } from "./hooks";
import { isProjectMember, leaveProjects, withoutMember } from "./leave";

const TEXTS = {
  dealTeamOff: "Team selling is not switched on.",
  dealTeamNotSetUp: "Set up team selling first.",
  dealTeamStale: "Somebody else changed this setup. Open the page again.",
  dealTeamRoleName: "Enter a name of at most {max} characters.",
  dealTeamRoleTaken: "Another role already has this name.",
  dealTeamRoleNeeded: "Keep at least one active role.",
  dealTeamRoleKept: "A saved role cannot be deleted. Deactivate it instead.",
  dealTeamFieldTaken: "The module already has a field named {field}.",
  dealTeamLayout: "Choose a layout.",
  dealTeamDefaults: "The percentages of the active roles may add up to at most {max}.",
  dealTeamPercent: "Enter a percentage from 0 to {max} with at most two decimals.",
  dealTeamAmount: "Enter an amount of zero or more.",
  dealTeamPerson: "Choose a member of this organization.",
  dealTeamOwner: "The owner of the deal is always part of it.",
  dealTeamNobody: "This person cannot be added.",
  dealTeamTwice: "This person is already in the team.",
  dealTeamRole: "Choose an active role.",
  dealTeamMissing: "This person is no longer in the team.",
  dealTeamFull: "A deal can have at most {max} team members.",
  dealTeamSplit: "Choose at least one split.",
  dealTeamLimit: "The shares of this split may add up to at most {max}%.",
  dealTeamNoAmount: "The deal has no amount to take a share of. Enter a percentage.",
  dealTeamOwnAccess: "Only those who could share this deal can change its team.",
  dealTeamPreferredOff: "Preferred teams are not switched on.",
  invalidChange: "This change is not possible.",
} as const;
const text = (key: keyof typeof TEXTS, values?: Record<string, string | number>): ErrorText =>
  errorText(
    key,
    TEXTS[key].replace(/\{(\w+)\}/g, (_, name) => String(values?.[name] ?? "")),
    values,
  );
const refuse = (field: string, key: keyof typeof TEXTS, values?: Record<string, string | number>) =>
  new ValidationError({ [field]: [text(key, values)] });
const denied = () => new ForbiddenError(undefined, "permission_denied");

type Issues = readonly z.core.$ZodIssue[];
/** What to say about a value of the wrong shape; the forms only send right ones. */
function problems(issues: Issues, input: unknown): ValidationError {
  const found: Record<string, ErrorText[]> = {};
  for (const { path } of issues) {
    const names = path.map(String);
    const key = names.join(".");
    const last = names.at(-1) ?? "";
    if (last === "name") found[key] = [text("dealTeamRoleName", { max: DEAL_TEAM_LIMITS.name })];
    else if (names[0] === "layoutIds") found.layoutIds = [text("dealTeamLayout")];
    else if (last === "value") {
      const split = SPLIT_KINDS.find((kind) => names.includes(kind)) ?? "overlay";
      const share = path
        .slice(0, -1)
        .reduce<unknown>((value, name) => Reflect.get(Object(value), name), input);
      found[split] = [
        Reflect.get(Object(share), "by") === "percent"
          ? text("dealTeamPercent", { max: SPLIT_LIMITS[split] })
          : text("dealTeamAmount"),
      ];
    } else if (last === "revenue" || last === "overlay")
      found[key] = [text("dealTeamPercent", { max: SPLIT_LIMITS[last] })];
    else if (last === "user") found[key] = [text("dealTeamPerson")];
    else if (last === "role") found[key] = [text("dealTeamRole")];
    else found[key || "team"] = [text("invalidChange")];
  }
  return new ValidationError(found);
}
function parsed<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw problems(result.error.issues, input);
  return result.data;
}

const percentOfOverlay = ({ overlay }: Pick<TeamMember, "overlay">) =>
  overlay?.by === "percent" ? overlay.value : 0;
/** Fixed amounts do not count: no change of the deal can make them too much. */
const used = (split: SplitKind, members: readonly TeamMember[]) =>
  sumOf(
    members.map((item) => (split === "revenue" ? (item.revenue ?? 0) : percentOfOverlay(item))),
  );

type Splits = DealTeamSettings["splits"];
const isPlaced = (item: TeamMember, splits: Splits) =>
  (splits.revenue && item.revenue !== null) || (splits.overlay && item.overlay !== null);
/**
 * Puts those who are in none of the splits into the one that counts, with the percent of their
 * role, or what is left of the split when that is less.
 */
export function placed(
  members: readonly TeamMember[],
  { splits, roles }: Pick<DealTeamSettings, "splits" | "roles">,
): readonly TeamMember[] {
  const target = defaultSplit(splits);
  if (!target || members.every((item) => isPlaced(item, splits))) return members;
  const next = [...members];
  members.forEach((item, index) => {
    if (isPlaced(item, splits)) return;
    const wanted = roles.find(({ id }) => id === item.role)?.[target] ?? 0;
    const left = sumOf([SPLIT_LIMITS[target], -used(target, next)]);
    const value = Math.max(0, Math.min(wanted, left));
    next[index] =
      target === "revenue"
        ? { ...item, revenue: value }
        : { ...item, overlay: { by: "percent", value } };
  });
  return next;
}

/** The teams of deals, their shares and their setup (ADR 0049). */
export function fixtureDealTeams(deps: {
  state: DealTeamState & {
    modules: ReadonlyMap<string, FixtureModuleStore>;
    territories: ReadonlyMap<string, Territory>;
  };
  system: boolean;
  /** Whether the caller is an administrator, where there is no access checker. */
  administrator: boolean;
  access: () => Promise<RecordAccessChecker | undefined>;
  userId: string;
  now: () => Date;
  memberIds: () => Promise<readonly string[]>;
  layoutIds: () => readonly string[];
  /** Whether the organization has, or had, a field called like the one of the team. */
  nameTaken: () => boolean;
  record: (id: string) => RecordData;
  /** Refuses callers that are no people, such as web forms. */
  assertPerson: () => void;
  assertReadable: (id: string) => Promise<void>;
  /** Everything an edit of the deal needs: the level, no lock and no approval. */
  assertEditable: (id: string) => Promise<void>;
  /** Whether the caller could share the deal: only then may they let others in through the team. */
  mayShare: (id: string) => Promise<boolean>;
  writable: (record: RecordData) => boolean;
  /** Writes the team that `team` makes of the deal as it is stored then, as an edit of the deal. */
  write: (id: string, team: (record: RecordData) => FieldValue) => unknown;
  /** One commit; nothing of it is kept when `write` throws. */
  commit: <T>(mechanism: string, write: () => T) => T | Promise<T>;
  records: () => Map<string, RecordData>;
  projects: () => FixtureModuleStore;
}): DealTeamService & {
  /** Whether the caller may change the teams of deals at all. */
  manages(): Promise<boolean>;
} {
  const { state } = deps;
  const settingsNow = () => {
    const settings = activeTeams(state);
    if (!settings) throw new ConflictError(text("dealTeamOff"));
    return settings;
  };
  const mayManage = (acc: RecordAccessChecker | undefined) =>
    !acc ||
    (acc.can(DEAL_TEAM_MODULE, "edit") &&
      acc.managesDealTeams &&
      !acc.hiddenByProfile(DEAL_TEAM_MODULE).has(DEAL_TEAM_FIELD) &&
      !acc.readOnlyFields(DEAL_TEAM_MODULE).has(DEAL_TEAM_FIELD));
  const amountHidden = (acc: RecordAccessChecker | undefined) =>
    acc?.hiddenFields(DEAL_TEAM_MODULE).has("Amount") === true;
  const ownerHidden = (acc: RecordAccessChecker | undefined) =>
    acc?.hiddenByProfile(DEAL_TEAM_MODULE).has("Owner") === true;
  const customizes = async () => {
    deps.assertPerson();
    const acc = await deps.access();
    if (acc ? !acc.admin("moduleCustomization") : !deps.administrator && !deps.system)
      throw denied();
  };
  const assertFree = () => {
    if (deps.nameTaken())
      throw new ConflictError(text("dealTeamFieldTaken", { field: DEAL_TEAM_FIELD }));
  };
  const activeRole = (settings: DealTeamSettings, id: string): TeamRole | undefined =>
    settings.roles.find((role) => role.id === id && role.active);

  /** Writes the team of one deal; `change` works on what is stored at that moment. */
  const write = async (
    id: string,
    change: (record: RecordData, settings: DealTeamSettings) => readonly TeamMember[],
  ) => {
    deps.assertPerson();
    settingsNow();
    await deps.assertReadable(id);
    if (!mayManage(await deps.access())) throw denied();
    await deps.assertEditable(id);
    if (!(await deps.mayShare(id)))
      throw new ForbiddenError(text("dealTeamOwnAccess"), "permission_denied");
    const next = (record: RecordData) => {
      const settings = settingsNow();
      const members = change(record, settings);
      if (members.length > DEAL_TEAM_LIMITS.members)
        throw refuse("user", "dealTeamFull", { max: DEAL_TEAM_LIMITS.members });
      for (const split of SPLIT_KINDS)
        if (settings.splits[split] && used(split, members) > SPLIT_LIMITS[split])
          throw refuse(split, "dealTeamLimit", { max: SPLIT_LIMITS[split] });
      return members;
    };
    const record = deps.record(id);
    // Refuses before the write what it would refuse, and leaves a deal alone that stays the same.
    if (sameValue(next(record), storedTeam(record.fields))) return;
    await deps.write(id, (current) => teamValue(next(current)));
  };
  /** The shares of the input beside the ones there are; a split that is off keeps what it had. */
  const withShares = (
    base: TeamMember,
    input: Pick<TeamMemberInput, SplitKind>,
    { splits }: DealTeamSettings,
    record: RecordData,
    hidden: boolean,
  ): TeamMember => {
    const next = { ...base };
    if (splits.revenue && input.revenue !== undefined) {
      const given = input.revenue;
      if (given?.by === "amount") {
        const total = record.fields.Amount;
        // Whoever may not see the amount would learn it from the percent this gives.
        if (typeof total !== "number" || total <= 0 || hidden)
          throw refuse("revenue", "dealTeamNoAmount");
        // More than all of it, however the last digits fall.
        next.revenue =
          given.value > total ? SPLIT_LIMITS.revenue + 1 : percentFor(given.value, total);
      } else next.revenue = given ? given.value : null;
    }
    if (splits.overlay && input.overlay !== undefined)
      next.overlay = input.overlay ? ({ ...input.overlay } as SplitShare) : null;
    return next;
  };
  const added = (
    members: readonly TeamMember[],
    input: TeamMemberInput,
    settings: DealTeamSettings,
    record: RecordData,
    people: ReadonlySet<string>,
    hidden: { amount: boolean; owner: boolean },
  ): readonly TeamMember[] => {
    if (!people.has(input.user)) throw refuse("user", "dealTeamPerson");
    if (ownerOf(record.fields) === input.user)
      throw refuse("user", hidden.owner ? "dealTeamNobody" : "dealTeamOwner");
    if (members.some(({ user }) => user === input.user)) throw refuse("user", "dealTeamTwice");
    if (!activeRole(settings, input.role)) throw refuse("role", "dealTeamRole");
    const member = withShares(
      {
        ...{ user: input.user, role: input.role, access: input.access },
        ...{ revenue: null, overlay: null, by: deps.userId, at: deps.now().toISOString() },
      },
      input,
      settings,
      record,
      hidden.amount,
    );
    const { splits } = settings;
    // Only somebody who chose none of them on purpose gets here without a split.
    if (
      defaultSplit(splits) &&
      !isPlaced(member, splits) &&
      SPLIT_KINDS.every((split) => !splits[split] || input[split] === null)
    )
      throw refuse("split", "dealTeamSplit");
    return placed([...members, member], settings);
  };

  return {
    manages: async () => mayManage(await deps.access()),
    async of(id) {
      const settings = activeTeams(state);
      if (!settings) return null;
      await deps.assertReadable(id);
      const acc = await deps.access();
      const unseen = acc?.hiddenByProfile(DEAL_TEAM_MODULE);
      if (unseen?.has(DEAL_TEAM_FIELD)) return null;
      const record = deps.record(id);
      const level = acc?.level(DEAL_TEAM_MODULE, record.fields) ?? "read_write_delete";
      const manages =
        mayManage(acc) &&
        (level === "read_write" || level === "read_write_delete") &&
        deps.writable(record) &&
        (await deps.mayShare(id));
      const hidden = amountHidden(acc);
      const members = storedTeam(record.fields);
      // A list without the owner would tell who that is.
      const owner = ownerHidden(acc) ? null : ownerOf(record.fields);
      const inside = new Set([owner, ...members.map(({ user }) => user)]);
      const people = await deps.memberIds();
      return {
        lines: linesOf(state, settings, record.fields)
          .filter((line) => line.role !== OWNER_ROLE || !unseen?.has("Owner"))
          .map((line) => ({
            ...line,
            ...(hidden ? { amount: null } : {}),
            removable: manages && line.role !== OWNER_ROLE,
          })),
        splits: settings.splits,
        roles: settings.roles,
        candidates: manages ? people.filter((user) => !inside.has(user)) : [],
        manages,
        amountHidden: hidden,
        amount: !hidden && typeof record.fields.Amount === "number" ? record.fields.Amount : null,
        currency: dealCurrency(state, record.fields).code,
        preferred:
          manages && settings.preferred ? usable(settings, new Set(people), inside).length : 0,
      };
    },
    async add(id, input) {
      const wanted = parsed(teamMemberSchema.array().min(1).max(DEAL_TEAM_LIMITS.members), input);
      const people = new Set(await deps.memberIds());
      const acc = await deps.access();
      const hidden = { amount: amountHidden(acc), owner: ownerHidden(acc) };
      await write(id, (record, settings) =>
        wanted.reduce(
          (members, item) => added(members, item, settings, record, people, hidden),
          storedTeam(record.fields),
        ),
      );
    },
    async addPreferred(id) {
      if (!settingsNow().preferred) throw new ConflictError(text("dealTeamPreferredOff"));
      const people = new Set(await deps.memberIds());
      let count = 0;
      await write(id, (record, settings) => {
        const members = storedTeam(record.fields);
        const own = usable(
          settings,
          people,
          new Set([ownerOf(record.fields), ...members.map(({ user }) => user)]),
        );
        count = own.length;
        return own.reduce(
          (team, item) =>
            added(team, item, settings, record, people, { amount: true, owner: true }),
          members,
        );
      });
      return count;
    },
    async change(id, input) {
      const wanted = parsed(teamMemberSchema, input);
      const hidden = amountHidden(await deps.access());
      const people = new Set(await deps.memberIds());
      await write(id, (record, settings) => {
        const members = storedTeam(record.fields);
        const current = members.find(({ user }) => user === wanted.user);
        if (!current) throw new NotFoundError(text("dealTeamMissing"));
        if (wanted.role !== current.role && !activeRole(settings, wanted.role))
          throw refuse("role", "dealTeamRole");
        const next = withShares(
          {
            ...{ ...current, role: wanted.role, access: wanted.access },
            // Whoever is back in the organization gets the access that is chosen now.
            ...(hasLeft(state, current) && people.has(current.user)
              ? { by: deps.userId, at: deps.now().toISOString() }
              : {}),
          },
          wanted,
          settings,
          record,
          hidden,
        );
        if (defaultSplit(settings.splits) && !isPlaced(next, settings.splits))
          throw refuse("split", "dealTeamSplit");
        return members.map((item) => (item === current ? next : item));
      });
    },
    async remove(id, user, split) {
      await write(id, (record, { splits }) => {
        const members = storedTeam(record.fields);
        const current = members.find((item) => item.user === user);
        if (!current) throw new NotFoundError(text("dealTeamMissing"));
        const rest =
          split === "revenue" || split === "overlay" ? { ...current, [split]: null } : undefined;
        return rest && isPlaced(rest, splits)
          ? members.map((item) => (item === current ? rest : item))
          : members.filter((item) => item !== current);
      });
    },
    async withTeam(ids) {
      if (!activeTeams(state)) return 0;
      const acc = await deps.access();
      const rows = state.modules.get(DEAL_TEAM_MODULE)?.records;
      return [...new Set(ids)].filter((id) => {
        const record = rows?.get(id);
        return (
          record !== undefined &&
          storedTeam(record.fields).length > 0 &&
          acc?.visible(DEAL_TEAM_MODULE, record.fields) !== false
        );
      }).length;
    },
    async settings() {
      await customizes();
      return state.dealTeamSettings.get(TEAM_SETTINGS) ?? null;
    },
    async configure(input, revision) {
      await customizes();
      const wanted = parsed(dealTeamSettingsSchema, input);
      return deps.commit("deal_team_setup", () => {
        const before = state.dealTeamSettings.get(TEAM_SETTINGS);
        if ((before?.revision ?? 0) !== revision) throw new ConflictError(text("dealTeamStale"));
        assertFree();
        const settings: DealTeamSettings = {
          ...checked(wanted, before, deps.layoutIds()),
          active: true,
          revision: revision + 1,
          updatedBy: deps.userId,
          updatedAt: deps.now().toISOString(),
        };
        state.dealTeamSettings = new Map([[TEAM_SETTINGS, settings]]);
        const rows = state.modules.get(DEAL_TEAM_MODULE)?.records;
        for (const record of [...(rows?.values() ?? [])]) {
          const members = storedTeam(record.fields);
          const next = placed(members, settings);
          if (next !== members)
            deps.records().set(record.id, {
              ...record,
              fields: { ...record.fields, [DEAL_TEAM_KEY]: teamValue(next) },
            });
        }
        return settings;
      });
    },
    async activate(active) {
      await customizes();
      return deps.commit("deal_team_setup", () => {
        const before = state.dealTeamSettings.get(TEAM_SETTINGS);
        if (!before) throw new ConflictError(text("dealTeamNotSetUp"));
        if (active === true) assertFree();
        const settings = {
          ...before,
          ...{ active: active === true, revision: before.revision + 1, updatedBy: deps.userId },
          updatedAt: deps.now().toISOString(),
        };
        state.dealTeamSettings = new Map([[TEAM_SETTINGS, settings]]);
        return settings;
      });
    },
    async leave(user) {
      if (!deps.system) throw denied();
      const at = deps.now().toISOString();
      const territories = () =>
        withoutMember(state.territories, user, { updatedBy: deps.userId, updatedAt: at });
      const hasTeams = state.dealTeamSettings.size > 0;
      const hasProjects = isProjectMember(state.modules.get(PROJECTS), user);
      if (!hasTeams && !hasProjects && territories() === state.territories) return;
      await deps.commit("member_left", () => {
        state.territories = territories();
        if (hasProjects) leaveProjects(deps.projects(), user);
        if (!hasTeams) return;
        state.dealTeamsLeft = new Map(state.dealTeamsLeft).set(user, at);
        const teams = new Map(state.preferredTeams);
        teams.delete(user);
        state.preferredTeams = teams;
      });
    },
    async setup() {
      const settings = activeTeams(state);
      return {
        active: settings !== undefined,
        preferred: settings?.preferred === true,
        roles: settings?.roles ?? [],
        manages: mayManage(await deps.access()),
      };
    },
    async preferredTeam() {
      return state.preferredTeams.get(deps.userId) ?? [];
    },
    async savePreferredTeam(input) {
      deps.assertPerson();
      const wanted = parsed(preferredTeamSchema, input);
      if (!settingsNow().preferred) throw new ConflictError(text("dealTeamPreferredOff"));
      if (!mayManage(await deps.access())) throw denied();
      const people = new Set(await deps.memberIds());
      await deps.commit("preferred_deal_team", () => {
        const settings = settingsNow();
        const kept = state.preferredTeams.get(deps.userId) ?? [];
        wanted.forEach((item, index) => {
          const same = kept.some((old) => old.user === item.user && old.role === item.role);
          if (item.user === deps.userId || (!people.has(item.user) && !same))
            throw refuse(`${index}.user`, "dealTeamPerson");
          if (wanted.findIndex(({ user }) => user === item.user) !== index)
            throw refuse(`${index}.user`, "dealTeamTwice");
          if (!activeRole(settings, item.role) && !same)
            throw refuse(`${index}.role`, "dealTeamRole");
        });
        const teams = new Map(state.preferredTeams);
        if (wanted.length) teams.set(deps.userId, wanted);
        else teams.delete(deps.userId);
        state.preferredTeams = teams;
      });
    },
  };

  /** Those of the caller's own team who can join a team right now. */
  function usable(
    settings: DealTeamSettings,
    people: ReadonlySet<string>,
    inside: ReadonlySet<string | null>,
  ): PreferredMember[] {
    return (state.preferredTeams.get(deps.userId) ?? []).filter(
      ({ user, role }) => people.has(user) && !inside.has(user) && activeRole(settings, role),
    );
  }
}

function checked(
  input: DealTeamSettingsInput,
  before: DealTeamSettings | undefined,
  layouts: readonly string[],
): Omit<DealTeamSettingsInput, "roles"> & { roles: readonly TeamRole[] } {
  const found: Record<string, ErrorText[]> = {};
  if (!input.layoutIds.every((id) => layouts.includes(id)))
    found.layoutIds = [text("dealTeamLayout")];
  const names = input.roles.map(({ name }) => foldCase(name));
  const stored = new Set(before?.roles.map(({ id }) => id));
  const ids = input.roles.flatMap(({ id }) => id ?? []);
  names.forEach((name, index) => {
    if (names.indexOf(name) !== index) found[`roles.${index}.name`] = [text("dealTeamRoleTaken")];
  });
  if (ids.some((id, index) => !stored.has(id) || ids.indexOf(id) !== index))
    found.roles = [text("invalidChange")];
  else if ([...stored].some((id) => !ids.includes(id))) found.roles = [text("dealTeamRoleKept")];
  else if (!input.roles.some(({ active }) => active)) found.roles = [text("dealTeamRoleNeeded")];
  for (const split of SPLIT_KINDS) {
    const total = sumOf(input.roles.map((role) => (role.active ? role[split] : 0)));
    if (input.splits[split] && total > SPLIT_LIMITS[split])
      found[split] = [text("dealTeamDefaults", { max: SPLIT_LIMITS[split] })];
  }
  if (Object.keys(found).length) throw new ValidationError(found);
  return {
    layoutIds: [...new Set(input.layoutIds)],
    preferred: input.preferred,
    splits: input.splits,
    roles: input.roles.map(({ id, ...role }) => ({ id: id ?? randomUUID(), ...role })),
  };
}

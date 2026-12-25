import { sql } from "drizzle-orm";
import { getAccessSnapshot } from "../access";
import { adminPermitted } from "../access-gate";
import { rowsOf } from "../approvals/shared";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  isAppError,
  parseInput,
  ValidationError,
} from "../errors";
import { copyTells } from "../masking/model";
import { governingMasking } from "../masking/store";
import { NotificationService } from "../notifications";
import { createFixtureContactReader } from "../portals/contacts";
import { portalGroupOf } from "../portals/group";
import { buildPortalMail, type PortalMailer } from "../portals/mail";
import { createRecordAccessChecker, moduleViewAllowed } from "../records/access-policy";
import type { FieldDefinition, RecordData, RecordInput } from "../records/contract";
import { createFixtureRecordService, type FixtureRecordService } from "../records/fixture";
import { fixtureSchemaCoordinator } from "../records/fixture/metadata-projection";
import { concealed } from "../records/fixture/unseen-errors";
import {
  DEAL_REGISTRATIONS,
  linkedId,
  PARTNER_COMPANIES,
  PARTNER_CONTACT_FIELD,
  PARTNER_CONTACTS,
  PARTNER_FIELD,
  REJECT_REASONS,
  type RejectReason,
} from "../records/partners";
import type { RecordWriteObserver } from "../records/write-observer";
import { listMemberIds, listMembers, withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { requirePartnerManager } from "./programs";
import {
  CONFLICT_FIELDS,
  CONFLICT_MODULES,
  type Conflict,
  conflictsOf,
  fits,
  MAPPING_REQUIRED,
  MAPPING_TARGETS,
  type MappingTarget,
  mapped,
  mappingFields,
  mappingSources,
  registrationSettingsSchema,
} from "./registration-model";
import { registrationSettingsIn } from "./registration-store";

export type RegistrationDecision =
  | {
      approve: true;
      /** An account that is there already; null makes a new one. */
      accountId: string | null;
      comment: string;
      /** The last change the reviewer has seen. */
      seen: string;
    }
  | { approve: false; reason: string; comment: string; seen: string };

export interface RegistrationReview {
  seen: string;
  customer: string;
  existing: boolean;
  conflicts: (Conflict & { name: string })[];
  /** Matches the reviewer has no access to. */
  concealed: number;
}

const COMMENT_MAX = 2000;
const notifications = new NotificationService();
const plain = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, { system: true, schema: fixtureSchemaCoordinator() });

/** Tells the reviewers of a new registration, once however often the write is delivered. */
export function registrationObserver(
  ctx: OrgContext,
  /** A partner sent it, so no member is told that they did it themselves. */
  { portal = false }: { portal?: boolean } = {},
): RecordWriteObserver {
  return {
    async assertEditable() {},
    async afterWrite({ module, kind, record }) {
      if (module !== DEAL_REGISTRATIONS || kind !== "create") return;
      const settings = await withOrg(ctx, (tx) => registrationSettingsIn(tx, ctx.orgId));
      const members = await listMemberIds(ctx.orgId);
      // Without a chosen reviewer who is still here, those who may always decide hear of it.
      let recipients = settings.reviewers.filter((id) => members.includes(id));
      if (!recipients.length) {
        const managers = await Promise.all(
          members.map(async (userId) => {
            const one = { ...ctx, userId, accessVersion: undefined } as OrgContext;
            return (await adminPermitted(one, "managePartners", getAccessSnapshot)) ? [userId] : [];
          }),
        );
        recipients = managers.flat();
      }
      await withOrg(ctx, async (tx) => {
        const known = rowsOf(
          await tx.execute(sql`SELECT 1 FROM notifications
            WHERE organization_id = ${ctx.orgId} AND kind = 'deal_registration'
              AND subject ->> 'recordId' = ${record.id} LIMIT 1`),
        );
        if (known.length) return;
        await notifications.notify(tx, ctx.orgId, {
          recipients,
          kind: "deal_registration",
          subject: { recordModule: DEAL_REGISTRATIONS, recordId: record.id },
          actorUserId: portal ? null : ctx.userId,
        });
      });
    },
  };
}

export interface PartnerRegistrationsDeps {
  /** The records as this person may read them. */
  reader(ctx: OrgContext): Pick<FixtureRecordService, "get" | "list">;
  /** Writes for the organization, with everything that reacts to a write. */
  writer(ctx: OrgContext): Pick<FixtureRecordService, "decideRegistration">;
  mailer: PortalMailer;
  appUrl: string;
}

export function createPartnerRegistrations(deps: PartnerRegistrationsDeps) {
  const settingsOf = (ctx: OrgContext) =>
    withOrg(ctx, (tx) => registrationSettingsIn(tx, ctx.orgId));
  const mayDecide = async (ctx: OrgContext) =>
    (await adminPermitted(ctx, "managePartners", getAccessSnapshot)) ||
    (await settingsOf(ctx)).reviewers.includes(ctx.userId);
  /** A registration the person can open; `shown` is it without what they may not read. */
  const waiting = async (ctx: OrgContext, id: string) => {
    const shown = await deps.reader(ctx).get(DEAL_REGISTRATIONS, id);
    if (!(await mayDecide(ctx))) throw new ForbiddenError(undefined, "permission_denied");
    const record = await plain(ctx).get(DEAL_REGISTRATIONS, id);
    if (record.fields.Status !== "Under Review") throw decided();
    return { record, shown };
  };
  const decided = () =>
    new ConflictError(
      errorText("registrationDecided", "A decided deal registration can no longer change."),
    );
  const fieldsOf = async (ctx: OrgContext) => {
    const service = plain(ctx);
    const [registration, Accounts, Deals] = await Promise.all(
      [DEAL_REGISTRATIONS, "Accounts", "Deals"].map(
        async (module) => (await service.getModule(module)).fields,
      ),
    );
    return { registration, Accounts, Deals } as Record<
      MappingTarget | "registration",
      readonly FieldDefinition[]
    >;
  };

  /** Who gets what a registration becomes: its owner, else that of the partner, else the reviewer. */
  const ownerFor = async (ctx: OrgContext, registration: RecordData): Promise<string> => {
    const members = await listMemberIds(ctx.orgId);
    const stays = (owner: unknown): owner is string =>
      typeof owner === "string" && members.includes(owner);
    if (stays(registration.fields.Owner)) return registration.fields.Owner;
    const id = linkedId(registration.fields[PARTNER_FIELD], PARTNER_COMPANIES);
    const [company] = id
      ? await plain(ctx).readAll(PARTNER_COMPANIES, {
          fields: ["Owner"],
          filters: { field: "id", comparator: "equal", value: id },
        })
      : [];
    return stays(company?.fields.Owner) ? company.fields.Owner : ctx.userId;
  };

  /** Tells the partner that something was decided; what, it reads in the portal. */
  async function tellPartner(ctx: OrgContext, registration: RecordData) {
    const contact = linkedId(registration.fields[PARTNER_CONTACT_FIELD], PARTNER_CONTACTS);
    if (!contact) return;
    const company = linkedId(registration.fields[PARTNER_FIELD], PARTNER_COMPANIES);
    const login = await withOrg(ctx, async (tx) => {
      const [row] = rowsOf(
        await tx.execute(sql`SELECT identities.email, portals.id, portals.name, portals.slug,
              portals.default_language
            FROM portal_identities identities
            JOIN portals ON portals.organization_id = identities.organization_id
              AND portals.id = identities.portal_id
            WHERE identities.organization_id = ${ctx.orgId}
              AND identities.record_module = ${PARTNER_CONTACTS}
              AND identities.record_id = ${contact} AND identities.status = 'active'
              AND portals.status = 'active'`),
      );
      if (!row) return null;
      // Only who can still open the registration in the portal hears of it.
      const group = await portalGroupOf(
        tx,
        {
          organizationId: ctx.orgId,
          portalId: String(row.id),
          recordModule: PARTNER_CONTACTS,
          recordId: contact,
          userTypeId: null,
        },
        createFixtureContactReader(fixtureSchemaCoordinator()),
      );
      return group?.contact.companyId === company ? row : null;
    });
    const from = login ? await deps.mailer.resolveSender(ctx.orgId) : null;
    if (!login || !from) return;
    await deps.mailer.deliver(ctx.orgId, {
      idempotencyKey: `registration:${registration.id}`,
      kind: "registration",
      from,
      to: String(login.email),
      ...buildPortalMail({
        kind: "registration",
        portalName: String(login.name),
        link: `${new URL(deps.appUrl).origin}/portal/${login.slug}/${DEAL_REGISTRATIONS}/${registration.id}`,
        language: String(login.default_language),
      }),
    });
  }

  return {
    /** The settings with what their form offers. */
    async settings(ctx: OrgContext) {
      await requirePartnerManager(ctx);
      const [settings, fields, members] = await Promise.all([
        settingsOf(ctx),
        fieldsOf(ctx),
        listMembers(ctx),
      ]);
      const here = new Set(members.map(({ userId }) => userId));
      return {
        // Who left cannot be chosen, and would keep the form from being saved.
        settings: { ...settings, reviewers: settings.reviewers.filter((id) => here.has(id)) },
        sources: mappingSources(fields.registration),
        targets: {
          Accounts: mappingFields("Accounts", fields.Accounts),
          Deals: mappingFields("Deals", fields.Deals),
        },
        people: members
          .map(({ userId, name, email }) => ({ id: userId, name: name || email }))
          .sort((a, b) => a.name.localeCompare(b.name, "tr")),
      };
    },

    async saveSettings(ctx: OrgContext, raw: unknown): Promise<void> {
      await requirePartnerManager(ctx);
      const input = parseInput(registrationSettingsSchema, raw);
      const fields = await fieldsOf(ctx);
      const sources = new Map(mappingSources(fields.registration).map((f) => [f.apiName, f]));
      const masked = (await governingMasking(ctx))?.fields;
      for (const target of MAPPING_TARGETS) {
        const targets = new Map(mappingFields(target, fields[target]).map((f) => [f.apiName, f]));
        for (const [to, from] of Object.entries(input.mapping[target])) {
          const [a, b] = [sources.get(from), targets.get(to)];
          if (!a || !b || !fits(a, b))
            throw new ValidationError({ [`mapping.${target}.${to}`]: ["invalid"] });
          // A reviewer who only sees the mask could read the value in the account or the deal.
          if (copyTells(masked, [DEAL_REGISTRATIONS, from], [target, to]))
            throw new ValidationError({ [`mapping.${target}.${to}`]: ["masked"] });
        }
        for (const name of MAPPING_REQUIRED[target])
          if (!input.mapping[target][name])
            throw new ValidationError({ [`mapping.${target}.${name}`]: ["required"] });
      }
      const members = new Set(await listMemberIds(ctx.orgId));
      if (input.reviewers.some((id) => !members.has(id)))
        throw new ValidationError({ reviewers: ["gone"] });
      await withOrg(ctx, (tx) =>
        tx.execute(sql`INSERT INTO partner_settings (organization_id, registration, updated_by)
          VALUES (${ctx.orgId}, ${JSON.stringify(input)}::jsonb, ${ctx.userId})
          ON CONFLICT (organization_id) DO UPDATE SET registration = EXCLUDED.registration,
            updated_by = EXCLUDED.updated_by, updated_at = now()`),
      );
    },

    /**
     * What a reviewer looks at before deciding; null when this person decides nothing here, or
     * nothing is left to decide.
     */
    async review(ctx: OrgContext, id: string): Promise<RegistrationReview | null> {
      let found: Awaited<ReturnType<typeof waiting>>;
      try {
        found = await waiting(ctx, id);
      } catch (error) {
        if (isAppError(error)) return null;
        throw error;
      }
      const { record: registration, shown } = found;
      const settings = await settingsOf(ctx);
      const service = plain(ctx);
      const rows = Object.fromEntries(
        await Promise.all(
          CONFLICT_MODULES.map(async (module) => [
            module,
            await service.readAll(module, { fields: CONFLICT_FIELDS[module] }),
          ]),
        ),
      );
      const all = conflictsOf(registration, settings, rows);
      const reader = deps.reader(ctx);
      const seen = await Promise.all(
        all.slice(0, 50).map(async (one) => {
          try {
            const { fields } = await reader.get(one.module, one.id);
            const name =
              one.module === "Accounts"
                ? fields.Account_Name
                : one.module === "Deals"
                  ? fields.Deal_Name
                  : one.module === "Contacts"
                    ? fields.Full_Name
                    : fields.Registration_Name;
            return [{ ...one, name: String(name ?? "") }];
          } catch (error) {
            if (isAppError(error)) return [];
            throw error;
          }
        }),
      );
      const conflicts = seen.flat();
      return {
        seen: String(registration.fields.Modified_Time ?? ""),
        customer: String(shown.fields.Customer_Company ?? ""),
        existing: registration.fields.Customer_Type === "Existing Customer",
        conflicts,
        concealed: all.length - conflicts.length,
      };
    },

    /** Accounts the reviewer may link the deal to. */
    async findAccounts(ctx: OrgContext, query: string): Promise<{ id: string; name: string }[]> {
      if (!(await mayDecide(ctx))) throw new ForbiddenError(undefined, "permission_denied");
      const search = String(query ?? "").trim();
      const page = await deps.reader(ctx).list("Accounts", {
        page: 1,
        perPage: 20,
        ...(search
          ? { filters: { field: "Account_Name", comparator: "contains", value: search } }
          : {}),
      } as never);
      return page.records.map(({ id, fields }) => ({
        id,
        name: String(fields.Account_Name ?? ""),
      }));
    },

    /** Approves a registration into a deal of the partner, or rejects it with a reason. */
    async decide(ctx: OrgContext, id: string, decision: RegistrationDecision): Promise<void> {
      const { record: registration } = await waiting(ctx, id);
      if (String(registration.fields.Modified_Time ?? "") !== decision.seen)
        throw new ConflictError(
          errorText(
            "registrationChanged",
            "This deal registration has changed. Look at it again before you decide.",
          ),
        );
      const comment = String(decision.comment ?? "").trim();
      if (comment.length > COMMENT_MAX) throw new ValidationError({ comment: ["tooLong"] });
      const writer = deps.writer(ctx);
      if (!decision.approve) {
        if (!REJECT_REASONS.includes(decision.reason as RejectReason))
          throw new ValidationError({ reason: ["required"] });
        await writer.decideRegistration(id, {
          seen: decision.seen,
          comment,
          reason: decision.reason as RejectReason,
        });
      } else {
        if (decision.accountId) await deps.reader(ctx).get("Accounts", decision.accountId);
        else if (registration.fields.Customer_Type === "Existing Customer")
          throw new ValidationError({ account: ["required"] });
        const [{ mapping }, fields, owner] = await Promise.all([
          settingsOf(ctx),
          fieldsOf(ctx),
          ownerFor(ctx, registration),
        ]);
        const make = (target: MappingTarget): RecordInput => ({
          ...mapped(registration.fields, mapping[target], fields[target]),
          Owner: owner,
        });
        await writer
          .decideRegistration(id, {
            seen: decision.seen,
            comment,
            account: decision.accountId ? { id: decision.accountId } : { create: make("Accounts") },
            deal: make("Deals"),
          })
          .catch(async (error: unknown) => {
            // The organization wrote, but the reviewer reads the refusal.
            const snapshot = await getAccessSnapshot(ctx);
            const access = createRecordAccessChecker(snapshot);
            const unseen = (["Accounts", "Deals"] as const).flatMap((module) =>
              fields[module]
                .map(({ apiName }) => apiName)
                .filter(
                  (name) =>
                    !moduleViewAllowed(snapshot, module) || access.absentFields(module).has(name),
                ),
            );
            throw concealed(error, (name) => !unseen.includes(name));
          });
      }
      try {
        await tellPartner(ctx, registration);
      } catch (error) {
        // The decision stands and the portal shows it.
        console.error("The partner was not told about a decided registration", error);
      }
    },
  };
}
export type PartnerRegistrations = ReturnType<typeof createPartnerRegistrations>;

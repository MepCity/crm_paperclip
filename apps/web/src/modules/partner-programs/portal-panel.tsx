"use client";

import { formatDateTime } from "@crm/core/format";
import type { PartnerPortalGroup, PartnerPortalUser, PartnerPortalView } from "@crm/core/partners";
import {
  isPortalExposable,
  isPortalWritable,
  moduleFields,
  PARTNER_PORTAL_LIMIT,
  PARTNER_PORTAL_MODULES,
  PARTNER_PORTAL_RULES,
  type PartnerPortalModule,
  type PortalModuleConfig,
  type PortalModules,
  registrationMustHave,
} from "@crm/core/portals/matrix";
import { isCalculated } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { Choice } from "@/modules/automation-rules/controls";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER } from "@/modules/functions/shared";
import {
  invitePartner,
  type PartnerUserAction,
  partnerLink,
  partnerUserAction,
  savePortalByTier,
  savePortalGroup,
} from "./portal-actions";
import { FormDialog, Problem } from "./shared";

const REGISTRATIONS = "Deal_Registrations";
/** What a partner reads about its registration, apart from what it filled in itself. */
const ANSWERS = ["Status", "Reject_Reason", "Reviewed_Time", "Registered_Deal"];

const offered = (module: PartnerPortalModule) =>
  moduleFields(module).filter(
    (field) =>
      isPortalExposable(field, module, "Partner_Contacts") &&
      !field.subform &&
      !isCalculated(field) &&
      field.views.view,
  );

/** What a module starts with when it is switched on. */
function firstConfig(module: PartnerPortalModule): PortalModuleConfig {
  const registers = module === REGISTRATIONS;
  return {
    enabled: true,
    scope: "contact",
    actions: { view: true, ...(registers ? { create: true, edit: true } : {}) },
    fields: offered(module).flatMap((field): PortalModuleConfig["fields"] => {
      const { apiName } = field;
      if (registers && isPortalWritable(field, module)) return [{ apiName, mode: "edit" }];
      const shown = registers ? ANSWERS.includes(apiName) : field.views.quickCreate;
      return shown ? [{ apiName, mode: "read" }] : [];
    }),
  };
}

/** The portal side of a program: what its partners see, and who of them may sign in. */
export function PartnerPortalPanel({
  orgSlug,
  programId,
  tiered,
  view,
}: {
  orgSlug: string;
  programId: string;
  tiered: boolean;
  view: PartnerPortalView;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const [chosen, setChosen] = useState(view.groups[0]?.tierId ?? "");
  if (!view.portal)
    return (
      <p className="text-sm text-text">
        {t("partners.portal.missing")}{" "}
        <Link href={`/crm/${orgSlug}/settings/portals`}>{t("partners.portal.openSettings")}</Link>
      </p>
    );
  const group = view.groups.find((one) => (one.tierId ?? "") === chosen) ?? view.groups[0];
  return (
    <div className="space-y-6">
      <p className="text-sm text-text">
        {t("partners.portal.address")}:{" "}
        <Link href={`/portal/${view.portal.slug}/login`}>{`/portal/${view.portal.slug}`}</Link>
      </p>
      {!view.portal.active && <p className="text-sm text-danger">{t("partners.portal.closed")}</p>}
      <Problem result={result} />
      <section className="space-y-3" aria-label={t("partners.portal.sees")}>
        <h4 className="font-semibold text-text">{t("partners.portal.sees")}</h4>
        <p className="text-sm text-text-muted">{t("partners.portal.seesHelp")}</p>
        <div className="flex flex-wrap items-end gap-4">
          {tiered && (
            <Choice
              label={t("partners.portal.per")}
              value={view.byTier ? "tier" : "program"}
              options={[
                { id: "program", label: t("partners.portal.perProgram") },
                { id: "tier", label: t("partners.portal.perTier") },
              ]}
              onChange={async (value) => {
                setResult(
                  await savePortalByTier(orgSlug, programId, value === "tier").catch(
                    () => NO_ANSWER,
                  ),
                );
                router.refresh();
              }}
            />
          )}
          {view.byTier && (
            <Choice
              label={t("partners.program.partner.tier")}
              value={group?.tierId ?? ""}
              options={view.groups.map((one) => ({ id: one.tierId ?? "", label: one.tier }))}
              onChange={setChosen}
            />
          )}
        </div>
        {group && (
          <GroupEditor
            key={group.tierId ?? "program"}
            orgSlug={orgSlug}
            programId={programId}
            group={group}
          />
        )}
      </section>
      <Users orgSlug={orgSlug} programId={programId} view={view} />
    </div>
  );
}

function GroupEditor({
  orgSlug,
  programId,
  group,
}: {
  orgSlug: string;
  programId: string;
  group: PartnerPortalGroup;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const metadata = useMetadataDisplayAdapter();
  const [modules, setModules] = useState<PortalModules>(group.modules);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const on = PARTNER_PORTAL_MODULES.filter((module) => modules[module]?.enabled);
  const mustHave = new Set(registrationMustHave());
  const change = (module: PartnerPortalModule, config: PortalModuleConfig | undefined) => {
    setResult(null);
    setModules(({ [module]: _, ...rest }) => (config ? { ...rest, [module]: config } : rest));
  };
  return (
    <div className="space-y-3">
      {!group.saved && <p className="text-sm text-danger">{t("partners.portal.unsaved")}</p>}
      <p className="text-sm text-text-muted">
        {t("partners.portal.modules", { count: PARTNER_PORTAL_LIMIT })}
      </p>
      {PARTNER_PORTAL_MODULES.map((module) => {
        const config = modules[module]?.enabled ? modules[module] : undefined;
        const label = metadata.getModulePlural(module);
        const actions: readonly string[] = PARTNER_PORTAL_RULES[module];
        const act = (action: "create" | "edit", value: boolean) => {
          if (!config) return;
          const next = { ...config.actions, [action]: value };
          const needed = module === REGISTRATIONS && next.create ? mustHave : new Set<string>();
          const kept = config.fields.map((field) => ({
            ...field,
            mode: next.create || next.edit ? field.mode : ("read" as const),
          }));
          change(module, {
            ...config,
            actions: next,
            fields: [
              ...kept.filter((field) => !needed.has(field.apiName)),
              ...[...needed].map((apiName) => ({ apiName, mode: "edit" as const })),
            ],
          });
        };
        return (
          <div key={module} className="space-y-2 rounded-md border border-border p-3">
            <div className="flex flex-wrap items-center gap-6">
              <Checkbox
                label={label}
                isSelected={Boolean(config)}
                isDisabled={!config && on.length >= PARTNER_PORTAL_LIMIT}
                onChange={(value) => change(module, value ? firstConfig(module) : undefined)}
              />
              {config &&
                (["create", "edit"] as const)
                  .filter((action) => actions.includes(action))
                  .map((action) => (
                    <Checkbox
                      key={action}
                      label={t(`partners.portal.${action}`)}
                      aria-label={`${label}: ${t(`partners.portal.${action}`)}`}
                      isSelected={config.actions[action] === true}
                      onChange={(value) => act(action, value)}
                    />
                  ))}
            </div>
            {config && module === "Partner_Contacts" && config.actions.edit && (
              <p className="text-sm text-text-muted">{t("partners.portal.ownContact")}</p>
            )}
            {config && (
              <details>
                <summary className="cursor-pointer text-sm text-text">
                  {t("partners.portal.fields", { count: config.fields.length })}
                </summary>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {offered(module).map((field) => {
                    const { apiName } = field;
                    const name = metadata.getFieldLabel(module, field);
                    const mode = config.fields.find((one) => one.apiName === apiName)?.mode;
                    const writable =
                      Boolean(config.actions.create || config.actions.edit) &&
                      isPortalWritable(field, module);
                    const needed =
                      module === REGISTRATIONS && config.actions.create && mustHave.has(apiName);
                    return (
                      <div key={apiName} className="flex items-center justify-between gap-2">
                        <span className="text-sm text-text">{name}</span>
                        <Choice
                          hideLabel
                          label={`${label}: ${name}`}
                          value={mode ?? "hidden"}
                          options={[
                            ...(needed
                              ? []
                              : [
                                  { id: "hidden" as const, label: t("partners.portal.hidden") },
                                  { id: "read" as const, label: t("partners.portal.read") },
                                ]),
                            ...(writable
                              ? [{ id: "edit" as const, label: t("partners.portal.write") }]
                              : []),
                          ]}
                          onChange={(value) =>
                            change(module, {
                              ...config,
                              fields: [
                                ...config.fields.filter((one) => one.apiName !== apiName),
                                ...(value === "hidden" ? [] : [{ apiName, mode: value }]),
                              ],
                            })
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              </details>
            )}
          </div>
        );
      })}
      <Problem result={result} />
      {result?.ok && (
        <p role="status" className="text-sm text-success">
          {t("partners.portal.saved")}
        </p>
      )}
      <Button
        isPending={pending}
        onPress={async () => {
          setPending(true);
          // In the order of the module, so that the pages of the portal show them that way.
          const ordered = Object.fromEntries(
            on.map((module) => {
              const config = modules[module] as PortalModuleConfig;
              const modes = new Map(config.fields.map((field) => [field.apiName, field]));
              return [
                module,
                { ...config, fields: offered(module).flatMap((f) => modes.get(f.apiName) ?? []) },
              ];
            }),
          );
          setResult(
            await savePortalGroup(orgSlug, programId, group.tierId, ordered).catch(() => NO_ANSWER),
          );
          setPending(false);
          router.refresh();
        }}
      >
        {t("common.actions.save")}
      </Button>
    </div>
  );
}

function Users({
  orgSlug,
  programId,
  view,
}: {
  orgSlug: string;
  programId: string;
  view: PartnerPortalView;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const router = useRouter();
  const [inviting, setInviting] = useState(false);
  const [contact, setContact] = useState("");
  const [pending, setPending] = useState("");
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const [link, setLink] = useState<{ id: string; url: string | null } | null>(null);
  const showLink = async (id: string) => {
    const answer = await partnerLink(orgSlug, id).catch(() => NO_ANSWER);
    setLink({ id, url: answer.ok ? answer.value : null });
  };
  const run = async (user: PartnerPortalUser, action: PartnerUserAction) => {
    setPending(user.id);
    setLink(null);
    const answer = await partnerUserAction(orgSlug, user.id, action).catch(() => NO_ANSWER);
    setResult(answer);
    if (answer.ok && (action === "reinvite" || action === "reset")) await showLink(user.id);
    setPending("");
    router.refresh();
  };
  const options = view.contacts.filter((one) => one.email);
  return (
    <section className="space-y-3" aria-label={t("partners.portal.users")}>
      <h4 className="font-semibold text-text">{t("partners.portal.users")}</h4>
      <p className="text-sm text-text-muted">{t("partners.portal.usersHelp")}</p>
      <Button
        isDisabled={!options.length}
        onPress={() => {
          setContact(options[0]?.id ?? "");
          setInviting(true);
        }}
      >
        {t("partners.portal.invite")}
      </Button>
      <Problem result={result} />
      {link && (
        <div role="status" className="space-y-1 rounded-md border border-border p-3 text-sm">
          <p className="text-text">
            {t(link.url ? "partners.portal.linkHelp" : "partners.portal.linkMailed")}
          </p>
          {link.url && <p className="break-all font-mono text-text">{link.url}</p>}
        </div>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("partners.portal.contact")}</TableHead>
            <TableHead>{t("partners.program.partner.company")}</TableHead>
            <TableHead>{t("partners.program.status")}</TableHead>
            <TableHead>{t("partners.portal.lastLogin")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("partners.program.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={5} emptyMessage={t("partners.portal.noUsers")}>
          {view.users.map((user) => {
            const actions: PartnerUserAction[] =
              user.status === "disabled"
                ? ["enable"]
                : [user.status === "invited" ? "reinvite" : "reset", "disable"];
            return (
              <TableRow key={user.id}>
                <TableCell>
                  <p>{user.displayName}</p>
                  <p className="text-sm text-text-muted">{user.email}</p>
                </TableCell>
                <TableCell>{user.company}</TableCell>
                <TableCell>
                  <p>{t(`partners.portal.status.${user.status}`)}</p>
                  {!user.open && <p className="text-sm text-danger">{t("partners.portal.shut")}</p>}
                </TableCell>
                <TableCell>
                  {user.lastLoginAt ? formatDateTime(user.lastLoginAt, format) : ""}
                </TableCell>
                <TableCell>
                  <div className="flex justify-end gap-2">
                    {actions.map((action) => (
                      <Button
                        key={action}
                        variant="ghost"
                        size="compact"
                        isDisabled={pending === user.id}
                        aria-label={`${t(`partners.portal.action.${action}`)}: ${user.displayName}`}
                        onPress={() => void run(user, action)}
                      >
                        {t(`partners.portal.action.${action}`)}
                      </Button>
                    ))}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {inviting && (
        <FormDialog
          title={t("partners.portal.invite")}
          confirm={t("partners.portal.invite")}
          ready={Boolean(contact)}
          onSave={() => invitePartner(orgSlug, programId, contact)}
          onClose={() => setInviting(false)}
          onSaved={(id) => {
            setInviting(false);
            setResult(null);
            void showLink(id);
            router.refresh();
          }}
        >
          <Choice
            label={t("partners.portal.contact")}
            value={contact}
            options={options.map((one) => ({
              id: one.id,
              label: `${one.name} (${one.email}), ${one.company}`,
            }))}
            onChange={setContact}
          />
        </FormDialog>
      )}
    </section>
  );
}

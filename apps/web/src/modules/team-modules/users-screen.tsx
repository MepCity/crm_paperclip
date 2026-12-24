"use client";

import type { TeamMember } from "@crm/core/access";
import { TEAM_LIMITS, TEAM_PROFILES, type TeamProfile } from "@crm/core/access/team-model";
import { foldCase } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { MultiSelect } from "@/components/ui/multi-select";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { Choice, controlClass } from "@/modules/automation-rules/controls";
import { problemsOf } from "@/modules/home-pages/share-dialog";
import { ModuleFrame } from "@/modules/settings-modules/module-frame";
import { type Answer, giveTeamProfile, takeOutOfTeamModule } from "./actions";

const SHOWN = 100;

/** Who is in one team module, and with which of its profiles. */
export function TeamUsersScreen({
  orgSlug,
  module,
  members,
  candidates,
}: {
  orgSlug: string;
  module: string;
  members: readonly TeamMember[];
  candidates: readonly { id: string; name: string; email: string; inTeamspace: boolean }[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const text = (key: string) => t(`teamModules.users.${key}` as MessageKey);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [profile, setProfile] = useState<TeamProfile>("member");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(SHOWN);
  const [removing, setRemoving] = useState<TeamMember | null>(null);
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const profiles = TEAM_PROFILES.map((id) => ({
    id,
    label: t(`teamModules.profiles.names.${id}`),
  }));
  const outsiders = candidates.some(({ id, inTeamspace }) => !inTeamspace && chosen.includes(id));
  const needle = foldCase(query.trim());
  const matching = members.filter(
    ({ name, email }) => foldCase(name).includes(needle) || foldCase(email).includes(needle),
  );

  async function run(work: Promise<Answer<void>>): Promise<boolean> {
    setBusy(true);
    setProblems([]);
    const result = await work.catch(() => null);
    setBusy(false);
    if (!result?.ok)
      setProblems(
        result?.error.status === "error" ? problemsOf(result.error) : [t("common.error")],
      );
    router.refresh();
    return result?.ok === true;
  }

  return (
    <ModuleFrame orgSlug={orgSlug} module={module} page="users">
      <div className="space-y-6 p-6" data-team-users>
        <div className="space-y-1">
          <p className="text-sm text-text-muted">{text("help")}</p>
          <p className="text-sm text-text">
            {t("teamModules.users.count", {
              users: members.length,
              maxUsers: TEAM_LIMITS.users,
              administrators: members.filter((one) => one.profile === "administrator").length,
              maxAdministrators: TEAM_LIMITS.administrators,
            })}
          </p>
        </div>
        {problems.length > 0 && !removing && (
          <ul role="alert" className="text-sm text-danger">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}
        <section aria-label={text("add")} className="space-y-2">
          <h2 className="text-lg font-semibold text-text">{text("add")}</h2>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-80">
              <MultiSelect
                variant="users"
                label={text("choose")}
                placeholder={text("choose")}
                options={candidates.map(({ id, name, email, inTeamspace }) => ({
                  id,
                  label: name,
                  detail: inTeamspace ? email : `${email} · ${text("outside")}`,
                }))}
                value={chosen}
                onChange={setChosen}
                statusMessage={candidates.length ? undefined : text("allAdded")}
              />
            </div>
            <Choice
              label={text("profile")}
              value={profile}
              options={profiles}
              onChange={setProfile}
            />
            <Button
              isDisabled={busy || !chosen.length || (outsiders && profile !== "requester")}
              onPress={async () => {
                if (await run(giveTeamProfile(orgSlug, module, chosen, profile))) setChosen([]);
              }}
            >
              {text("addButton")}
            </Button>
          </div>
          {outsiders && <p className="text-sm text-text-muted">{text("outsideHelp")}</p>}
        </section>
        <section aria-label={text("title")} className="space-y-3">
          <input
            type="search"
            className={`${controlClass} w-72`}
            aria-label={text("search")}
            placeholder={text("search")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border">
                {[text("user"), text("email"), text("profile"), ""].map((head) => (
                  <th key={head} scope="col" className="py-2 font-semibold text-text">
                    {head || <span className="sr-only">{text("remove")}</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {!matching.length && (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-text-muted">
                    {text("none")}
                  </td>
                </tr>
              )}
              {matching.slice(0, shown).map((member) => (
                <tr key={member.userId} className="border-b border-border last:border-0">
                  <td className="py-2 text-text">
                    {member.name}
                    {!member.inTeamspace && member.profile !== "requester" && (
                      <span className="block text-text-muted">{text("lost")}</span>
                    )}
                  </td>
                  <td className="py-2 text-text-muted">{member.email}</td>
                  <td className="py-2">
                    <select
                      className={controlClass}
                      aria-label={t("teamModules.users.profileOf", { name: member.name })}
                      disabled={busy}
                      value={member.profile}
                      onChange={(event) =>
                        void run(
                          giveTeamProfile(
                            orgSlug,
                            module,
                            [member.userId],
                            event.target.value as TeamProfile,
                          ),
                        )
                      }
                    >
                      {profiles.map(({ id, label }) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      isDisabled={busy}
                      aria-label={t("teamModules.users.removeNamed", { name: member.name })}
                      onPress={() => {
                        setProblems([]);
                        setRemoving(member);
                      }}
                    >
                      {text("remove")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {matching.length > shown && (
            <Button variant="secondary" onPress={() => setShown(shown + SHOWN)}>
              {t("teamModules.requests.more")}
            </Button>
          )}
        </section>
      </div>
      {removing && (
        <ConfirmDialog
          tone="danger"
          isOpen
          onOpenChange={(open) => !open && setRemoving(null)}
          title={text("removeTitle")}
          message={t("teamModules.users.removeText", { name: removing.name })}
          confirmLabel={text("remove")}
          cancelLabel={t("common.actions.cancel")}
          busy={busy}
          errorMessage={problems[0] ?? null}
          onConfirm={async () => {
            if (await run(takeOutOfTeamModule(orgSlug, module, removing.userId))) setRemoving(null);
          }}
        />
      )}
    </ModuleFrame>
  );
}

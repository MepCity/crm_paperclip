"use client";

import { formatCurrency, formatNumberInput } from "@crm/core/format";
import type { RecordData } from "@crm/core/records";
import {
  defaultSplit,
  OWNER_ROLE,
  SPLIT_KINDS,
  SPLIT_LIMITS,
  type SplitKind,
  type SplitShare,
  sumOf,
  type TeamLine,
  type TeamMemberInput,
} from "@crm/core/records/deal-team";
import { useState } from "react";
import { useReportRelatedCount } from "@/components/records/detail/related-counts";
import { changeError } from "@/components/records/territories/territory-card";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { amountCurrencyCode, recordFormat } from "@/lib/records/record-format";
import { emptyMember, type MemberDraft, MemberFields, type ShareDraft } from "./member-fields";
import { type DealTeam, useChangeDealTeam, useDealTeam } from "./use-deal-team";

/** What is typed as it is sent: text that is no number is refused by the server. */
const shareOf = (draft: ShareDraft | null): SplitShare | null =>
  draft && { by: draft.by, value: typeof draft.value === "number" ? draft.value : -1 };
const inputOf = (draft: MemberDraft, splits: DealTeam["splits"]): TeamMemberInput => ({
  ...{ user: draft.user, role: draft.role, access: draft.access },
  ...(splits.revenue ? { revenue: shareOf(draft.revenue) } : {}),
  ...(splits.overlay ? { overlay: shareOf(draft.overlay) } : {}),
});
const complete = ({ user, role }: MemberDraft) => user !== "" && role !== "";

function AddDialog({
  dealId,
  team,
  split,
  onClose,
}: {
  dealId: string;
  team: DealTeam;
  /** The section it was opened from. */
  split: SplitKind | null;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const change = useChangeDealTeam(dealId);
  const [error, setError] = useState<string | null>(null);
  const first: MemberDraft = {
    ...emptyMember,
    ...(split ? { [split]: { by: "percent", value: 0 } } : {}),
  };
  const [rows, setRows] = useState<readonly { key: number; draft: MemberDraft }[]>([
    { key: 0, draft: first },
  ]);
  const candidates = team.people.filter(({ id }) => team.candidates.includes(id));
  const free = (own: string) =>
    candidates.filter(({ id }) => id === own || !rows.some(({ draft }) => draft.user === id));

  async function submit() {
    setError(null);
    try {
      await change.mutateAsync({
        kind: "add",
        members: rows.map(({ draft }) => inputOf(draft, team.splits)),
      });
      onClose();
    } catch (refused) {
      setError(changeError(refused, t("common.error")));
    }
  }
  const noRoles = !team.roles.some(({ active }) => active);
  return (
    <DialogTrigger isOpen onOpenChange={(open) => !open && !change.isPending && onClose()}>
      <Dialog title={t("dealTeams.card.add")}>
        <div className="space-y-4">
          {(candidates.length === 0 || noRoles) && (
            <p className="text-md text-text-muted">
              {t(noRoles ? "dealTeams.card.noRoles" : "dealTeams.card.nobodyLeft")}
            </p>
          )}
          {candidates.length > 0 && !noRoles && (
            <div className="max-h-96 space-y-4 overflow-y-auto pr-1">
              {rows.map(({ key, draft }, index) => (
                <div key={key} className="space-y-2 border-b border-border pb-4 last:border-b-0">
                  <MemberFields
                    number={index + 1}
                    draft={draft}
                    people={free(draft.user)}
                    roles={team.roles}
                    splits={team.splits}
                    isDisabled={change.isPending}
                    onChange={(next) =>
                      setRows(rows.map((row) => (row.key === key ? { key, draft: next } : row)))
                    }
                  />
                  {rows.length > 1 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("dealTeams.card.removeRow", { number: index + 1 })}
                      onPress={() => setRows(rows.filter((row) => row.key !== key))}
                    >
                      {t("dealTeams.card.remove")}
                    </Button>
                  )}
                </div>
              ))}
              {rows.length < candidates.length && (
                <Button
                  variant="secondary"
                  size="sm"
                  onPress={() =>
                    setRows([...rows, { key: (rows.at(-1)?.key ?? 0) + 1, draft: first }])
                  }
                >
                  {t("dealTeams.card.addRow")}
                </Button>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" isDisabled={change.isPending} onPress={onClose}>
              {t("dealTeams.cancel")}
            </Button>
            <Button
              isDisabled={
                change.isPending || noRoles || !rows.every(({ draft }) => complete(draft))
              }
              onPress={() => void submit()}
            >
              {t(change.isPending ? "dealTeams.saving" : "dealTeams.save")}
            </Button>
          </div>
        </div>
      </Dialog>
    </DialogTrigger>
  );
}

function EditDialog({
  dealId,
  team,
  user,
  name,
  onClose,
}: {
  dealId: string;
  team: DealTeam;
  user: string;
  name: string;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const change = useChangeDealTeam(dealId);
  const [error, setError] = useState<string | null>(null);
  const lines = team.lines.filter((line) => line.user === user && line.role !== OWNER_ROLE);
  const shareIn = (split: SplitKind): ShareDraft | null => {
    const line = lines.find((item) => item.split === split);
    if (!line) return null;
    return line.by === "amount"
      ? { by: "amount", value: line.amount }
      : { by: "percent", value: line.percent };
  };
  const [draft, setDraft] = useState<MemberDraft>({
    ...{ user, role: lines[0]?.role ?? "" },
    access: lines[0]?.access === "read_write" ? "read_write" : "read",
    ...{ revenue: shareIn("revenue"), overlay: shareIn("overlay") },
  });
  const [before] = useState(draft);

  async function submit() {
    setError(null);
    const input = inputOf(draft, team.splits);
    // A share nobody touched keeps all its decimals.
    for (const split of SPLIT_KINDS)
      if (JSON.stringify(draft[split]) === JSON.stringify(before[split])) delete input[split];
    try {
      await change.mutateAsync({ kind: "change", member: input });
      onClose();
    } catch (refused) {
      setError(changeError(refused, t("common.error")));
    }
  }
  return (
    <DialogTrigger isOpen onOpenChange={(open) => !open && !change.isPending && onClose()}>
      <Dialog title={t("dealTeams.card.editTitle")}>
        <div className="space-y-4">
          <p className="text-md font-semibold text-text">{name}</p>
          <MemberFields
            number={1}
            draft={draft}
            roles={team.roles}
            splits={team.splits}
            isDisabled={change.isPending}
            onChange={setDraft}
          />
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" isDisabled={change.isPending} onPress={onClose}>
              {t("dealTeams.cancel")}
            </Button>
            <Button isDisabled={change.isPending || !complete(draft)} onPress={() => void submit()}>
              {t(change.isPending ? "dealTeams.saving" : "dealTeams.save")}
            </Button>
          </div>
        </div>
      </Dialog>
    </DialogTrigger>
  );
}

/** The team of a deal: one table, or one for each split that is on. */
export function DealTeamCard({ record, targetId }: { record: RecordData; targetId: string }) {
  const t = useUiTranslations();
  const format = recordFormat(useFormat(), record.fields);
  const { data: team, isError } = useDealTeam(record.id);
  // Somebody can be in the team by two splits.
  useReportRelatedCount(team ? new Set(team.lines.map(({ user }) => user)).size : undefined);
  const change = useChangeDealTeam(record.id);
  const [adding, setAdding] = useState<{ split: SplitKind | null } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<TeamLine | null>(null);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  if (!team) return isError ? <p role="alert">{t("common.error")}</p> : null;

  const nameOf = (id: string) =>
    team.people.find((person) => person.id === id)?.name ?? t("dealTeams.card.former");
  const roleOf = (id: string) =>
    id === OWNER_ROLE
      ? t("dealTeams.card.owner")
      : (team.roles.find((role) => role.id === id)?.name ?? "—");
  const active = SPLIT_KINDS.filter((split) => team.splits[split]);
  const sections: readonly (SplitKind | null)[] = active.length ? active : [null];
  const percentText = (value: number) => {
    // Shares worked out from an amount have more decimals than anybody reads.
    const number = formatNumberInput(Math.round(value * 100) / 100, format);
    return format.language === "tr" ? `%${number}` : `${number}%`;
  };
  const amountText = (amount: number) =>
    formatCurrency(amount, team.currency ?? amountCurrencyCode(format), format);
  /** Whether somebody stays in the team by the other split. */
  const alsoElsewhere = ({ user, split }: TeamLine) =>
    split !== null && team.lines.some((line) => line.user === user && line.split !== split);

  async function addPreferred() {
    setMessage(null);
    try {
      const { added } = (await change.mutateAsync({ kind: "preferred" })) as { added: number };
      setMessage({ text: t("dealTeams.card.preferredAdded", { count: added }), failed: false });
    } catch (refused) {
      setMessage({ text: changeError(refused, t("common.error")), failed: true });
    }
  }
  async function remove(line: TeamLine) {
    setMessage(null);
    try {
      await change.mutateAsync({
        ...{ kind: "remove", user: line.user },
        ...(line.split && alsoElsewhere(line) ? { split: line.split } : {}),
      });
      setRemoving(null);
    } catch (refused) {
      setMessage({ text: changeError(refused, t("common.error")), failed: true });
    }
  }

  const people = team.lines.filter(({ role }) => role !== OWNER_ROLE);
  return (
    <section
      id={targetId}
      aria-label={t("dealTeams.card.title")}
      className="detail-card space-y-4 p-5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="detail-section-title mr-auto">{t("dealTeams.card.title")}</h3>
        {team.manages && team.preferred > 0 && (
          <Button
            variant="secondary"
            size="sm"
            isDisabled={change.isPending}
            onPress={() => void addPreferred()}
          >
            {t("dealTeams.card.addPreferred")}
          </Button>
        )}
        {team.manages && active.length < 2 && (
          <Button
            variant="secondary"
            size="sm"
            onPress={() => setAdding({ split: defaultSplit(team.splits) })}
          >
            {t("dealTeams.card.add")}
          </Button>
        )}
      </div>
      {message && (
        <p
          role={message.failed ? "alert" : "status"}
          className={`text-sm ${message.failed ? "text-danger" : "text-text-muted"}`}
        >
          {message.text}
        </p>
      )}
      {sections.map((split) => {
        const lines = team.lines.filter((line) => line.split === split);
        const used = sumOf(lines.map(({ percent }) => percent ?? 0));
        const amounts = lines.flatMap(({ amount }) => amount ?? []);
        return (
          <div key={split ?? "team"} className="space-y-2">
            {split && (
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="mr-auto text-md font-semibold text-text-strong">
                  {t(`dealTeams.card.${split}`)}
                </h4>
                {team.manages && active.length > 1 && (
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={t("dealTeams.card.addTo", { split: t(`dealTeams.card.${split}`) })}
                    onPress={() => setAdding({ split })}
                  >
                    {t("dealTeams.card.add")}
                  </Button>
                )}
              </div>
            )}
            {lines.length === 0 ? (
              <p className="py-4 text-center text-md text-text-empty">{t("dealTeams.card.none")}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-md">
                  <thead>
                    <tr className="border-b border-panel-border">
                      {[
                        ...(["member", "role", "access"] as const),
                        ...(split ? (["percentage"] as const) : []),
                        ...(split && !team.amountHidden ? (["amount"] as const) : []),
                        ...(team.manages ? (["actions"] as const) : []),
                      ].map((key) => (
                        <th key={key} className="px-2 py-2 font-semibold text-text-strong">
                          {t(`dealTeams.card.${key}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line) => {
                      const name = nameOf(line.user);
                      return (
                        <tr key={line.user} className="border-b border-panel-border">
                          <td className="px-2 py-2">{name}</td>
                          <td className="px-2 py-2">{roleOf(line.role)}</td>
                          <td className="px-2 py-2">
                            {line.role === OWNER_ROLE
                              ? "—"
                              : t(`dealTeams.card.accessOptions.${line.access}`)}
                          </td>
                          {split && (
                            <td className="px-2 py-2">
                              {line.percent === null
                                ? t("dealTeams.card.fixed")
                                : percentText(line.percent)}
                            </td>
                          )}
                          {split && !team.amountHidden && (
                            <td className="whitespace-nowrap px-2 py-2">
                              {line.amount === null ? "—" : amountText(line.amount)}
                            </td>
                          )}
                          {team.manages && (
                            <td className="whitespace-nowrap px-2 py-2">
                              {line.removable && (
                                <>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    aria-label={t("dealTeams.card.editNamed", { name })}
                                    onPress={() => setEditing(line.user)}
                                  >
                                    {t("dealTeams.card.edit")}
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    aria-label={
                                      alsoElsewhere(line)
                                        ? t("dealTeams.card.removeFrom", {
                                            ...{
                                              name,
                                              split: t(`dealTeams.card.${split ?? "revenue"}`),
                                            },
                                          })
                                        : t("dealTeams.card.removeNamed", { name })
                                    }
                                    onPress={() => {
                                      setMessage(null);
                                      setRemoving(line);
                                    }}
                                  >
                                    {t("dealTeams.card.remove")}
                                  </Button>
                                </>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                  {split && (
                    <tfoot>
                      <tr className="font-semibold">
                        <td className="px-2 py-2" colSpan={3}>
                          {t("dealTeams.card.total")}
                        </td>
                        <td className="px-2 py-2">{percentText(used)}</td>
                        {!team.amountHidden && (
                          <td className="whitespace-nowrap px-2 py-2">
                            {amounts.length === lines.length ? amountText(sumOf(amounts)) : "—"}
                          </td>
                        )}
                        {team.manages && <td />}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
            {split === "overlay" && team.manages && lines.length > 0 && (
              <p className="text-sm text-text-muted">
                {t("dealTeams.card.left", {
                  percent: sumOf([SPLIT_LIMITS.overlay, -used]),
                })}
              </p>
            )}
          </div>
        );
      })}
      {active.length > 0 && people.length > 0 && (team.amountHidden || team.amount === null) && (
        <p className="text-sm text-text-muted">
          {t(team.amountHidden ? "dealTeams.card.amountHidden" : "dealTeams.card.noAmount")}
        </p>
      )}
      {adding && (
        <AddDialog
          dealId={record.id}
          team={team}
          split={adding.split}
          onClose={() => setAdding(null)}
        />
      )}
      {editing && (
        <EditDialog
          dealId={record.id}
          team={team}
          user={editing}
          name={nameOf(editing)}
          onClose={() => setEditing(null)}
        />
      )}
      {removing && (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => !open && setRemoving(null)}
          title={t("dealTeams.card.removeTitle")}
          message={t(
            alsoElsewhere(removing)
              ? "dealTeams.card.removeSplitText"
              : "dealTeams.card.removeText",
            { name: nameOf(removing.user) },
          )}
          confirmLabel={t("dealTeams.card.remove")}
          cancelLabel={t("dealTeams.cancel")}
          tone="danger"
          busy={change.isPending}
          errorMessage={message?.failed ? message.text : null}
          onConfirm={() => remove(removing)}
        />
      )}
    </section>
  );
}

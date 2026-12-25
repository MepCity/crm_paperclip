"use client";

import { isAppError } from "@crm/core/errors";
import { formatDateTime } from "@crm/core/format";
import {
  type RecordShare,
  type RecordShareInput,
  SHARE_KINDS,
  SHARE_LEVELS,
  SHARE_LIMITS,
  type ShareKind,
  type ShareMember,
} from "@crm/core/records/record-shares";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { MultiSelect } from "@/components/ui/multi-select";
import { RadioGroup } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import type { SharingAnswer } from "@/lib/record-sharing";
import { Choice } from "@/modules/automation-rules/controls";
import { revokeSharing, saveSharing, useRecordSharing } from "./api";

const keyOf = ({ kind, id }: Pick<ShareMember, "kind" | "id">) => `${kind} ${id}`;
type Level = ShareMember["level"];

/** Sentences of a refused change: those of the fields, else the general one. */
function problemsOf(error: unknown, fallback: string): string[] {
  if (isAppError(error) && "fieldErrors" in error) {
    const sentences = Object.values((error.fieldErrors ?? {}) as Record<string, string[]>).flat();
    if (sentences.length) return [...new Set(sentences)];
  }
  return [(error instanceof Error && error.message) || fallback];
}

interface Target {
  orgSlug: string;
  module: string;
  recordId: string;
  /** Singular name of the module. */
  moduleName: string;
  onClose: () => void;
}

/** Shares one record with people, roles and groups or with everybody, and takes it back. */
export function ShareRecordDialog(target: Target) {
  const t = useUiTranslations();
  const query = useRecordSharing(target.orgSlug, target.module, target.recordId);
  const answer = query.data;
  return (
    <TopAlignedModal
      isOpen
      isDismissable
      onOpenChange={(open) => {
        if (!open) target.onClose();
      }}
      aria-labelledby="share-record-title"
      panelStyle={{ width: "min(760px, 95vw)" }}
    >
      <div className="space-y-5 p-6 text-left">
        <h2 id="share-record-title" className="text-xl font-semibold text-text">
          {t(answer?.share ? "recordTools.sharing.manage" : "recordTools.sharing.title", {
            module: target.moduleName,
          })}
        </h2>
        {query.isError ? (
          <Alert variant="danger">{t("recordTools.sharing.loadFailed")}</Alert>
        ) : !answer ? (
          <Spinner label={t("common.loading")} />
        ) : answer.refusal || !answer.people ? (
          <Alert variant="info">
            {t(`recordTools.sharing.refusal.${answer.refusal ?? "level"}`)}
          </Alert>
        ) : (
          <ShareForm
            // Somebody else's change starts the form again from what is stored.
            key={answer.share?.revision ?? "new"}
            {...target}
            share={answer.share}
            people={answer.people}
          />
        )}
        {answer?.people && !query.isError ? null : (
          <div className="flex justify-end">
            <Button variant="secondary" onPress={target.onClose}>
              {t("common.actions.close")}
            </Button>
          </div>
        )}
      </div>
    </TopAlignedModal>
  );
}

function ShareForm({
  share,
  people,
  onClose,
  ...target
}: Target & { share: RecordShare | null; people: NonNullable<SharingAnswer["people"]> }) {
  const t = useUiTranslations();
  const format = useFormat();
  const queries = useQueryClient();
  const everyone = share?.entries.find(({ kind }) => kind === "everyone");
  const [type, setType] = useState<RecordShare["type"]>(share?.type ?? "private");
  const [level, setLevel] = useState<Level>(everyone?.level ?? "read");
  const nameOf = (kind: ShareKind, id: string) => people[kind].find((one) => one.id === id)?.name;
  const [members, setMembers] = useState<ShareMember[]>(() =>
    (share?.entries ?? []).flatMap((entry) =>
      // Somebody who is gone falls out with the next change.
      entry.kind !== "everyone" && nameOf(entry.kind, entry.id) !== undefined
        ? [{ kind: entry.kind, id: entry.id, level: entry.level, related: entry.related }]
        : [],
    ),
  );
  // One permission for everybody who is added now; the table changes it for each one later.
  const [added, setAdded] = useState<Pick<ShareMember, "level" | "related">>({
    level: "read_write_delete",
    related: false,
  });
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [revoking, setRevoking] = useState(false);

  const levels = SHARE_LEVELS.map((id) => ({ id, label: t(`recordTools.sharing.level.${id}`) }));
  const over = SHARE_KINDS.some(
    (kind) => members.filter((one) => one.kind === kind).length > SHARE_LIMITS[kind],
  );
  const limits = t("recordTools.sharing.limits", {
    users: SHARE_LIMITS.user,
    roles: SHARE_LIMITS.role,
    groups: SHARE_LIMITS.group,
  });
  const given = (member: ShareMember) =>
    share?.entries.find((entry) => entry.kind !== "everyone" && keyOf(entry) === keyOf(member));
  const isNew = (member: ShareMember) => !given(member);

  const present = members.filter((member) => !isNew(member));

  function choose(keys: readonly string[]) {
    setMembers([
      ...present,
      ...keys.map((key) => ({
        kind: key.slice(0, key.indexOf(" ")) as ShareKind,
        id: key.slice(key.indexOf(" ") + 1),
        ...added,
      })),
    ]);
  }
  function changeAdded(next: Partial<typeof added>) {
    setAdded({ ...added, ...next });
    setMembers(members.map((one) => (isNew(one) ? { ...one, ...next } : one)));
  }
  const change = (member: ShareMember, next: Partial<ShareMember>) =>
    setMembers(members.map((one) => (one === member ? { ...one, ...next } : one)));

  async function run(work: () => Promise<SharingAnswer>, done: string) {
    setBusy(true);
    setProblems([]);
    try {
      await work();
      toast({ variant: "success", title: done });
      // The lists show who shares what, and the timeline tells of the change.
      void queries.invalidateQueries();
      onClose();
    } catch (error) {
      setProblems(problemsOf(error, t("common.error")));
      setBusy(false);
      setRevoking(false);
    }
  }
  const { orgSlug, module, recordId } = target;
  const submit = () => {
    const revision = share?.revision ?? null;
    const input: RecordShareInput =
      type === "public" ? { type, revision, level } : { type, revision, members };
    return run(
      () => saveSharing(orgSlug, module, recordId, input, true),
      t("recordTools.sharing.saved"),
    );
  };
  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {problems.length > 0 && (
        <ul role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      <RadioGroup
        label={t("recordTools.sharing.type")}
        orientation="horizontal"
        value={type}
        onChange={(value) => setType(value as RecordShare["type"])}
        options={[
          { value: "private", label: t("recordTools.sharing.private") },
          { value: "public", label: t("recordTools.sharing.public") },
        ]}
      />
      {type === "public" ? (
        <>
          <Choice
            label={t("recordTools.sharing.access")}
            value={level}
            options={levels}
            onChange={setLevel}
          />
          <p className="text-sm text-text-muted">{t("recordTools.sharing.publicHint")}</p>
        </>
      ) : (
        <>
          <div className="grid gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,1fr)_12rem] sm:items-end [&_.filter-multi-trigger]:h-9!">
            <MultiSelect
              id="share-members"
              showLabel
              label={t("recordTools.sharing.addMember")}
              placeholder={t("audience.none")}
              options={SHARE_KINDS.flatMap((kind) =>
                people[kind].flatMap(({ id, name }) =>
                  present.some((one) => one.kind === kind && one.id === id)
                    ? []
                    : [{ id: keyOf({ kind, id }), label: name, group: t(`audience.${kind}`) }],
                ),
              )}
              value={members.filter(isNew).map(keyOf)}
              onChange={choose}
            />
            <Choice
              hideLabel
              label={t("recordTools.sharing.access")}
              value={added.level}
              options={levels}
              onChange={(level) => changeAdded({ level })}
            />
            {over ? <p className="text-sm text-danger sm:col-span-2">{limits}</p> : null}
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              label={t("recordTools.sharing.related")}
              isSelected={added.related}
              onChange={(related) => changeAdded({ related })}
            />
            <Icons.info
              role="img"
              aria-label={t("recordTools.sharing.relatedHint")}
              className="size-4 text-text-muted"
            >
              <title>{t("recordTools.sharing.relatedHint")}</title>
            </Icons.info>
          </div>
          {present.length > 0 && (
            <div className="max-h-[45vh] overflow-auto">
              <table className="w-full text-left text-md">
                <thead className="text-sm text-text-muted">
                  <tr>
                    <th className="py-1 font-normal">{t("recordTools.sharing.member")}</th>
                    <th className="py-1 font-normal">{t("recordTools.sharing.access")}</th>
                    <th className="py-1 font-normal">
                      <span title={t("recordTools.sharing.relatedHint")}>
                        {t("recordTools.sharing.related")}
                      </span>
                    </th>
                    <td />
                  </tr>
                </thead>
                <tbody>
                  {present.map((member) => {
                    const name = nameOf(member.kind, member.id) ?? "";
                    const entry = given(member);
                    return (
                      <tr key={keyOf(member)} className="border-t border-border">
                        <td className="py-2 pe-3">
                          <span className="block font-semibold text-text">{name}</span>
                          <span className="block text-sm text-text-muted">
                            {t(`recordTools.sharing.kind.${member.kind}`)}
                            {entry
                              ? ` · ${t("recordTools.sharing.sharedBy", {
                                  name: nameOf("user", entry.by) ?? "—",
                                  time: formatDateTime(entry.at, format),
                                })}`
                              : ""}
                          </span>
                        </td>
                        <td className="py-2 pe-3">
                          <Choice
                            hideLabel
                            label={t("recordTools.sharing.accessOf", { name })}
                            value={member.level}
                            options={levels}
                            onChange={(next) => change(member, { level: next })}
                          />
                        </td>
                        <td className="py-2 pe-3">
                          <Checkbox
                            hideLabel
                            label={t("recordTools.sharing.relatedOf", { name })}
                            isSelected={member.related}
                            onChange={(related) => change(member, { related })}
                          />
                        </td>
                        <td className="py-2 text-end">
                          <Button
                            variant="icon"
                            size="compact"
                            aria-label={t("recordTools.sharing.remove", { name })}
                            onPress={() => setMembers(members.filter((one) => one !== member))}
                          >
                            <Icons.close aria-hidden className="size-4" />
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {share && (
          <Button
            variant="secondary"
            className="me-auto"
            isDisabled={busy}
            onPress={() => setRevoking(true)}
          >
            {t("recordTools.sharing.revoke")}
          </Button>
        )}
        <Button variant="secondary" isDisabled={busy} onPress={onClose}>
          {t("common.actions.cancel")}
        </Button>
        <Button
          type="submit"
          isDisabled={busy || (type === "private" && (over || (!members.length && !share)))}
        >
          {t(share ? "work.selectUser.done" : "records.chrome.shareRecord")}
        </Button>
      </div>
      <ConfirmDialog
        isOpen={revoking}
        title={t("recordTools.sharing.revokeTitle")}
        message={t("recordTools.sharing.revokeMessage")}
        confirmLabel={t("recordTools.sharing.revoke")}
        cancelLabel={t("common.actions.cancel")}
        busy={busy}
        onConfirm={() =>
          run(() => revokeSharing(orgSlug, module, recordId), t("recordTools.sharing.revoked"))
        }
        onOpenChange={setRevoking}
      />
    </form>
  );
}

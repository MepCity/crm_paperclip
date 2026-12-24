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
  const [notify, setNotify] = useState(true);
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

  function choose(keys: readonly string[]) {
    const known = new Map(members.map((member) => [keyOf(member), member]));
    setMembers(
      keys.map((key) => {
        const [kind, id] = [key.slice(0, key.indexOf(" ")), key.slice(key.indexOf(" ") + 1)];
        return (
          known.get(key) ?? {
            kind: kind as ShareKind,
            id,
            level: "read_write_delete",
            related: false,
          }
        );
      }),
    );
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
      () => saveSharing(orgSlug, module, recordId, input, notify),
      t("recordTools.sharing.saved"),
    );
  };
  const hasNew = type === "private" && members.some(isNew);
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
          <p className="text-sm text-text-muted">{t("recordTools.sharing.publicHint")}</p>
          <Choice
            label={t("recordTools.sharing.access")}
            value={level}
            options={levels}
            onChange={setLevel}
          />
        </>
      ) : (
        <>
          <div className="space-y-1">
            <MultiSelect
              id="share-members"
              showLabel
              label={t("recordTools.sharing.addMember")}
              placeholder={t("audience.none")}
              options={SHARE_KINDS.flatMap((kind) =>
                people[kind].map(({ id, name }) => ({
                  id: keyOf({ kind, id }),
                  label: name,
                  group: t(`audience.${kind}`),
                })),
              )}
              value={members.map(keyOf)}
              onChange={choose}
            />
            <p className={`text-sm ${over ? "text-danger" : "text-text-muted"}`}>{limits}</p>
          </div>
          {members.length > 0 && (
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
                  {members.map((member) => {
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
          <p className="text-sm text-text-muted">{t("recordTools.sharing.relatedHint")}</p>
          {hasNew && (
            <Checkbox
              label={t("recordTools.sharing.notify")}
              isSelected={notify}
              onChange={setNotify}
            />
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
          {t(share ? "common.actions.save" : "records.chrome.shareRecord")}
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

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
import { foldCase } from "@crm/core/text";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { RadioGroup } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { toast } from "@/components/ui/toast";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import type { SharingAnswer } from "@/lib/record-sharing";
import { Choice } from "@/modules/automation-rules/controls";
import { revokeSharing, saveSharing, useRecordSharing } from "./api";

const keyOf = ({ kind, id }: Pick<ShareMember, "kind" | "id">) => `${kind} ${id}`;
type Level = ShareMember["level"];
type PickedMember = Pick<ShareMember, "kind" | "id"> & { name: string };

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
  const [managing, setManaging] = useState(false);
  const [nestedOpen, setNestedOpen] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const viewSummaryRef = useRef<HTMLButtonElement>(null);
  const showSummary = Boolean(
    !query.isError && answer?.share && !answer.refusal && answer.people && !managing,
  );

  useEffect(() => {
    if (!showSummary) return;
    const frame = requestAnimationFrame(() => viewSummaryRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [showSummary]);

  useEffect(() => {
    if (!managing) return;
    const frame = requestAnimationFrame(() => titleRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [managing]);

  const title = showSummary
    ? t("recordTools.sharing.infoTitle")
    : t(answer?.share ? "recordTools.sharing.manage" : "recordTools.sharing.title", {
        module: target.moduleName,
      });

  const summaryText = (() => {
    if (!showSummary || !answer?.share || !answer.people) return "";
    if (answer.share.type === "public") {
      const everyoneLevel =
        answer.share.entries.find(({ kind }) => kind === "everyone")?.level ?? "read";
      return t("recordTools.sharing.summaryPublic", {
        level: t(`recordTools.sharing.level.${everyoneLevel}`),
      });
    }
    const activeCount = answer.share.entries.filter(
      (entry) =>
        entry.kind !== "everyone" && answer.people?.[entry.kind].some((one) => one.id === entry.id),
    ).length;
    return activeCount > 0
      ? t("recordTools.sharing.summaryPrivate", { count: activeCount })
      : t("recordTools.sharing.summaryPrivateEmpty");
  })();

  return (
    <TopAlignedModal
      isOpen
      isDismissable={!nestedOpen}
      isKeyboardDismissDisabled={nestedOpen}
      onOpenChange={(open) => {
        if (!open && !nestedOpen) target.onClose();
      }}
      aria-labelledby="share-record-title"
      panelStyle={{ width: showSummary ? "min(440px, 95vw)" : "min(760px, 95vw)" }}
    >
      <div className="space-y-5 p-6 text-left">
        <h2
          ref={titleRef}
          tabIndex={-1}
          id="share-record-title"
          className="text-xl font-semibold text-text outline-none"
        >
          {title}
        </h2>
        {query.isError ? (
          <Alert variant="danger">{t("recordTools.sharing.loadFailed")}</Alert>
        ) : !answer ? (
          <Spinner label={t("common.loading")} />
        ) : answer.refusal || !answer.people ? (
          <Alert variant="info">
            {t(`recordTools.sharing.refusal.${answer.refusal ?? "level"}`)}
          </Alert>
        ) : showSummary ? (
          <div className="space-y-5">
            <p className="text-md text-text">{summaryText}</p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onPress={target.onClose}>
                {t("common.actions.close")}
              </Button>
              <Button ref={viewSummaryRef} onPress={() => setManaging(true)}>
                {t("recordTools.sharing.viewSummary")}
              </Button>
            </div>
          </div>
        ) : (
          <ShareForm
            // Somebody else's change starts the form again from what is stored.
            key={answer.share?.revision ?? "new"}
            {...target}
            share={answer.share}
            people={answer.people}
            onNestedChange={setNestedOpen}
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
  onNestedChange,
  ...target
}: Target & {
  share: RecordShare | null;
  people: NonNullable<SharingAnswer["people"]>;
  onNestedChange: (open: boolean) => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const queries = useQueryClient();
  const addTriggerRef = useRef<HTMLButtonElement>(null);
  const chipsRef = useRef<HTMLUListElement>(null);
  const tableBodyRef = useRef<HTMLTableSectionElement>(null);
  const removedChipIndexRef = useRef<number | null>(null);
  const removedIndexRef = useRef<number | null>(null);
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
  const [picking, setPicking] = useState(false);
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
  const newlyAdded = members.filter(isNew);

  useEffect(() => {
    onNestedChange(picking || revoking);
    return () => onNestedChange(false);
  }, [picking, revoking, onNestedChange]);

  useEffect(() => {
    const index = removedChipIndexRef.current;
    if (index === null) return;
    removedChipIndexRef.current = null;
    if (newlyAdded.length === 0) {
      addTriggerRef.current?.focus();
      return;
    }
    const buttons = chipsRef.current?.querySelectorAll<HTMLButtonElement>(
      "button[data-remove-chip]",
    );
    if (buttons && buttons.length > 0) {
      buttons[Math.min(index, buttons.length - 1)]?.focus();
    } else {
      addTriggerRef.current?.focus();
    }
  }, [newlyAdded.length]);

  useEffect(() => {
    const index = removedIndexRef.current;
    if (index === null) return;
    removedIndexRef.current = null;
    if (present.length === 0) {
      addTriggerRef.current?.focus();
      return;
    }
    const buttons = tableBodyRef.current?.querySelectorAll<HTMLButtonElement>(
      "button[data-remove-member]",
    );
    if (buttons && buttons.length > 0) {
      buttons[Math.min(index, buttons.length - 1)]?.focus();
    } else {
      addTriggerRef.current?.focus();
    }
  }, [present.length]);

  function closePicker() {
    setPicking(false);
    requestAnimationFrame(() => addTriggerRef.current?.focus());
  }

  function addMembers(picked: readonly PickedMember[]) {
    const existing = new Set(members.map(keyOf));
    const fresh = picked
      .filter((one) => !existing.has(keyOf(one)))
      .map(({ kind, id }) => ({ kind, id, ...added }));
    if (fresh.length) setMembers([...members, ...fresh]);
    closePicker();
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
          <div className="grid gap-x-3 gap-y-2 sm:grid-cols-[minmax(0,1fr)_12rem] sm:items-start">
            <div className="space-y-2">
              <button
                ref={addTriggerRef}
                type="button"
                className="inline-flex cursor-pointer items-center gap-1 rounded-sm text-md font-medium text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-focus-ring"
                onClick={() => setPicking(true)}
              >
                <Icons.plus aria-hidden className="size-4" />
                {t("recordTools.sharing.addMember")}
              </button>
              {newlyAdded.length > 0 && (
                <ul
                  ref={chipsRef}
                  aria-label={t("common.customViews.selected")}
                  className="flex flex-wrap gap-1.5"
                >
                  {newlyAdded.map((member, index) => {
                    const name = nameOf(member.kind, member.id) ?? "";
                    return (
                      <li
                        key={keyOf(member)}
                        className="inline-flex items-center gap-1 rounded-md border border-border bg-bg px-2 py-0.5 text-sm text-text"
                      >
                        <span>{name}</span>
                        <Button
                          variant="icon"
                          size="compact"
                          data-remove-chip=""
                          aria-label={t("recordTools.sharing.remove", { name })}
                          onPress={() => {
                            removedChipIndexRef.current = index;
                            setMembers(members.filter((one) => one !== member));
                          }}
                        >
                          <Icons.close aria-hidden className="size-3.5" />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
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
                <tbody ref={tableBodyRef}>
                  {present.map((member, index) => {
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
                            data-remove-member=""
                            aria-label={t("recordTools.sharing.remove", { name })}
                            onPress={() => {
                              removedIndexRef.current = index;
                              setMembers(members.filter((one) => one !== member));
                            }}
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
      {picking ? (
        <AddMembersDialog
          people={people}
          existing={members}
          limits={limits}
          onClose={closePicker}
          onAdd={addMembers}
        />
      ) : null}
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

/** Two-column member picker for record sharing: available users/roles/groups left, chosen right. */
function AddMembersDialog({
  people,
  existing,
  limits,
  onClose,
  onAdd,
}: {
  people: NonNullable<SharingAnswer["people"]>;
  existing: readonly ShareMember[];
  limits: string;
  onClose: () => void;
  onAdd: (picked: readonly PickedMember[]) => void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const kindSelectRef = useRef<HTMLSelectElement>(null);
  const availableListRef = useRef<HTMLUListElement>(null);
  const selectedListRef = useRef<HTMLUListElement>(null);
  const pendingFocusRef = useRef<{ list: "available" | "selected"; index: number } | null>(null);
  const [kind, setKind] = useState<ShareKind>("user");
  const [query, setQuery] = useState("");
  const [staged, setStaged] = useState<readonly PickedMember[]>([]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => kindSelectRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    pendingFocusRef.current = null;
    if (target.list === "selected" && staged.length === 0) {
      kindSelectRef.current?.focus();
      return;
    }
    const listEl = target.list === "available" ? availableListRef.current : selectedListRef.current;
    const buttons = listEl?.querySelectorAll<HTMLButtonElement>("button");
    if (buttons && buttons.length > 0) {
      buttons[Math.min(target.index, buttons.length - 1)]?.focus();
    } else {
      kindSelectRef.current?.focus();
    }
  }, [staged.length]);

  const existingKeys = new Set(existing.map(keyOf));
  const stagedKeys = new Set(staged.map(keyOf));
  const needle = foldCase(query.trim());
  const available = people[kind].filter(
    (item) =>
      !existingKeys.has(keyOf({ kind, id: item.id })) &&
      !stagedKeys.has(keyOf({ kind, id: item.id })) &&
      foldCase(item.name).includes(needle),
  );
  const over = SHARE_KINDS.some(
    (shareKind) =>
      existing.filter((one) => one.kind === shareKind).length +
        staged.filter((one) => one.kind === shareKind).length >
      SHARE_LIMITS[shareKind],
  );

  function moveToChosen(item: { id: string; name: string }, index: number) {
    pendingFocusRef.current = { list: "available", index };
    setStaged((current) => [...current, { kind, id: item.id, name: item.name }]);
  }
  function moveBack(target: PickedMember, index: number) {
    pendingFocusRef.current = { list: "selected", index };
    setStaged((current) =>
      current.filter((one) => !(one.kind === target.kind && one.id === target.id)),
    );
  }

  return (
    <TopAlignedModal
      isOpen
      isDismissable
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      aria-labelledby={titleId}
      panelClassName="custom-view-panel"
    >
      <div className="custom-view-content">
        <header className="custom-view-header">
          <h2 id={titleId} className="text-xl font-semibold">
            {t("recordTools.sharing.addMember")}
          </h2>
        </header>
        <div className="custom-view-body">
          <div className="custom-view-columns-container">
            <div className="custom-view-column-box">
              <div className="custom-view-column-header flex flex-col gap-2">
                <span>{t("common.customViews.available")}</span>
                <select
                  ref={kindSelectRef}
                  aria-label={t("recordTools.sharing.memberType")}
                  className={controlClass}
                  value={kind}
                  onChange={(event) => setKind(event.target.value as ShareKind)}
                >
                  {SHARE_KINDS.map((shareKind) => (
                    <option key={shareKind} value={shareKind}>
                      {t(`audience.${shareKind}`)}
                    </option>
                  ))}
                </select>
                <TextField
                  label={t("common.actions.search")}
                  hideLabel
                  value={query}
                  onChange={setQuery}
                  placeholder={t("common.actions.search")}
                />
              </div>
              <ul
                ref={availableListRef}
                className="custom-view-column-list"
                aria-label={t("common.customViews.available")}
              >
                {available.map((item, index) => (
                  <li key={`${kind}:${item.id}`}>
                    <button
                      type="button"
                      className="custom-view-column-item w-full text-left"
                      onClick={() => moveToChosen(item, index)}
                    >
                      <span className="truncate">{item.name}</span>
                      <Icons.plus aria-hidden className="h-3 w-3 shrink-0 text-text-muted" />
                    </button>
                  </li>
                ))}
              </ul>
              {available.length === 0 ? (
                <p className="p-3 text-sm text-text-muted">{t("common.customViews.noResults")}</p>
              ) : null}
            </div>
            <div className="custom-view-column-box">
              <div className="custom-view-column-header">{t("common.customViews.selected")}</div>
              <ul
                ref={selectedListRef}
                className="custom-view-column-list"
                aria-label={t("common.customViews.selected")}
              >
                {staged.map((item, index) => (
                  <li key={`${item.kind}:${item.id}`}>
                    <button
                      type="button"
                      className="custom-view-column-item w-full text-left"
                      onClick={() => moveBack(item, index)}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate">{item.name}</span>
                        <span className="shrink-0 text-xs text-text-muted">
                          {t(`recordTools.sharing.kind.${item.kind}`)}
                        </span>
                      </span>
                      <Icons.close aria-hidden className="h-3 w-3 shrink-0 text-text-muted" />
                    </button>
                  </li>
                ))}
              </ul>
              {staged.length === 0 ? (
                <p className="p-3 text-sm text-text-muted">{t("recordTools.sharing.noChosen")}</p>
              ) : null}
            </div>
          </div>
          {over ? (
            <p role="alert" className="text-sm text-danger">
              {limits}
            </p>
          ) : null}
        </div>
        <footer className="custom-view-footer justify-end gap-2">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button isDisabled={staged.length === 0} onPress={() => onAdd(staged)}>
            {t("common.actions.add")}
          </Button>
        </footer>
      </div>
    </TopAlignedModal>
  );
}

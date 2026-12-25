"use client";

import type { ViewSharing } from "@crm/core/records";
import { foldCase } from "@crm/core/text";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { RadioGroup } from "@/components/ui/radio-group";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { accessNames } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { useClientRecordService, useOrgSlug } from "@/lib/api/client/provider";
import "@/components/parts.css";

type Kind = "userIds" | "roleIds";
type Subject = { kind: Kind; id: string; name: string };

/** Who sees a view: only its owner, everyone, or chosen users and roles. */
export function SharingFields({
  sharing,
  onChange,
  disabled,
  prompt,
}: {
  sharing: ViewSharing;
  onChange: (sharing: ViewSharing) => void;
  disabled?: boolean;
  /** The question above the choice, where it is not the one of a custom view. */
  prompt?: string;
}) {
  const t = useUiTranslations();
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const [choosing, setChoosing] = useState(false);
  const selected = sharing.access === "selected";
  const query = useQuery({
    queryKey: ["view-share-subjects", orgSlug],
    queryFn: async () => (await service.listViewShareSubjects?.()) ?? { users: [], roles: [] },
    enabled: selected,
  });
  const subjects: readonly Subject[] = [
    ...(query.data?.users ?? []).map((user) => ({ ...user, kind: "userIds" as const })),
    ...accessNames(query.data?.roles ?? [], t).map((role) => ({
      ...role,
      kind: "roleIds" as const,
    })),
  ];
  const chosen = subjects.filter(({ kind, id }) => sharing[kind].includes(id));
  return (
    <div className="custom-view-section" data-testid="sharing-section">
      <span className="custom-view-section-title">
        {prompt ?? t("common.customViews.shareWithPrompt")}
      </span>
      <RadioGroup
        label={t("common.customViews.shareWithLabel")}
        hideLabel
        orientation="horizontal"
        value={sharing.access}
        onChange={(access) => {
          onChange({ ...sharing, access: access as ViewSharing["access"] });
          setChoosing(access === "selected");
        }}
        isDisabled={disabled}
        options={[
          { value: "only_me", label: t("common.customViews.onlyMe") },
          { value: "everyone", label: t("common.customViews.everyone") },
          { value: "selected", label: t("common.customViews.selectedUsers") },
        ]}
      />
      {selected ? (
        <div className="flex flex-wrap items-center gap-2 text-md text-text">
          <span>{chosen.map(({ name }) => name).join(", ")}</span>
          <Button
            variant="ghost"
            size="listIcon"
            isDisabled={disabled}
            aria-label={t("common.customViews.selectUsers")}
            onPress={() => setChoosing(true)}
          >
            <Icons.fieldEdit aria-hidden className="size-4" />
          </Button>
        </div>
      ) : null}
      {selected && choosing ? (
        <SelectSubjects
          subjects={subjects}
          loaded={query.data !== undefined}
          sharing={sharing}
          onClose={() => setChoosing(false)}
          onDone={(next) => {
            onChange({ ...sharing, ...next });
            setChoosing(false);
          }}
        />
      ) : null}
    </div>
  );
}

function SelectSubjects({
  subjects,
  loaded,
  sharing,
  onClose,
  onDone,
}: {
  subjects: readonly Subject[];
  loaded: boolean;
  sharing: ViewSharing;
  onClose: () => void;
  onDone: (chosen: Pick<ViewSharing, Kind>) => void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const [kind, setKind] = useState<Kind>("userIds");
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<Pick<ViewSharing, Kind>>({
    userIds: sharing.userIds,
    roleIds: sharing.roleIds,
  });
  const has = (subject: Subject) => chosen[subject.kind].includes(subject.id);
  const available = subjects.filter(
    (subject) =>
      subject.kind === kind &&
      !has(subject) &&
      foldCase(subject.name).includes(foldCase(query.trim())),
  );
  const toggle = (subject: Subject) =>
    setChosen({
      ...chosen,
      [subject.kind]: has(subject)
        ? chosen[subject.kind].filter((id) => id !== subject.id)
        : [...chosen[subject.kind], subject.id],
    });
  const rows = (list: readonly Subject[], icon: "plus" | "close") => {
    const Icon = Icons[icon];
    return list.map((subject) => (
      <li key={`${subject.kind}:${subject.id}`}>
        <button
          type="button"
          className="custom-view-column-item w-full text-left"
          onClick={() => toggle(subject)}
        >
          <span>{subject.name}</span>
          <Icon aria-hidden className="h-3 w-3 text-text-muted" />
        </button>
      </li>
    ));
  };
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      aria-labelledby={titleId}
      panelClassName="custom-view-panel"
    >
      <div className="custom-view-content">
        <header className="custom-view-header">
          <h2 id={titleId} className="text-xl font-semibold">
            {t("common.customViews.selectUsers")}
          </h2>
        </header>
        <div className="custom-view-body">
          <div className="custom-view-columns-container">
            <div className="custom-view-column-box">
              <div className="custom-view-column-header flex flex-col gap-2">
                <span>{t("common.customViews.available")}</span>
                <select
                  aria-label={t("common.customViews.subjectKind")}
                  className={controlClass}
                  value={kind}
                  onChange={(event) => setKind(event.target.value as Kind)}
                >
                  <option value="userIds">{t("common.customViews.users")}</option>
                  <option value="roleIds">{t("common.customViews.roles")}</option>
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
                className="custom-view-column-list"
                aria-label={t("common.customViews.available")}
              >
                {rows(available, "plus")}
              </ul>
              {loaded && available.length === 0 ? (
                <p className="p-3 text-sm text-text-muted">{t("common.customViews.noResults")}</p>
              ) : null}
            </div>
            <div className="custom-view-column-box">
              <div className="custom-view-column-header">{t("common.customViews.selected")}</div>
              <ul className="custom-view-column-list" aria-label={t("common.customViews.selected")}>
                {rows(subjects.filter(has), "close")}
              </ul>
            </div>
          </div>
        </div>
        <footer className="custom-view-footer justify-end gap-2">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button onPress={() => onDone(chosen)}>{t("work.selectUser.done")}</Button>
        </footer>
      </div>
    </TopAlignedModal>
  );
}

"use client";

import type { JoinedReportPart, ReportLevel } from "@crm/core/definitions";
import { isReportGroupable } from "@crm/core/definitions/report-fields";
import { useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { criteriaFromDraft } from "@/components/records/criteria/criteria-draft";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { DialogFrame } from "@/modules/documents/document-dialogs";
import type { ReportBuilderActions } from "./report-actions";
import { type ReportDraftState, useReportDraft } from "./report-draft";
import { GroupsPanel } from "./report-field-panel";
import { type OpenPanel, ReportSettings, Section } from "./report-settings";

export type JoinedPanel = { index: number; panel: OpenPanel };

export function JoinedReportSettings({
  state,
  parts,
  group,
  actions,
  panel,
  onPanel,
  onGroup,
  onPart,
}: {
  state: ReportDraftState;
  parts: readonly JoinedReportPart[];
  group: ReportLevel;
  actions: ReportBuilderActions;
  panel: JoinedPanel | null;
  onPanel(panel: JoinedPanel | null): void;
  onGroup(group: ReportLevel): void;
  onPart(index: number, part: JoinedReportPart): void;
}) {
  const t = useUiTranslations();
  const title = t("reports.builder.rowGroups");
  const [expanded, setExpanded] = useState<Readonly<Record<number, boolean>>>({ 0: true });
  if (panel?.index === -1) {
    return (
      <GroupsPanel
        state={{
          ...state,
          sources: state.sources.slice(0, 1),
          draft: { ...state.draft, grouping: [group], categories: [] },
          update: ({ grouping }) => {
            if (grouping?.[0]) onGroup(grouping[0]);
          },
        }}
        axis="row"
        shared
        accepts={(field) => isReportGroupable(field) && field.masked?.open !== false}
        onClose={() => onPanel(null)}
      />
    );
  }
  if (panel) {
    const part = parts[panel.index];
    return part ? (
      <PartSettings
        part={part}
        actions={actions}
        panel={panel.panel}
        onPanel={(next) => onPanel(next ? { index: panel.index, panel: next } : null)}
        onChange={(next) => onPart(panel.index, next)}
      />
    ) : null;
  }

  return (
    <div className="space-y-4 p-4">
      <h2 className="font-semibold">{t("reports.joined.title")}</h2>
      <Section
        title={title}
        empty={null}
        edit={{
          label: t("reports.builder.editSection", { name: title }),
          open: () => onPanel({ index: -1, panel: "row" }),
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>
            {state.label(group.field)}
            {group.unit && `, ${t(`reports.builder.by.${group.unit}`)}`}
          </span>
          <select
            aria-label={t("reports.builder.rowOrder", { count: 1 })}
            className={controlClass}
            value={group.direction}
            onChange={(event) =>
              onGroup({ ...group, direction: event.target.value === "desc" ? "desc" : "asc" })
            }
          >
            <option value="asc">{t("reports.builder.asc")}</option>
            <option value="desc">{t("reports.builder.desc")}</option>
          </select>
        </div>
      </Section>
      {parts.map((part, index) => (
        <ReportPart
          key={part.sourceId ?? index}
          part={part}
          index={index}
          open={expanded[index] === true}
          onToggle={() => setExpanded({ ...expanded, [index]: !expanded[index] })}
          actions={actions}
          onPanel={(next) => onPanel(next ? { index, panel: next } : null)}
          onChange={(next) => onPart(index, next)}
        />
      ))}
    </div>
  );
}

function ReportPart({
  part,
  index,
  open,
  onToggle,
  actions,
  onPanel,
  onChange,
}: {
  part: JoinedReportPart;
  index: number;
  open: boolean;
  onToggle(): void;
  actions: ReportBuilderActions;
  onPanel(panel: OpenPanel | null): void;
  onChange(part: JoinedReportPart): void;
}) {
  const t = useUiTranslations();
  const [rename, setRename] = useState(false);
  const title = t("reports.joined.rename", { count: index + 1 });
  return (
    <section className="rounded-md border border-border">
      <div className="flex items-center gap-2 bg-bg px-3 py-2">
        <Button
          variant="ghost"
          className="min-w-0 flex-1 justify-start text-left font-semibold"
          aria-expanded={open}
          onPress={onToggle}
        >
          {open ? (
            <Icons.chevronDown className="size-4 shrink-0" aria-hidden />
          ) : (
            <Icons.chevronRight className="size-4 shrink-0" aria-hidden />
          )}
          <span className="truncate">
            {t("reports.joined.partHeading", { count: index + 1, name: part.name })}
          </span>
        </Button>
        <Button variant="icon" aria-label={title} onPress={() => setRename(true)}>
          <Icons.fieldEdit className="size-4" aria-hidden />
        </Button>
      </div>
      {open && (
        <PartSettings
          part={part}
          actions={actions}
          panel={null}
          onPanel={onPanel}
          onChange={onChange}
        />
      )}
      {rename && (
        <RenamePart
          title={title}
          name={part.name}
          onClose={() => setRename(false)}
          onDone={(name) => {
            onChange({ ...part, name });
            setRename(false);
          }}
        />
      )}
    </section>
  );
}

function PartSettings({
  part,
  actions,
  panel,
  onPanel,
  onChange,
}: {
  part: JoinedReportPart;
  actions: ReportBuilderActions;
  panel: OpenPanel | null;
  onPanel(panel: OpenPanel | null): void;
  onChange(part: JoinedReportPart): void;
}) {
  const t = useUiTranslations();
  const state = useReportDraft(
    part.module,
    actions,
    {
      ...part,
      description: "",
      folder: "",
      grouping: [],
    },
    true,
  );
  if (state.status !== "ready") {
    return state.status === "loading" ? (
      <p role="status" className="p-3">
        {t("modules.reports.loading")}
      </p>
    ) : (
      <p role="alert" className="p-3">
        {t("reports.forbidden")}
      </p>
    );
  }
  return (
    <ReportSettings
      state={{
        ...state,
        update: (patch) => {
          state.update(patch);
          onChange({
            ...part,
            columns: patch.columns ?? part.columns,
            aggregates: patch.aggregates ?? part.aggregates,
            criteria: patch.criteria ? criteriaFromDraft(patch.criteria) : part.criteria,
          });
        },
      }}
      panel={panel}
      onPanel={onPanel}
      joinedPart
      sealedFilter={Boolean(part.sealedCriteria)}
    />
  );
}

function RenamePart({
  title,
  name,
  onClose,
  onDone,
}: {
  title: string;
  name: string;
  onClose(): void;
  onDone(name: string): void;
}) {
  const t = useUiTranslations();
  const [value, setValue] = useState(name);
  return (
    <DialogFrame title={title} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (value.trim() && value.trim() !== name) onDone(value.trim());
        }}
      >
        <TextField
          label={t("reports.joined.partName")}
          value={value}
          onChange={setValue}
          maxLength={255}
        />
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isDisabled={!value.trim() || value.trim() === name}>
            {t("reports.builder.done")}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}

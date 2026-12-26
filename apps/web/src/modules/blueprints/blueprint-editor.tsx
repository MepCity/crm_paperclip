"use client";

import type { BlueprintRow } from "@crm/core/blueprints";
import {
  BLUEPRINT_LIMITS,
  type BlueprintHead,
  emptyDefinition,
  processStates,
} from "@crm/core/blueprints/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import type { EditorChoices } from "@/modules/automation-rules/types";
import { discardBlueprintDraft, publishBlueprint, saveBlueprintDraft } from "./actions";
import { Canvas, type Selection } from "./canvas";
import { Problem, RecordsChoice } from "./controls";
import {
  addState,
  addTransition,
  type ProcessDraft,
  processDefinition,
  processDraft,
  removeState,
} from "./draft";
import type { KioskChoice } from "./during-editor";
import { processSvg, saveImage } from "./export-image";
import { InfoPanel, StatePanel, TransitionPanel } from "./side-panel";
import type { BlueprintResult } from "./types";

const shownVersion = (blueprint: BlueprintRow) =>
  blueprint.draft ?? blueprint.published ?? emptyDefinition();

export function BlueprintEditor({
  orgSlug,
  blueprint: first,
  choices,
  kiosks = [],
  widgets = [],
}: {
  orgSlug: string;
  blueprint: BlueprintRow;
  choices: EditorChoices;
  /** Kiosks a transition can ask for. */
  kiosks?: readonly KioskChoice[];
  widgets?: readonly { id: string; name: string }[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const [blueprint, setBlueprint] = useState(first);
  const [head, setHead] = useState<BlueprintHead>({
    name: first.name,
    description: first.description,
  });
  const [draft, setDraft] = useState<ProcessDraft>(() => processDraft(shownVersion(first)));
  const [selection, setSelection] = useState<Selection>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BlueprintResult<unknown> | null>(null);
  const [message, setMessage] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [existing, setExisting] = useState<"keep" | "release">("keep");
  const input = { head, definition: processDefinition(draft) };
  const [changed, keep] = useChanged(input);
  const unsaved = useUnsavedChanges(changed);
  const list = `/crm/${orgSlug}/settings/blueprint`;

  const { module } = choices;
  const field = choices.fields.find(({ apiName }) => apiName === blueprint.field);
  const states = field
    ? processStates(field).map(({ value, label }) => {
        const option = field.picklist?.find(({ storedValue }) => storedValue === value);
        return {
          value,
          label:
            value === ""
              ? t("blueprints.noField")
              : option
                ? display.getPicklistOptionLabel(module, field.apiName, option, field.globalSet)
                : label,
        };
      })
    : [];
  const labels = new Map(states.map(({ value, label }) => [value, label]));
  const label = (value: string) => labels.get(value) ?? value;

  const change = (next: ProcessDraft) => {
    setMessage("");
    setDraft(next);
  };
  const connect = (from: string, to: string) => {
    if (draft.transitions.length >= BLUEPRINT_LIMITS.transitions) return;
    const added = addTransition(draft, from, to, t("blueprints.newTransition"));
    change(added.draft);
    setSelection({ kind: "transition", id: added.id });
  };
  const remove = ({ kind, id }: NonNullable<Selection>) => {
    change(
      kind === "state"
        ? removeState(draft, id)
        : { ...draft, transitions: draft.transitions.filter((item) => item.id !== id) },
    );
    setSelection(null);
  };

  async function run<T>(work: () => Promise<BlueprintResult<T>>, done: (value: T) => void) {
    setBusy(true);
    setResult(null);
    setMessage("");
    const answer = await work().catch(
      (): BlueprintResult<T> => ({ ok: false, message: t("common.error") }),
    );
    setBusy(false);
    setResult(answer);
    if (answer.ok) done(answer.value);
  }
  const save = () =>
    run(
      () => saveBlueprintDraft(orgSlug, blueprint.id, blueprint.revision, input),
      (saved) => {
        keep(input);
        setBlueprint(saved);
        setMessage(t("blueprints.draftSaved"));
      },
    );
  const publish = () =>
    run(
      () => publishBlueprint(orgSlug, blueprint.id, blueprint.revision, input, existing),
      ({ blueprint: saved, released }) => {
        keep(input);
        setBlueprint(saved);
        setMessage(
          released
            ? `${t("blueprints.published")} ${t("blueprints.excluded", { count: released })}`
            : t("blueprints.published"),
        );
      },
    );
  const discard = () =>
    run(
      () => discardBlueprintDraft(orgSlug, blueprint.id, blueprint.revision),
      (saved) => {
        const next = processDraft(shownVersion(saved));
        keep({ head, definition: processDefinition(next) });
        setBlueprint(saved);
        setDraft(next);
        setSelection(null);
      },
    );

  /** `transitions.2.during.0` as "Call, During 1". */
  const where = (path: string) => {
    const [part, index, inner, position] = path.split(".");
    if (part === "name") return t("blueprints.name");
    if (part === "criteria") return t("blueprints.criteria");
    if (part === "states") return label(draft.states[Number(index)]?.value ?? "");
    if (part !== "transitions") return "";
    const name = draft.transitions[Number(index)]?.name || t("blueprints.newTransition");
    const count = Number.isNaN(Number(position)) ? "" : ` ${Number(position) + 1}`;
    const places: Record<string, string> = {
      name: t("blueprints.transitionName"),
      from: t("blueprints.fromState"),
      to: t("blueprints.toState"),
      owners: t("blueprints.owners"),
      before: t("blueprints.before"),
      criteria: t("blueprints.transitionCriteria"),
      during: `${t("blueprints.during")}${count}`,
      after: `${t("blueprints.after")}${count}`,
    };
    const at = inner && places[inner];
    return index === undefined ? t("blueprints.transitions") : at ? `${name}, ${at}` : name;
  };

  const transition =
    selection?.kind === "transition"
      ? draft.transitions.find(({ id }) => id === selection.id)
      : undefined;
  const status = blueprint.enabled ? "on" : blueprint.published ? "off" : "onlyDraft";
  return (
    <section
      aria-label={head.name}
      className="space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      {unsaved.dialog}
      <Link href={list}>{t("blueprints.back")}</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-semibold text-text text-xl">{head.name}</h2>
        <span className="rounded-full border border-border px-3 py-0.5 text-sm text-text-muted">
          {t(`blueprints.${status}`)}
        </span>
        {blueprint.draft && blueprint.published && (
          <span className="text-sm text-text-muted">{t("blueprints.showingDraft")}</span>
        )}
        <div className="grow" />
        <Button
          variant="secondary"
          onPress={() =>
            void saveImage(processSvg(draft, labels), head.name).catch(() =>
              setResult({ ok: false, message: t("common.error") }),
            )
          }
        >
          {t("blueprints.exportImage")}
        </Button>
        {blueprint.draft && blueprint.published && (
          <Button variant="secondary" isDisabled={busy} onPress={() => setDiscarding(true)}>
            {t("blueprints.discard")}
          </Button>
        )}
        <Button
          variant="secondary"
          isDisabled={busy}
          onPress={() => leaveOpenForms(() => router.push(list))}
        >
          {t("automation.cancel")}
        </Button>
        <Button variant="secondary" isDisabled={busy || !changed} onPress={save}>
          {t("blueprints.saveDraft")}
        </Button>
        <Button
          isDisabled={busy}
          onPress={() => {
            setExisting("keep");
            if (blueprint.records) setPublishing(true);
            else void publish();
          }}
        >
          {t(blueprint.published ? "blueprints.republish" : "blueprints.publish")}
        </Button>
      </div>
      <Problem result={result} where={where} />
      <p role="status" className="text-sm text-text">
        {message}
      </p>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <Canvas
          draft={draft}
          labels={labels}
          selection={selection}
          onSelect={setSelection}
          onChange={change}
          onConnect={connect}
          onRemove={remove}
          onDropState={(value, at) => {
            if (labels.has(value)) change(addState(draft, value, at));
          }}
        />
        <aside
          aria-label={t("blueprints.panel")}
          className="w-full shrink-0 space-y-4 rounded-md border border-border p-4 lg:w-[400px]"
        >
          {selection && (
            <Button variant="ghost" size="sm" onPress={() => setSelection(null)}>
              ← {t("blueprints.info")}
            </Button>
          )}
          {transition ? (
            <TransitionPanel
              key={transition.id}
              transition={transition}
              draft={draft}
              labels={labels}
              choices={choices}
              processField={blueprint.field}
              kiosks={kiosks}
              widgets={widgets}
              onChange={(next) =>
                change({
                  ...draft,
                  transitions: draft.transitions.map((item) => (item.id === next.id ? next : item)),
                })
              }
              onRemove={() => remove({ kind: "transition", id: transition.id })}
            />
          ) : selection?.kind === "state" ? (
            <StatePanel
              key={selection.id}
              value={selection.id}
              label={label(selection.id)}
              draft={draft}
              labels={labels}
              onConnect={(to) => connect(selection.id, to)}
              onOpen={(id) => setSelection({ kind: "transition", id })}
              onRemove={() => remove(selection)}
            />
          ) : (
            <InfoPanel
              head={head}
              draft={draft}
              choices={choices}
              facts={[
                { label: t("blueprints.module"), value: display.getModulePlural(module) },
                { label: t("blueprints.layout"), value: t("blueprints.standardLayout") },
                {
                  label: t("blueprints.field"),
                  value: field ? display.getFieldLabel(module, field) : blueprint.field,
                },
              ]}
              states={states}
              onHead={(next) => {
                setMessage("");
                setHead(next);
              }}
              onChange={change}
              onAddState={(value) => change(addState(draft, value))}
            />
          )}
        </aside>
      </div>
      <ConfirmDialog
        isOpen={publishing}
        title={t("blueprints.republishTitle", { name: head.name })}
        message={t("blueprints.republishText", { count: blueprint.records })}
        confirmLabel={t("blueprints.republish")}
        cancelLabel={t("automation.cancel")}
        details={
          <RecordsChoice
            legend={t("blueprints.insideRecords")}
            value={existing}
            options={[
              { id: "keep", label: t("blueprints.moveToNew") },
              { id: "release", label: t("blueprints.letOut") },
            ]}
            onChange={setExisting}
          />
        }
        onOpenChange={setPublishing}
        onConfirm={publish}
      />
      <ConfirmDialog
        tone="danger"
        isOpen={discarding}
        title={t("blueprints.discardTitle")}
        message={t("blueprints.discardText")}
        confirmLabel={t("blueprints.discard")}
        cancelLabel={t("automation.cancel")}
        onOpenChange={setDiscarding}
        onConfirm={discard}
      />
    </section>
  );
}

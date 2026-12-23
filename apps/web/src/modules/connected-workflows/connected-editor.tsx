"use client";

import {
  CONNECTED_LIMITS,
  type ConnectedDefinition,
  type ConnectedWorkflow,
  connectedStatus,
  emptyConnected,
} from "@crm/core/automation/connected";
import { AUTOMATION_MODULES, type AutomationRun } from "@crm/core/automation/model";
import { Boxes, Flag } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FlowCanvas } from "@/components/flow/flow-canvas";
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
import { useWithMadeModules } from "@/lib/made-modules-context";
import { loadActionChoices } from "@/modules/automation-actions/actions";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { ExecutionLog } from "@/modules/automation-rules/execution-log";
import type { EditorChoices } from "@/modules/automation-rules/types";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER } from "@/modules/functions/shared";
import {
  discardConnectedDraft,
  loadConnectedRuns,
  publishConnected,
  saveConnectedDraft,
} from "./actions";
import {
  addModule,
  definitionDraft,
  draftDefinition,
  type ModuleDraft,
  newTrigger,
  removeModule,
} from "./draft";
import { ConnectedProblem } from "./problem";
import { TriggerPanel } from "./trigger-panel";

const shown = (workflow: ConnectedWorkflow): ConnectedDefinition =>
  workflow.draft ?? workflow.published ?? emptyConnected(workflow.module);

export function ConnectedEditor({
  orgSlug,
  workflow: first,
  choices: loaded,
  runs,
}: {
  orgSlug: string;
  workflow: ConnectedWorkflow;
  /** What there is to choose in the modules it works with so far. */
  choices: Readonly<Record<string, EditorChoices>>;
  runs: readonly AutomationRun[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const everyModule = useWithMadeModules(AUTOMATION_MODULES) as readonly string[];
  const [workflow, setWorkflow] = useState(first);
  const [head, setHead] = useState({ name: first.name, description: first.description });
  const [modules, setModules] = useState<readonly ModuleDraft[]>(() =>
    definitionDraft(shown(first)),
  );
  const [choices, setChoices] = useState(loaded);
  const [selected, setSelected] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const [message, setMessage] = useState("");
  const [discarding, setDiscarding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const values = [head, modules];
  const [changed, keep] = useChanged(values);
  const unsaved = useUnsavedChanges(changed);
  const list = `/crm/${orgSlug}/settings/connected-workflow`;
  const status = connectedStatus(workflow);

  const change = (next: readonly ModuleDraft[]) => {
    setMessage("");
    setModules(next);
  };
  const include = async (module: string, after?: string): Promise<EditorChoices | undefined> => {
    setMessage("");
    setModules((all) => addModule(all, module, after));
    const known = choices[module];
    if (known) return known;
    const answer = await loadActionChoices(orgSlug, module).catch(() => NO_ANSWER);
    if (!answer.ok) {
      setResult(answer);
      return undefined;
    }
    setChoices((all) => ({ ...all, [module]: answer.value }));
    return answer.value;
  };
  const work = async (
    call: () => Promise<Result<ConnectedWorkflow>>,
    done: (saved: ConnectedWorkflow) => void,
  ) => {
    setBusy(true);
    setResult(null);
    setMessage("");
    const answer = await call().catch(() => NO_ANSWER);
    setBusy(false);
    setResult(answer);
    if (!answer.ok) return;
    setWorkflow(answer.value);
    done(answer.value);
  };
  const input = () => ({ head, definition: draftDefinition(modules) });
  const send = (call: typeof publishConnected, text: string) =>
    work(
      () => call(orgSlug, workflow.id, workflow.revision, input()),
      () => {
        keep(values);
        setMessage(text);
      },
    );

  const current = modules.find(({ module }) => module === selected);
  const trigger = current?.triggers.find(({ id }) => id === open);
  const names = modules.map(({ module }) => module);
  const addable = everyModule.filter(
    (id) =>
      id !== workflow.module && (names.includes(id) || names.length < CONNECTED_LIMITS.modules),
  );
  const setTriggers = (module: string, triggers: ModuleDraft["triggers"]) =>
    change(modules.map((other) => (other.module === module ? { ...other, triggers } : other)));

  return (
    <section
      aria-label={head.name}
      className="space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      {unsaved.dialog}
      <Link href={list}>{t("connected.back")}</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold text-text">{head.name}</h2>
        <span className="rounded-full border border-border px-3 py-0.5 text-sm text-text-muted">
          {t(`connected.status.${status}`)}
        </span>
        {workflow.draft && workflow.published && (
          <span className="text-sm text-text-muted">{t("connected.showingDraft")}</span>
        )}
        <div className="grow" />
        {workflow.draft && workflow.published && (
          <Button variant="secondary" isDisabled={busy} onPress={() => setDiscarding(true)}>
            {t("connected.discard")}
          </Button>
        )}
        <Button
          variant="secondary"
          isDisabled={busy}
          onPress={() => leaveOpenForms(() => router.push(list))}
        >
          {t("automation.cancel")}
        </Button>
        <Button
          variant="secondary"
          isDisabled={busy || !changed}
          onPress={() => send(saveConnectedDraft, t("connected.draftSaved"))}
        >
          {t("connected.saveDraft")}
        </Button>
        <Button isDisabled={busy} onPress={() => send(publishConnected, t("connected.published"))}>
          {t("connected.publish")}
        </Button>
      </div>
      <ConnectedProblem result={result} modules={names} />
      <p role="status" className="text-sm text-text">
        {message}
      </p>
      <p className="text-sm text-text-muted">{t("connected.whose")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Choice
          hideLabel
          label={t("connected.addModule")}
          value=""
          options={[
            { id: "", label: t("connected.addModule") },
            ...addable
              .filter((id) => !names.includes(id))
              .map((id) => ({ id, label: display.getModulePlural(id) })),
          ]}
          onChange={(module) => {
            if (!module) return;
            void include(module, selected ?? undefined);
            setSelected(module);
            setOpen(null);
          }}
        />
        <span className="text-sm text-text-muted">{t("connected.addModuleHint")}</span>
      </div>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <FlowCanvas
          nodes={modules.map(({ module, x, y, triggers }) => ({
            id: module,
            x,
            y,
            name: display.getModulePlural(module),
            label: t("connected.box", { module: display.getModulePlural(module) }),
            icon: module === workflow.module ? Flag : Boxes,
            stripe: module === workflow.module ? "border-t-sky-500" : "border-t-emerald-600",
            outlets: triggers.map((item) => ({
              id: item.id,
              label: t(`connected.on.${item.on}`),
              to: [
                ...new Set(
                  [...item.creates, ...item.updates]
                    .map(({ module: of }) => of)
                    .filter((of) => of && of !== module),
                ),
              ],
              dashed: !item.creates.length,
            })),
          }))}
          start={workflow.module}
          selected={selected}
          texts={{
            canvas: t("connected.canvas"),
            hint: t("connected.canvasHint"),
            empty: "",
            start: t("connected.primary"),
            ends: "",
            connect: "",
          }}
          onSelect={(id) => {
            setSelected(id);
            setOpen(null);
          }}
          onMove={(id, place) =>
            change(modules.map((other) => (other.module === id ? { ...other, ...place } : other)))
          }
          onRemove={(id) => {
            if (id !== workflow.module) setRemoving(id);
          }}
        />
        <aside
          aria-label={t("connected.panel")}
          className="w-full shrink-0 space-y-4 rounded-md border border-border p-4 lg:w-[440px] [&_fieldset]:min-w-0 [&_select]:min-w-0 [&_select]:max-w-full"
        >
          {current && trigger ? (
            <>
              <Button variant="ghost" size="sm" onPress={() => setOpen(null)}>
                ← {display.getModulePlural(current.module)}
              </Button>
              <TriggerPanel
                key={trigger.id}
                trigger={trigger}
                module={current.module}
                modules={names}
                addable={addable}
                choicesOf={(module) => choices[module]}
                onChange={(next) =>
                  // By its place at that moment: a module may have been added in between.
                  setModules((all) =>
                    all.map((other) =>
                      other.module === current.module
                        ? {
                            ...other,
                            triggers: other.triggers.map((item) =>
                              item.id === next.id ? next : item,
                            ),
                          }
                        : other,
                    ),
                  )
                }
                onModule={(module) => include(module, current.module)}
              />
            </>
          ) : current ? (
            <>
              <h3 className="text-lg font-semibold text-text">
                {display.getModulePlural(current.module)}
              </h3>
              <p className="text-sm text-text-muted">
                {t(
                  current.module === workflow.module
                    ? "connected.primaryAbout"
                    : "connected.moduleAbout",
                )}
              </p>
              <ul className="space-y-2">
                {current.triggers.map((item, index) => {
                  const count = index + 1;
                  return (
                    <li
                      key={item.id}
                      className="flex items-center justify-between rounded-md border border-border px-3 py-2"
                    >
                      <Button variant="ghost" size="compact" onPress={() => setOpen(item.id)}>
                        {t("connected.triggerNumber", { count })}: {t(`connected.on.${item.on}`)}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("connected.removeTrigger", { count })}
                        onPress={() =>
                          setTriggers(
                            current.module,
                            current.triggers.filter(({ id }) => id !== item.id),
                          )
                        }
                      >
                        {t("criteria.remove")}
                      </Button>
                    </li>
                  );
                })}
              </ul>
              <Button
                isDisabled={current.triggers.length >= CONNECTED_LIMITS.triggers}
                onPress={() => {
                  const added = newTrigger();
                  setTriggers(current.module, [...current.triggers, added]);
                  setOpen(added.id);
                }}
              >
                {t("connected.addTrigger")}
              </Button>
              {current.module !== workflow.module && (
                <Button variant="ghost" onPress={() => setRemoving(current.module)}>
                  {t("connected.removeModule")}
                </Button>
              )}
            </>
          ) : (
            <>
              <h3 className="text-lg font-semibold text-text">{t("connected.info")}</h3>
              <Labeled label={t("connected.name")}>
                <input
                  className={controlClass}
                  maxLength={120}
                  value={head.name}
                  onChange={(event) => setHead({ ...head, name: event.target.value })}
                />
              </Labeled>
              <Labeled label={t("connected.description")}>
                <textarea
                  className={controlClass}
                  rows={3}
                  maxLength={1000}
                  value={head.description}
                  onChange={(event) => setHead({ ...head, description: event.target.value })}
                />
              </Labeled>
              <p className="text-sm text-text-muted">{t("connected.follows")}</p>
            </>
          )}
        </aside>
      </div>
      <ExecutionLog
        orgSlug={orgSlug}
        ruleId={null}
        initial={runs}
        reload={async () => {
          const answer = await loadConnectedRuns(orgSlug, workflow.id);
          return answer.ok ? answer : { ok: false, code: "error" };
        }}
      />
      <ConfirmDialog
        tone="danger"
        isOpen={discarding}
        title={t("connected.discardTitle")}
        message={t("connected.discardText")}
        confirmLabel={t("connected.discard")}
        cancelLabel={t("automation.cancel")}
        onOpenChange={setDiscarding}
        onConfirm={() =>
          work(
            () => discardConnectedDraft(orgSlug, workflow.id, workflow.revision),
            (saved) => {
              const next = definitionDraft(shown(saved));
              const kept = { name: saved.name, description: saved.description };
              keep([kept, next]);
              setHead(kept);
              setModules(next);
              setSelected(null);
              setOpen(null);
            },
          )
        }
      />
      <ConfirmDialog
        tone="danger"
        isOpen={removing !== null}
        title={t("connected.removeTitle")}
        message={t("connected.removeText", {
          module: removing ? display.getModulePlural(removing) : "",
        })}
        confirmLabel={t("connected.removeModule")}
        cancelLabel={t("automation.cancel")}
        onOpenChange={(next) => {
          if (!next) setRemoving(null);
        }}
        onConfirm={() => {
          if (!removing) return;
          change(removeModule(modules, removing));
          setSelected(null);
          setOpen(null);
        }}
      />
    </section>
  );
}

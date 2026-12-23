"use client";

import { AUTOMATION_MODULES } from "@crm/core/automation/model";
import {
  CIRCUIT_LIMITS,
  type Circuit,
  type CircuitDefinition,
  circuitDefinitionSchema,
  circuitStatus,
  emptyCircuit,
  STATE_KINDS,
  type StateKind,
  withLine,
} from "@crm/core/circuits/model";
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
import { useWithMadeModules } from "@/lib/made-modules-context";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { CodeEditor } from "@/modules/functions/code-editor";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER } from "@/modules/functions/shared";
import { discardCircuitDraft, publishCircuit, saveCircuitDraft, testCircuit } from "./actions";
import { addState, readJson, removeState, replaceState } from "./draft";
import { CircuitDrawing } from "./drawing";
import { CircuitProblem, JsonInput } from "./shared";
import { type CircuitChoices, StatePanel } from "./state-panel";

function TestDialog({
  busy,
  result,
  definition,
  onClose,
  onRun,
}: {
  busy: boolean;
  result: Result<unknown> | null;
  definition: CircuitDefinition;
  onClose: () => void;
  onRun: (input: unknown, name: string) => void;
}) {
  const t = useUiTranslations();
  const [name, setName] = useState("");
  const [input, setInput] = useState<{ value: unknown } | undefined>({ value: {} });
  return (
    <DialogFrame title={t("circuits.test")} onClose={onClose}>
      <p className="text-md text-text">{t("circuits.testWarning")}</p>
      <CircuitProblem result={result} definition={definition} />
      <Labeled label={t("circuits.runName")}>
        <input
          className={controlClass}
          maxLength={CIRCUIT_LIMITS.name}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </Labeled>
      <JsonInput label={t("circuits.testInput")} value={{}} rows={8} onChange={setInput} />
      <div className="flex justify-end gap-3">
        <Button variant="secondary" onPress={onClose}>
          {t("automation.cancel")}
        </Button>
        <Button
          isDisabled={busy || !input}
          onPress={() => {
            if (input) onRun(input.value, name);
          }}
        >
          {t("circuits.run")}
        </Button>
      </div>
    </DialogFrame>
  );
}

const shown = (circuit: Circuit): CircuitDefinition =>
  circuit.draft ?? circuit.published ?? emptyCircuit("1");
/** What a state is comes first; stored JSON has its keys in no useful order. */
const asText = ({ start, states }: CircuitDefinition) =>
  JSON.stringify(
    { start, states: states.map(({ id, name, kind, ...rest }) => ({ id, name, kind, ...rest })) },
    null,
    2,
  );

export function CircuitEditor({
  orgSlug,
  circuit: first,
  owner,
  choices,
}: {
  orgSlug: string;
  circuit: Circuit;
  /** Name of the person it runs for; null until it is published. */
  owner: string | null;
  choices: Omit<CircuitChoices, "modules">;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const modules = useWithMadeModules(AUTOMATION_MODULES);
  const [circuit, setCircuit] = useState(first);
  const [head, setHead] = useState({ name: first.name, description: first.description });
  const [definition, setDefinition] = useState(() => shown(first));
  /** The definition as text while the code is shown. */
  const [code, setCode] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const [message, setMessage] = useState("");
  const [testing, setTesting] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const values = [head, definition];
  const [changed, keep] = useChanged(values);
  const unsaved = useUnsavedChanges(changed);
  const page = `/crm/${orgSlug}/settings/circuits`;
  const status = circuitStatus(circuit);
  const parsed = code === null ? null : circuitDefinitionSchema.safeParse(readJson(code)?.value);
  const badCode = parsed !== null && !parsed.success;
  const where = badCode ? parsed.error.issues[0]?.path.join(".") : "";

  const change = (next: CircuitDefinition) => {
    setMessage("");
    setDefinition(next);
  };
  const work = async (
    call: () => Promise<Result<Circuit>>,
    done: (saved: Circuit) => void,
  ): Promise<void> => {
    setBusy(true);
    setResult(null);
    setMessage("");
    const answer = await call().catch(() => NO_ANSWER);
    setBusy(false);
    setResult(answer);
    if (!answer.ok) return;
    setCircuit(answer.value);
    done(answer.value);
  };
  const send = (call: typeof publishCircuit, text: string) =>
    work(
      () => call(orgSlug, circuit.id, circuit.revision, { head, definition }),
      () => {
        keep(values);
        setMessage(text);
        // Who it runs for may have changed.
        router.refresh();
      },
    );
  const state = definition.states.find(({ id }) => id === selected);
  const remove = (id: string) => {
    change(removeState(definition, id));
    if (selected === id) setSelected(null);
  };
  const full = definition.states.length >= CIRCUIT_LIMITS.states;
  return (
    <section
      aria-label={head.name}
      className="space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      {unsaved.dialog}
      <Link href={page}>{t("circuits.back")}</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold text-text">{head.name}</h2>
        <span className="rounded-full border border-border px-3 py-0.5 text-sm text-text-muted">
          {t(`circuits.status.${status}`)}
        </span>
        {circuit.draft && circuit.published && (
          <span className="text-sm text-text-muted">{t("connected.showingDraft")}</span>
        )}
        <div className="grow" />
        <Button
          variant="secondary"
          onPress={() => router.push(`${page}/runs?circuit=${circuit.id}`)}
        >
          {t("circuits.runs")}
        </Button>
        {circuit.draft && circuit.published && (
          <Button variant="secondary" isDisabled={busy} onPress={() => setDiscarding(true)}>
            {t("connected.discard")}
          </Button>
        )}
        <Button
          variant="secondary"
          isDisabled={busy}
          onPress={() => leaveOpenForms(() => router.push(page))}
        >
          {t("automation.cancel")}
        </Button>
        <Button
          variant="secondary"
          isDisabled={busy || badCode}
          onPress={() => {
            setResult(null);
            setTesting(true);
          }}
        >
          {t("circuits.test")}
        </Button>
        <Button
          variant="secondary"
          isDisabled={busy || badCode || !changed}
          onPress={() => send(saveCircuitDraft, t("connected.draftSaved"))}
        >
          {t("connected.saveDraft")}
        </Button>
        <Button
          isDisabled={busy || badCode}
          onPress={() => send(publishCircuit, t("circuits.published"))}
        >
          {t("connected.publish")}
        </Button>
      </div>
      {!testing && <CircuitProblem result={result} definition={definition} />}
      <p role="status" className="text-sm text-text">
        {message}
      </p>
      <p className="text-sm text-text-muted">
        {owner === null ? t("circuits.whoseFirst") : t("circuits.whose", { name: owner })}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <fieldset className="flex rounded-md border border-border" aria-label={t("circuits.view")}>
          {(["design", "code"] as const).map((view) => {
            const current = (code === null) === (view === "design");
            return (
              <Button
                key={view}
                variant={current ? "primary" : "ghost"}
                size="sm"
                aria-pressed={current}
                isDisabled={badCode && view === "design"}
                onPress={() => setCode(view === "code" ? asText(definition) : null)}
              >
                {t(`circuits.views.${view}`)}
              </Button>
            );
          })}
        </fieldset>
        {code === null && (
          <Choice<StateKind | "">
            hideLabel
            label={t("circuits.addState")}
            value=""
            options={[
              { id: "", label: t("circuits.addState") },
              ...(full ? [] : STATE_KINDS).map((id) => ({
                id,
                label: t(`circuits.kind.${id}`),
              })),
            ]}
            onChange={(kind) => {
              if (!kind) return;
              const added = addState(
                definition,
                kind,
                (count) => t("circuits.newState", { count }),
                selected,
              );
              change(added.definition);
              setSelected(added.id);
            }}
          />
        )}
      </div>
      {code !== null ? (
        <div className="space-y-2">
          <p className="text-sm text-text-muted">{t("circuits.codeHint")}</p>
          <CodeEditor
            value={code}
            onChange={(text) => {
              setCode(text);
              const read = circuitDefinitionSchema.safeParse(readJson(text)?.value);
              if (read.success) change(read.data);
            }}
          />
          {badCode && (
            <p role="alert" className="text-sm text-danger">
              {where ? t("circuits.badPlace", { place: where }) : t("circuits.badJson")}
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <CircuitDrawing
            definition={definition}
            selected={selected}
            onSelect={setSelected}
            onMove={(id, place) => {
              const moved = definition.states.find((item) => item.id === id);
              if (moved) change(replaceState(definition, { ...moved, ...place }));
            }}
            onConnect={(from, line, to) => {
              const source = definition.states.find((item) => item.id === from);
              if (source && from !== to)
                change(replaceState(definition, withLine(source, line, to)));
            }}
            onRemove={remove}
          />
          <aside
            aria-label={t("circuits.panel")}
            className="w-full shrink-0 rounded-md border border-border p-4 lg:w-[400px] [&_fieldset]:min-w-0 [&_input]:max-w-full [&_select]:min-w-0 [&_select]:max-w-full"
          >
            {state ? (
              <>
                <Button variant="ghost" size="sm" onPress={() => setSelected(null)}>
                  ← {t("circuits.info")}
                </Button>
                <StatePanel
                  key={state.id}
                  state={state}
                  states={definition.states}
                  isStart={definition.start === state.id}
                  choices={{ ...choices, modules }}
                  onChange={(next) => change(replaceState(definition, next))}
                  onStart={() => change({ ...definition, start: state.id })}
                  onRemove={() => remove(state.id)}
                />
              </>
            ) : (
              <div className="space-y-5">
                <h3 className="text-lg font-semibold text-text">{t("circuits.info")}</h3>
                <Labeled label={t("circuits.name")}>
                  <input
                    className={controlClass}
                    maxLength={CIRCUIT_LIMITS.name}
                    value={head.name}
                    onChange={(event) => setHead({ ...head, name: event.target.value })}
                  />
                </Labeled>
                <Labeled label={t("circuits.description")}>
                  <textarea
                    className={`${controlClass} h-auto py-2`}
                    rows={3}
                    maxLength={1000}
                    value={head.description}
                    onChange={(event) => setHead({ ...head, description: event.target.value })}
                  />
                </Labeled>
                <p className="text-sm text-text-muted">{t("circuits.pathHelp")}</p>
                <p className="text-sm text-text-muted">
                  {t("circuits.limits", {
                    steps: CIRCUIT_LIMITS.steps,
                    days: CIRCUIT_LIMITS.waitDays,
                    depth: CIRCUIT_LIMITS.depth,
                  })}
                </p>
              </div>
            )}
          </aside>
        </div>
      )}
      {testing && (
        <TestDialog
          busy={busy}
          result={result}
          definition={definition}
          onClose={() => setTesting(false)}
          onRun={async (input, name) => {
            setBusy(true);
            const answer = await testCircuit(orgSlug, circuit.id, {
              definition,
              input,
              name,
            }).catch(() => NO_ANSWER);
            setBusy(false);
            setResult(answer);
            if (!answer.ok) return;
            setTesting(false);
            leaveOpenForms(() => router.push(`${page}/runs/${answer.value}`));
          }}
        />
      )}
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
            () => discardCircuitDraft(orgSlug, circuit.id, circuit.revision),
            (saved) => {
              const next = shown(saved);
              const kept = { name: saved.name, description: saved.description };
              keep([kept, next]);
              setHead(kept);
              change(next);
              setCode(null);
              setSelected(null);
            },
          )
        }
      />
    </section>
  );
}

"use client";

import type { ListedAction } from "@crm/core/automation";
import {
  AUTOMATION_MODULES,
  type AutomationModule,
  type InlineAction,
  type RuleAction,
  taskDueDaysSchema,
  taskParentField,
} from "@crm/core/automation/model";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { ActionFields } from "@/modules/automation-rules/action-editor";
import { Choice, controlClass, Labeled, Problem } from "@/modules/automation-rules/controls";
import { newAction } from "@/modules/automation-rules/draft";
import type { EditorChoices } from "@/modules/automation-rules/types";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER } from "@/modules/functions/shared";
import { extractAction, loadActionChoices, saveAction } from "./actions";
import { UsesList } from "./uses-list";

/** What the server refused, in its own words or by the place in the form. */
export function ActionProblem({ result }: { result: Result<unknown> | null }) {
  const t = useUiTranslations();
  if (!result || result.ok) return null;
  if (Object.keys(result.fields).length)
    return (
      <Problem
        title={t("automation.library.problems")}
        result={{ ok: false, code: "invalid", fields: result.fields }}
      />
    );
  return (
    <div role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
      {result.message ?? t("automation.library.error")}
    </div>
  );
}

function Head({
  name,
  description,
  onChange,
}: {
  name: string;
  description: string;
  onChange: (head: { name: string; description: string }) => void;
}) {
  const t = useUiTranslations();
  return (
    <>
      <Labeled label={t("automation.library.name")}>
        <input
          required
          className={controlClass}
          maxLength={120}
          value={name}
          onChange={(event) => onChange({ name: event.target.value, description })}
        />
      </Labeled>
      <Labeled label={t("automation.description")}>
        <textarea
          className={controlClass}
          rows={2}
          maxLength={1000}
          value={description}
          onChange={(event) => onChange({ name, description: event.target.value })}
        />
      </Labeled>
    </>
  );
}

function Buttons({ busy, onClose }: { busy: boolean; onClose: () => void }) {
  const t = useUiTranslations();
  return (
    <div className="flex justify-end gap-3">
      <Button variant="secondary" onPress={onClose}>
        {t("automation.cancel")}
      </Button>
      <Button type="submit" isDisabled={busy}>
        {t(busy ? "automation.saving" : "automation.save")}
      </Button>
    </div>
  );
}

/** Runs a change and closes once it is stored. */
function useSubmit(onDone: () => void) {
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  return {
    result,
    busy,
    submit: async (work: () => Promise<Result<unknown>>) => {
      setBusy(true);
      setResult(null);
      const answer = await work().catch(() => NO_ANSWER);
      setBusy(false);
      setResult(answer);
      if (answer.ok) onDone();
    },
  };
}

/** Makes or changes one saved action; the fields come once the module is known. */
export function ActionDialog({
  orgSlug,
  kinds,
  existing,
  onClose,
  onDone,
}: {
  orgSlug: string;
  kinds: readonly RuleAction["kind"][];
  existing?: ListedAction;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [head, setHead] = useState({
    name: existing?.name ?? "",
    description: existing?.description ?? "",
  });
  const [module, setModule] = useState<string>(existing?.module ?? "");
  const [action, setAction] = useState<RuleAction>(
    () => existing?.action ?? newAction(kinds[0] as RuleAction["kind"]),
  );
  const [choices, setChoices] = useState<EditorChoices | null>(null);
  const [loading, setLoading] = useState<Result<unknown> | null>(null);
  const { result, busy, submit } = useSubmit(onDone);
  const modules = useWithMadeModules(AUTOMATION_MODULES).filter(
    (id) => action.kind !== "create_task" || taskParentField(id) !== undefined,
  );
  useEffect(() => {
    let current = true;
    setChoices(null);
    setLoading(null);
    if (!module) return;
    void loadActionChoices(orgSlug, module)
      .catch(() => NO_ANSWER)
      .then((answer) => {
        if (!current) return;
        if (answer.ok) setChoices(answer.value);
        else setLoading(answer);
      });
    return () => {
      current = false;
    };
  }, [orgSlug, module]);
  const uses = existing?.uses.length ?? 0;
  return (
    <DialogFrame
      title={existing ? existing.name : t(`automation.library.new.${kinds[0] ?? "email"}`)}
      onClose={onClose}
    >
      <form
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (
            action.kind === "create_task" &&
            !taskDueDaysSchema.safeParse(action.dueInDays).success
          )
            return;
          void submit(() =>
            saveAction(
              orgSlug,
              { module: module as AutomationModule, ...head, action },
              existing && { id: existing.id, revision: existing.revision },
            ),
          );
        }}
      >
        {uses > 0 && (
          <div className="space-y-1 text-sm text-text">
            <p>{t("automation.library.usedHint", { count: uses })}</p>
            <UsesList orgSlug={orgSlug} uses={existing?.uses ?? []} />
          </div>
        )}
        <Head {...head} onChange={setHead} />
        {uses > 0 ? (
          <p className="text-sm text-text-muted">
            {t("automation.module")}: {display.getModulePlural(module)}
          </p>
        ) : (
          <Choice
            label={t("automation.module")}
            value={module}
            options={[
              { id: "", label: t("automation.chooseModule") },
              ...modules.map((id) => ({ id: id as string, label: display.getModulePlural(id) })),
            ]}
            onChange={(next) => {
              setModule(next);
              // Fields, templates and assignment rules belong to the module.
              if (["field_update", "email", "webhook", "assign_owner"].includes(action.kind))
                setAction(newAction(action.kind));
            }}
          />
        )}
        {!existing && kinds.length > 1 && (
          <Choice
            label={t("automation.library.kind")}
            value={action.kind}
            options={kinds.map((id) => ({ id, label: t(`automation.kind.${id}`) }))}
            onChange={(kind) => setAction(newAction(kind))}
          />
        )}
        {choices ? (
          (action.kind === "function" && !choices.functions) ||
          (action.kind === "circuit" && !choices.circuits) ? (
            <p className="text-sm text-text-muted">
              {t(`automation.problem.${action.kind}_admin`)}
            </p>
          ) : (
            <div className="flex flex-wrap items-start gap-4">
              <ActionFields full action={action} choices={choices} onChange={setAction} />
            </div>
          )
        ) : (
          module && !loading && <p role="status">{t("automation.library.loading")}</p>
        )}
        <ActionProblem result={loading ?? result} />
        <Buttons busy={busy || !choices} onClose={onClose} />
      </form>
    </DialogFrame>
  );
}

/** Asks for the name an action of a rule gets when it is kept by itself. */
export function ExtractDialog({
  orgSlug,
  found,
  onClose,
  onDone,
}: {
  orgSlug: string;
  found: InlineAction;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useUiTranslations();
  const [head, setHead] = useState({ name: "", description: "" });
  const { result, busy, submit } = useSubmit(onDone);
  return (
    <DialogFrame title={t("automation.library.extract")} onClose={onClose}>
      <form
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(() =>
            extractAction(
              orgSlug,
              { rule: found.rule.id, revision: found.rule.revision, place: found.place },
              head,
            ),
          );
        }}
      >
        <p className="text-sm text-text-muted">
          {t("automation.library.extractHint", { name: found.rule.name })}
        </p>
        <Head {...head} onChange={setHead} />
        <ActionProblem result={result} />
        <Buttons busy={busy} onClose={onClose} />
      </form>
    </DialogFrame>
  );
}

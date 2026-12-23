"use client";

import type { RuleKind } from "@crm/core/automation";
import { useRouter } from "next/navigation";
import { type ReactNode, useState, useTransition } from "react";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { Switch } from "@/components/ui/switch";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { cloneRule, deleteRule } from "./actions";
import { controlClass, Labeled, Problem } from "./controls";
import type { RuleResult } from "./types";

export interface RuleHead {
  name: string;
  description: string;
  active: boolean;
}

/** Name, state and buttons around the editor of either kind of rule. */
export function RuleFrame({
  orgSlug,
  kind,
  module,
  existing,
  head,
  onHead,
  draft,
  onSave,
  children,
}: {
  orgSlug: string;
  kind: RuleKind;
  module: string;
  existing: { id: string; revision: number } | undefined;
  head: RuleHead;
  onHead: (head: RuleHead) => void;
  /** What the rule's own editor holds besides the head. */
  draft: unknown;
  onSave: () => Promise<RuleResult<string>>;
  children: ReactNode;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const [result, setResult] = useState<RuleResult<unknown> | null>(null);
  const [calling, setSaving] = useState(false);
  // Saving again needs the revision that the refreshed page brings.
  const [refreshing, refresh] = useTransition();
  const saving = calling || refreshing;
  const values = [head, draft];
  const [changed, keep] = useChanged(values);
  const unsaved = useUnsavedChanges(changed);
  const [deleting, setDeleting] = useState(false);
  const list = `/crm/${orgSlug}/settings/${kind}-rules`;
  const run = async <T,>(work: () => Promise<RuleResult<T>>, done: (value: T) => void) => {
    setSaving(true);
    setResult(null);
    const outcome = await work().catch((): RuleResult<T> => ({ ok: false, code: "error" }));
    setSaving(false);
    setResult(outcome);
    if (outcome.ok) done(outcome.value);
  };
  const title = existing
    ? head.name
    : t(kind === "workflow" ? "automation.newWorkflow" : "automation.newAssignment");
  return (
    <section
      aria-label={title}
      className="min-h-screen space-y-6 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      {unsaved.dialog}
      <Link href={list}>{t("automation.back")}</Link>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-xl font-semibold text-text">
          {title}
          <span className="ml-3 text-md font-normal text-text-muted">
            {display.getModulePlural(module)}
          </span>
        </h2>
        <div className="flex items-center gap-3">
          {existing && (
            <>
              <Button
                variant="secondary"
                isDisabled={saving}
                onPress={() =>
                  leaveOpenForms(() =>
                    run(
                      () =>
                        cloneRule(
                          orgSlug,
                          kind,
                          existing.id,
                          t("automation.copyOf", { name: head.name }),
                        ),
                      (id) => router.push(`${list}/${id}`),
                    ),
                  )
                }
              >
                {t("automation.clone")}
              </Button>
              <Button variant="secondary" isDisabled={saving} onPress={() => setDeleting(true)}>
                {t("automation.delete")}
              </Button>
            </>
          )}
          <Button
            variant="secondary"
            isDisabled={saving}
            onPress={() => leaveOpenForms(() => router.push(list))}
          >
            {t("automation.cancel")}
          </Button>
          <Button
            isDisabled={saving}
            onPress={() =>
              run(onSave, (id) => {
                keep(values);
                if (existing) refresh(() => router.refresh());
                else void unsaved.settle().then(() => router.replace(`${list}/${id}`));
              })
            }
          >
            {saving ? t("automation.saving") : t("automation.save")}
          </Button>
        </div>
      </div>
      <Problem result={result} />
      {result?.ok && existing && (
        <p role="status" className="text-sm text-text">
          {t("automation.saved")}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-4">
        <Labeled label={t("automation.name")}>
          <input
            className={`${controlClass} w-72`}
            maxLength={120}
            value={head.name}
            onChange={(event) => onHead({ ...head, name: event.target.value })}
          />
        </Labeled>
        <Labeled label={t("automation.description")}>
          <input
            className={`${controlClass} w-96 max-w-full`}
            maxLength={4000}
            value={head.description}
            onChange={(event) => onHead({ ...head, description: event.target.value })}
          />
        </Labeled>
        <Switch
          label={t("automation.active")}
          isSelected={head.active}
          onChange={(active) => onHead({ ...head, active })}
        />
      </div>
      {children}
      {existing && (
        <ConfirmDialog
          tone="danger"
          title={t("automation.deleteTitle")}
          message={t("automation.deleteText", { name: head.name })}
          confirmLabel={t("automation.delete")}
          cancelLabel={t("automation.cancel")}
          isOpen={deleting}
          onOpenChange={setDeleting}
          onConfirm={() =>
            run(
              () => deleteRule(orgSlug, kind, existing.id),
              () => void unsaved.settle().then(() => router.push(list)),
            )
          }
        />
      )}
    </section>
  );
}

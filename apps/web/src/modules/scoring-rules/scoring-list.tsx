"use client";

import { formatDateTime } from "@crm/core/format";
import { SCORING_MODULES, type ScoringRule } from "@crm/core/records/scoring";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { SelectItem } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import { HeaderFilter, PageHead, RowMenu } from "@/modules/automation-rules/list-parts";
import {
  cloneScoringRule,
  deleteScoringRule,
  runScoringRule,
  type SaveResult,
  setScoringRuleActive,
} from "./actions";
import { Problems } from "./problems";

const REFRESH_MS = 2000;

/** Brings the progress of a running rule to the page until it is done. */
export function useProgress(rules: readonly ScoringRule[]) {
  const router = useRouter();
  const running = rules.some(({ run }) => run && !run.finishedAt);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [running, router]);
}

export function RunState({ rule: { run } }: { rule: ScoringRule }) {
  const t = useUiTranslations();
  const format = useFormat();
  if (!run) return <>{t("scoring.neverRun")}</>;
  return (
    <>
      {run.finishedAt
        ? t("scoring.ran", { time: formatDateTime(run.finishedAt, format) })
        : t("scoring.running", { done: run.done, total: run.total })}
    </>
  );
}

function CreateDialog({ base, onClose }: { base: string; onClose: () => void }) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const [name, setName] = useState("");
  const [type, setType] = useState("");
  const [module, setModule] = useState("");
  const [description, setDescription] = useState("");
  const ready = Boolean(name.trim() && type && module);
  const modules = SCORING_MODULES.map((id) => ({ id, label: display.getModulePlural(id) }));
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="create-scoring-title"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "min(600px, 95vw)" }}
    >
      <form
        className="space-y-5 p-8"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready)
            router.push(
              `${base}/new?${new URLSearchParams({ module, name: name.trim(), description })}`,
            );
        }}
      >
        <h2 id="create-scoring-title" className="text-xl font-semibold text-text">
          {t("scoring.createTitle")}
        </h2>
        <Labeled label={t("scoring.name")}>
          <input
            required
            className={controlClass}
            maxLength={25}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Labeled>
        <div className="space-y-1">
          <Labeled label={t("scoring.type")}>
            <select
              required
              aria-describedby="scoring-ai-note"
              className={controlClass}
              value={type}
              onChange={(event) => setType(event.target.value)}
            >
              <option value="">{t("scoring.chooseType")}</option>
              <option value="manual">{t("scoring.manual")}</option>
              <option value="ai" disabled>
                {t("scoring.ai")}
              </option>
            </select>
          </Labeled>
          <p id="scoring-ai-note" className="text-sm text-text-muted">
            {t("scoring.aiNote")}
          </p>
        </div>
        <SearchableSelect
          label={t("scoring.module")}
          valueText={modules.find(({ id }) => id === module)?.label ?? t("scoring.chooseModule")}
          options={modules}
          optionKey={({ id }) => id}
          optionText={({ label }) => label}
          selectedKey={module || null}
          onSelect={({ id }) => setModule(id)}
          searchLabel={t("scoring.chooseModule")}
          panelTitle={t("scoring.module")}
        >
          {({ id, label }) => <SelectItem id={id}>{label}</SelectItem>}
        </SearchableSelect>
        <Labeled label={t("scoring.layout")}>
          <select className={controlClass} disabled={!module}>
            {module ? <option>{t("scoring.standard")}</option> : <option />}
          </select>
        </Labeled>
        <Labeled label={t("scoring.description")}>
          <textarea
            className={controlClass}
            rows={2}
            maxLength={500}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Labeled>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("scoring.cancel")}
          </Button>
          <Button type="submit" isDisabled={!ready}>
            {t("scoring.next")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}

export function ScoringList({
  orgSlug,
  rules,
}: {
  orgSlug: string;
  rules: readonly ScoringRule[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const [module, setModule] = useState("");
  const [creating, setCreating] = useState(false);
  const [asked, setAsked] = useState<{ kind: "delete" | "run"; rule: ScoringRule } | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SaveResult | null>(null);
  const base = `/crm/${orgSlug}/settings/scoring-rules`;
  useProgress(rules);
  const run = async (work: () => Promise<SaveResult>) => {
    setBusy(true);
    setResult(null);
    const outcome = await work().catch(
      (): SaveResult => ({ status: "error", message: t("scoring.error") }),
    );
    setBusy(false);
    setResult(outcome);
    if (outcome.status === "success") router.refresh();
  };
  const shown = rules.filter((rule) => !module || rule.module === module);
  return (
    <section
      aria-label={t("scoring.title")}
      className="min-h-screen space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <PageHead
        title={t("scoring.title")}
        intro={
          <span className="block max-w-(--size-settings-scoring-description)">
            {t("scoring.intro")}
          </span>
        }
      />
      <Button size="settings" onPress={() => setCreating(true)}>
        {t("scoring.create")}
      </Button>
      <hr className="border-border" />
      <Problems state={result} />
      {rules.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("scoring.name")}</TableHead>
              <TableHead>
                <HeaderFilter
                  label={t("scoring.filterModule")}
                  all={t("scoring.allModules")}
                  value={module}
                  options={SCORING_MODULES.map((id) => ({
                    id: id as string,
                    label: display.getModulePlural(id),
                  }))}
                  onChange={setModule}
                />
              </TableHead>
              <TableHead>{t("scoring.type")}</TableHead>
              <TableHead>{t("scoring.modified")}</TableHead>
              <TableHead>{t("scoring.lastRun")}</TableHead>
              <TableHead>{t("scoring.status")}</TableHead>
              <TableHead>
                <span className="sr-only">{t("scoring.actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody columnCount={7}>
            {shown.map((rule) => {
              const { id, name } = rule;
              const running = Boolean(rule.run && !rule.run.finishedAt);
              return (
                <TableRow key={id}>
                  <TableCell>
                    <Link href={`${base}/${id}`}>{name}</Link>
                    {rule.description && (
                      <span className="block text-text-muted">{rule.description}</span>
                    )}
                  </TableCell>
                  <TableCell>{display.getModulePlural(rule.module)}</TableCell>
                  <TableCell>{t("scoring.manual")}</TableCell>
                  <TableCell>{formatDateTime(rule.updatedAt, format)}</TableCell>
                  <TableCell>
                    <RunState rule={rule} />
                  </TableCell>
                  <TableCell>
                    <Switch
                      hideLabel
                      label={t("scoring.activate", { name })}
                      isSelected={rule.active}
                      isDisabled={busy}
                      onChange={(active) => run(() => setScoringRuleActive(orgSlug, id, active))}
                    />
                  </TableCell>
                  <TableCell>
                    <RowMenu
                      name={name}
                      actions={[
                        {
                          id: "run",
                          label: t("scoring.run"),
                          isDisabled: busy || !rule.active || running,
                          onAction: () => setAsked({ kind: "run", rule }),
                        },
                        {
                          id: "clone",
                          label: t("scoring.clone"),
                          isDisabled: busy,
                          onAction: () => void run(() => cloneScoringRule(orgSlug, id)),
                        },
                        {
                          id: "delete",
                          label: t("scoring.delete"),
                          isDisabled: busy,
                          onAction: () => setAsked({ kind: "delete", rule }),
                        },
                      ]}
                    />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {creating && <CreateDialog base={base} onClose={() => setCreating(false)} />}
      <RuleQuestion
        asked={asked}
        onClose={() => setAsked(null)}
        onConfirm={({ kind, rule }) =>
          run(() => (kind === "run" ? runScoringRule : deleteScoringRule)(orgSlug, rule.id))
        }
      />
    </section>
  );
}

export function RuleQuestion({
  asked,
  onClose,
  onConfirm,
}: {
  asked: { kind: "delete" | "run"; rule: Pick<ScoringRule, "id" | "name"> } | null;
  onClose: () => void;
  onConfirm: (asked: { kind: "delete" | "run"; rule: Pick<ScoringRule, "id" | "name"> }) => void;
}) {
  const t = useUiTranslations();
  const remove = asked?.kind === "delete";
  const name = asked?.rule.name ?? "";
  return (
    <ConfirmDialog
      tone={remove ? "danger" : "default"}
      title={t(remove ? "scoring.deleteTitle" : "scoring.run")}
      message={t(remove ? "scoring.deleteText" : "scoring.runText", { name })}
      confirmLabel={t(remove ? "scoring.delete" : "scoring.run")}
      cancelLabel={t("scoring.cancel")}
      isOpen={asked !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onConfirm={() => {
        if (asked) onConfirm(asked);
      }}
    />
  );
}

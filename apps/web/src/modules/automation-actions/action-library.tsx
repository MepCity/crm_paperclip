"use client";

import type { ActionFailure, ListedAction } from "@crm/core/automation";
import {
  type ActionUse,
  AUTOMATION_MODULES,
  type InlineAction,
  type RuleAction,
} from "@crm/core/automation/model";
import { formatDateTime } from "@crm/core/format";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { Choice, controlClass } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER, panelClass } from "@/modules/functions/shared";
import { ActionDialog, ActionProblem, ExtractDialog } from "./action-dialog";
import { deleteAction, releaseAction } from "./actions";
import { ACTION_TABS, type ActionTab } from "./tabs";

/** Names behind the ids that actions hold. */
export interface ActionNames {
  users: readonly Named[];
  templates: readonly Named[];
  functions: readonly Named[];
  circuits: readonly Named[];
  assignmentRules: readonly Named[];
  /** Field labels per module. */
  fields: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

const USE_PATH: Record<ActionUse["kind"], string> = {
  workflow: "workflow-rules",
  blueprint: "blueprint",
  connected: "connected-workflow",
};

export function UsesList({ orgSlug, uses }: { orgSlug: string; uses: readonly ActionUse[] }) {
  const t = useUiTranslations();
  if (!uses.length)
    return <span className="text-text-muted">{t("automation.library.unused")}</span>;
  return (
    <ul>
      {uses.map(({ kind, id, name }) => (
        <li key={`${kind}:${id}`}>
          <span className="text-text-muted">{t(`automation.library.use.${kind}`)}: </span>
          <Link className="underline" href={`/crm/${orgSlug}/settings/${USE_PATH[kind]}/${id}`}>
            {name}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** One line on what an action does. */
function useActionText(names: ActionNames) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const find = (list: readonly Named[], id: string) =>
    list.find((item) => item.id === id)?.name ?? t("automation.unknown");
  return (module: string, action: RuleAction): string => {
    switch (action.kind) {
      case "email":
        return [
          t("automation.library.recipientCount", { count: action.recipients.length }),
          action.templateId ? find(names.templates, action.templateId) : action.subject,
        ].join(" · ");
      case "create_task":
        return [
          action.subject,
          action.dueInDays === null
            ? ""
            : t("automation.library.dueIn", { count: action.dueInDays }),
          action.ownerId ? find(names.users, action.ownerId) : t("automation.recordOwner"),
        ]
          .filter(Boolean)
          .join(" · ");
      case "field_update": {
        const label = display.getFieldLabel(module, {
          apiName: action.field,
          label: names.fields[module]?.[action.field] ?? action.field,
        });
        const { value } = action;
        const text = Array.isArray(value)
          ? value.join(", ")
          : value === null || value === ""
            ? t("automation.library.emptied")
            : typeof value === "object"
              ? value.id
              : String(value);
        const person = names.users.find(({ id }) => id === text);
        return `${label} → ${person?.name ?? text}`;
      }
      case "webhook":
        return `${action.method} ${action.url}`;
      case "function":
        return find(names.functions, action.functionId);
      case "circuit":
        return find(names.circuits, action.circuitId);
      case "notification":
        return action.message;
      case "add_tags":
        return action.tags.join(", ");
      case "assign_owner":
        return action.to.kind === "user"
          ? find(names.users, action.to.id)
          : t("automation.byRule", { name: find(names.assignmentRules, action.to.id) });
    }
  };
}

export function ActionLibraryPage({
  orgSlug,
  tab,
  actions,
  inline,
  failures,
  names,
}: {
  orgSlug: string;
  tab: ActionTab;
  actions: readonly ListedAction[];
  inline: readonly InlineAction[];
  failures: readonly ActionFailure[];
  names: ActionNames;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const modules = useWithMadeModules(AUTOMATION_MODULES);
  const text = useActionText(names);
  const [module, setModule] = useState("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<ListedAction | "new" | null>(null);
  const [extracting, setExtracting] = useState<InlineAction | null>(null);
  const [asking, setAsking] = useState<{ action: ListedAction; release: boolean } | null>(null);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const kinds: readonly RuleAction["kind"][] = ACTION_TABS[tab];
  const base = `/crm/${orgSlug}/settings/actions`;
  const wanted = search.trim().toLocaleLowerCase(format.locale);
  const fits = (of: string, words: string) =>
    (!module || of === module) &&
    (!wanted || words.toLocaleLowerCase(format.locale).includes(wanted));
  const done = () => {
    setOpen(null);
    setExtracting(null);
    router.refresh();
  };

  const shown = actions.filter(
    ({ action, name, module: of }) =>
      kinds.includes(action.kind) && fits(of, `${name} ${text(of, action)}`),
  );
  const list = (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("automation.library.name")}</TableHead>
          <TableHead>{t("automation.module")}</TableHead>
          <TableHead>{t("automation.library.does")}</TableHead>
          <TableHead>{t("automation.library.usedIn")}</TableHead>
          <TableHead>{t("automation.runs")}</TableHead>
          <TableHead>{t("automation.modified")}</TableHead>
          <TableHead>
            <span className="sr-only">{t("automation.edit")}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody columnCount={7} emptyMessage={t("automation.library.empty")}>
        {shown.map((action) => {
          const { id, name, uses, usage } = action;
          return (
            <TableRow key={id}>
              <TableCell>
                <Button
                  variant="ghost"
                  size="compact"
                  aria-label={t("automation.library.edit", { name })}
                  onPress={() => setOpen(action)}
                >
                  {name}
                </Button>
                {action.description && (
                  <span className="block text-text-muted">{action.description}</span>
                )}
              </TableCell>
              <TableCell>{display.getModulePlural(action.module)}</TableCell>
              <TableCell>
                {kinds.length > 1 && (
                  <span className="block text-text-muted">
                    {t(`automation.kind.${action.action.kind}`)}
                  </span>
                )}
                {text(action.module, action.action)}
                {action.action.kind === "function" && (
                  <span className="block text-text-muted">
                    {t("automation.library.runAs", {
                      name:
                        names.users.find(
                          ({ id: user }) =>
                            action.action.kind === "function" && user === action.action.runAs,
                        )?.name ?? t("automation.unknown"),
                    })}
                  </span>
                )}
              </TableCell>
              <TableCell>
                <UsesList orgSlug={orgSlug} uses={uses} />
              </TableCell>
              <TableCell>
                {usage.total}
                {usage.failed + usage.notSent > 0 && (
                  <span className="block text-text-muted">
                    {t("automation.library.problemsCount", {
                      failed: usage.failed,
                      notSent: usage.notSent,
                    })}
                  </span>
                )}
              </TableCell>
              <TableCell>{formatDateTime(action.updatedAt, format)}</TableCell>
              <TableCell>
                <div className="flex gap-1">
                  {uses.length > 0 && uses.every(({ kind }) => kind === "workflow") && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("automation.library.releaseOf", { name })}
                      onPress={() => setAsking({ action, release: true })}
                    >
                      {t("automation.library.release")}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    isDisabled={uses.length > 0}
                    aria-label={t("automation.library.deleteOf", { name })}
                    onPress={() => setAsking({ action, release: false })}
                  >
                    {t("automation.delete")}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );

  const inRules = (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("automation.name")}</TableHead>
          <TableHead>{t("automation.module")}</TableHead>
          <TableHead>{t("automation.library.kind")}</TableHead>
          <TableHead>{t("automation.library.does")}</TableHead>
          <TableHead>
            <span className="sr-only">{t("automation.library.extract")}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody columnCount={5} emptyMessage={t("automation.library.noneInRules")}>
        {inline
          .filter(({ rule, module: of, action }) => fits(of, `${rule.name} ${text(of, action)}`))
          .map((found) => {
            const { rule, place, action } = found;
            return (
              <TableRow key={`${rule.id}:${place.branch}:${place.scheduled}:${place.index}`}>
                <TableCell>
                  <Link href={`/crm/${orgSlug}/settings/workflow-rules/${rule.id}`}>
                    {rule.name}
                  </Link>
                </TableCell>
                <TableCell>{display.getModulePlural(found.module)}</TableCell>
                <TableCell>{t(`automation.kind.${action.kind}`)}</TableCell>
                <TableCell>{text(found.module, action)}</TableCell>
                <TableCell>
                  <Button variant="ghost" size="sm" onPress={() => setExtracting(found)}>
                    {t("automation.library.extract")}
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
      </TableBody>
    </Table>
  );

  const failed = (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("automation.logTime")}</TableHead>
          <TableHead>{t("automation.library.source")}</TableHead>
          <TableHead>{t("automation.actions")}</TableHead>
          <TableHead>{t("automation.logRecord")}</TableHead>
          <TableHead>{t("automation.logResult")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody columnCount={5} emptyMessage={t("automation.library.noFailures")}>
        {failures
          .filter(({ module: of, source, step }) => fits(of, `${source} ${step.saved?.name ?? ""}`))
          .map(({ step, ...run }, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: one run can fail in several places
            <TableRow key={`${run.runId}:${index}`}>
              <TableCell>{formatDateTime(run.at, format)}</TableCell>
              <TableCell>{run.source}</TableCell>
              <TableCell>
                {step.saved?.name ?? t(`automation.kind.${step.action.kind}`)}
                {step.action.kind === "webhook" && (
                  <span className="block text-text-muted">{step.action.url}</span>
                )}
              </TableCell>
              <TableCell>
                <Link href={moduleRecordPath(orgSlug, run.module, run.recordId)}>
                  {run.recordLabel || run.recordId}
                </Link>
              </TableCell>
              <TableCell>
                {t(`automation.runStatus.${step.state}`)}
                <span className="block text-text-muted">
                  {[step.reason && t(`automation.reason.${step.reason}`), step.detail]
                    .filter(Boolean)
                    .join(": ")}
                </span>
              </TableCell>
            </TableRow>
          ))}
      </TableBody>
    </Table>
  );

  return (
    <section aria-label={t("automation.library.title")} className={panelClass}>
      <h2 className="text-xl font-semibold text-text">{t("automation.library.title")}</h2>
      <p className="text-md text-text-muted">{t("automation.library.intro")}</p>
      <nav
        aria-label={t("automation.library.title")}
        className="flex flex-wrap gap-6 border-b border-border text-md"
      >
        {(Object.keys(ACTION_TABS) as ActionTab[]).map((id) => (
          <Link
            key={id}
            href={`${base}/${id}`}
            aria-current={id === tab ? "page" : undefined}
            className={
              id === tab
                ? "border-b-2 border-primary pb-2 font-semibold text-text"
                : "pb-2 text-text-muted"
            }
          >
            {t(`automation.library.tab.${id}`)}
          </Link>
        ))}
      </nav>
      <p className="text-sm text-text-muted">{t(`automation.library.about.${tab}`)}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Choice
          hideLabel
          label={t("automation.filterModule")}
          value={module}
          options={[
            { id: "", label: t("automation.allModules") },
            ...modules.map((id) => ({ id: id as string, label: display.getModulePlural(id) })),
          ]}
          onChange={setModule}
        />
        <input
          type="search"
          aria-label={t("automation.library.search")}
          placeholder={t("automation.library.search")}
          className={controlClass}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <div className="grow" />
        {kinds[0] && (
          <Button onPress={() => setOpen("new")}>{t(`automation.library.new.${kinds[0]}`)}</Button>
        )}
      </div>
      <ActionProblem result={result} />
      {tab === "rules" ? inRules : tab === "failures" ? failed : list}
      {open && (
        <ActionDialog
          orgSlug={orgSlug}
          kinds={open === "new" ? kinds : [open.action.kind]}
          {...(open === "new" ? {} : { existing: open })}
          onClose={() => setOpen(null)}
          onDone={done}
        />
      )}
      {extracting && (
        <ExtractDialog
          orgSlug={orgSlug}
          found={extracting}
          onClose={() => setExtracting(null)}
          onDone={done}
        />
      )}
      <ConfirmDialog
        tone="danger"
        title={t(
          asking?.release ? "automation.library.releaseTitle" : "automation.library.deleteTitle",
        )}
        message={t(
          asking?.release ? "automation.library.releaseText" : "automation.library.deleteText",
          { name: asking?.action.name ?? "", count: asking?.action.uses.length ?? 0 },
        )}
        confirmLabel={t(asking?.release ? "automation.library.release" : "automation.delete")}
        cancelLabel={t("automation.cancel")}
        isOpen={asking !== null}
        onOpenChange={(next) => {
          if (!next) setAsking(null);
        }}
        onConfirm={async () => {
          if (!asking) return;
          const change = asking.release ? releaseAction : deleteAction;
          const answer = await change(orgSlug, asking.action.id).catch(() => NO_ANSWER);
          setResult(answer);
          router.refresh();
        }}
      />
    </section>
  );
}

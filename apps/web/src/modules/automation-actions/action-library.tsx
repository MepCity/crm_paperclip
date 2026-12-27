"use client";

import type { ActionFailure, ListedAction } from "@crm/core/automation";
import { AUTOMATION_MODULES, type InlineAction, type RuleAction } from "@crm/core/automation/model";
import { formatDateTime } from "@crm/core/format";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SettingsListSearch } from "@/components/settings/list-search";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { Switch } from "@/components/ui/switch";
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
import { setWebhookDelivery } from "@/modules/automation-rules/actions";
import {
  HeaderFilter,
  PageHead,
  PageLinks,
  Pills,
  RowMenu,
} from "@/modules/automation-rules/list-parts";
import type { Named } from "@/modules/automation-rules/types";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER, panelClass } from "@/modules/functions/shared";
import { ActionDialog, ActionProblem, ExtractDialog } from "./action-dialog";
import { deleteAction, releaseAction } from "./actions";
import { ACTION_TABS, ACTION_VIEWS, type ActionTab, type ActionView, SHOWN_TABS } from "./tabs";
import { UsesList } from "./uses-list";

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
            : t(
                `automation.library.${action.dueUnit === "business_days" ? "dueInWork" : "dueIn"}`,
                { count: action.dueInDays },
              ),
          action.ownerId ? find(names.users, action.ownerId) : t("automation.recordOwner"),
        ]
          .filter(Boolean)
          .join(" · ");
      case "field_update": {
        const label = display.getFieldLabel(module, {
          apiName: action.field,
          label: names.fields[module]?.[action.field] ?? action.field,
        });
        return `${label} → ${valueText(t, names, action.value)}`;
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

/** The columns between the name and the date, by what the actions of a tab do. */
function useActionCells(names: ActionNames) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const find = (list: readonly Named[], id: string) =>
    list.find((item) => item.id === id)?.name ?? t("automation.unknown");
  const choice = (field: string, value: string) =>
    display.getPicklistOptionLabel("Tasks", field, { displayValue: value, storedValue: value });
  return (kind: RuleAction["kind"] | undefined) => {
    const column = <K extends RuleAction["kind"]>(
      head: string,
      cell: (action: Extract<RuleAction, { kind: K }>, module: string) => string,
    ) => ({
      head,
      cell: ({ action, module }: ListedAction) =>
        action.kind === kind ? cell(action as Extract<RuleAction, { kind: K }>, module) : "",
    });
    switch (kind) {
      case "email":
        return {
          before: [
            column<"email">(t("automation.library.recipientsColumn"), ({ recipients }) =>
              String(recipients.length),
            ),
          ],
          after: [
            column<"email">(t("automation.library.templateColumn"), ({ templateId, subject }) =>
              templateId ? find(names.templates, templateId) : subject,
            ),
          ],
        };
      case "create_task":
        return {
          before: [],
          after: [
            column<"create_task">(t("automation.library.dueColumn"), ({ dueInDays, dueUnit }) => {
              if (dueInDays === null) return "—";
              const side = dueInDays < 0 ? ("dueBefore" as const) : ("dueAfter" as const);
              return t(
                `automation.library.${dueUnit === "business_days" ? (`${side}Work` as const) : side}`,
                {
                  count: Math.abs(dueInDays),
                },
              );
            }),
            column<"create_task">(t("automation.priority"), ({ priority }) =>
              priority ? choice("Priority", priority) : "—",
            ),
            column<"create_task">(t("automation.status"), ({ status }) =>
              status ? choice("Status", status) : "—",
            ),
            column<"create_task">(t("automation.library.assignedColumn"), ({ ownerId }) =>
              ownerId ? find(names.users, ownerId) : t("automation.recordOwner"),
            ),
          ],
        };
      case "field_update":
        return {
          before: [],
          after: [
            column<"field_update">(t("automation.library.fieldColumn"), ({ field }, module) =>
              display.getFieldLabel(module, {
                apiName: field,
                label: names.fields[module]?.[field] ?? field,
              }),
            ),
            column<"field_update">(t("automation.library.valueColumn"), ({ value }) =>
              value === true ? "✓" : valueText(t, names, value),
            ),
          ],
        };
      case "webhook":
        return {
          before: [],
          after: [column<"webhook">(t("automation.library.urlColumn"), ({ url }) => url)],
        };
      default:
        return null;
    }
  };
}

function valueText(
  t: ReturnType<typeof useUiTranslations>,
  names: ActionNames,
  value: Extract<RuleAction, { kind: "field_update" }>["value"],
): string {
  const text = Array.isArray(value)
    ? value.join(", ")
    : value === null || value === ""
      ? t("automation.library.emptied")
      : typeof value === "object"
        ? value.id
        : String(value);
  return names.users.find(({ id }) => id === text)?.name ?? text;
}

export function ActionLibraryPage({
  orgSlug,
  tab,
  actions,
  inline,
  failures,
  names,
  webhooks,
}: {
  orgSlug: string;
  tab: ActionTab;
  actions: readonly ListedAction[];
  inline: readonly InlineAction[];
  failures: readonly ActionFailure[];
  names: ActionNames;
  /** Whether webhooks are sent; only an administrator, who may switch it, gets it. */
  webhooks?: { enabled: boolean };
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const modules = useWithMadeModules(AUTOMATION_MODULES);
  const text = useActionText(names);
  const cells = useActionCells(names)(
    ACTION_TABS[tab].length === 1 ? ACTION_TABS[tab][0] : undefined,
  );
  const [view, setView] = useState<ActionView>("list");
  const [module, setModule] = useState("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<ListedAction | "new" | null>(null);
  const [switching, setSwitching] = useState(false);
  const [extracting, setExtracting] = useState<InlineAction | null>(null);
  const [asking, setAsking] = useState<{ action: ListedAction; release: boolean } | null>(null);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const kinds: readonly RuleAction["kind"][] = ACTION_TABS[tab];
  const views = ACTION_VIEWS[tab];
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
  const moduleFilter = (
    <HeaderFilter
      label={t("automation.filterModule")}
      all={t("automation.all")}
      value={module}
      options={modules.map((id) => ({ id: id as string, label: display.getModulePlural(id) }))}
      onChange={setModule}
    />
  );
  const person = (id: string) =>
    names.users.find((user) => user.id === id)?.name ?? t("automation.unknown");
  const list = (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>
            {t(tab === "tasks" ? "automation.subject" : "automation.library.name")}
          </TableHead>
          {cells?.before.map(({ head }) => (
            <TableHead key={head}>{head}</TableHead>
          ))}
          <TableHead>{moduleFilter}</TableHead>
          {cells ? (
            cells.after.map(({ head }) => <TableHead key={head}>{head}</TableHead>)
          ) : (
            <>
              <TableHead>{t("automation.library.does")}</TableHead>
              <TableHead>{t("automation.library.usedIn")}</TableHead>
            </>
          )}
          <TableHead>{t("automation.modified")}</TableHead>
          <TableHead>
            <span className="sr-only">{t("automation.edit")}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody
        columnCount={cells ? 4 + cells.before.length + cells.after.length : 6}
        emptyMessage={t(
          tab === "webhooks" ? "automation.library.noWebhooks" : "automation.library.empty",
        )}
      >
        {shown.map((action) => {
          const { id, name, uses } = action;
          const inWorkflows = uses.length > 0 && uses.every(({ kind }) => kind === "workflow");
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
              {cells?.before.map(({ head, cell }) => (
                <TableCell key={head}>{cell(action)}</TableCell>
              ))}
              <TableCell>{display.getModulePlural(action.module)}</TableCell>
              {cells ? (
                cells.after.map(({ head, cell }) => (
                  <TableCell key={head}>{cell(action)}</TableCell>
                ))
              ) : (
                <>
                  <TableCell>
                    {kinds.length > 1 && (
                      <span className="block text-text-muted">
                        {t(`automation.kind.${action.action.kind}`)}
                      </span>
                    )}
                    {text(action.module, action.action)}
                    {action.action.kind === "function" && (
                      <span className="block text-text-muted">
                        {t("automation.library.runAs", { name: person(action.action.runAs ?? "") })}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    <UsesList orgSlug={orgSlug} uses={uses} />
                  </TableCell>
                </>
              )}
              <TableCell>
                {person(action.updatedBy)}
                <span className="block text-text-muted">
                  {formatDateTime(action.updatedAt, format)}
                </span>
              </TableCell>
              <TableCell>
                <RowMenu
                  name={name}
                  actions={[
                    ...(inWorkflows
                      ? [
                          {
                            id: "release",
                            label: t("automation.library.release"),
                            onAction: () => setAsking({ action, release: true }),
                          },
                        ]
                      : []),
                    {
                      id: "delete",
                      label: t("automation.delete"),
                      isDisabled: uses.length > 0,
                      onAction: () => setAsking({ action, release: false }),
                    },
                  ]}
                />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );

  const used = shown.filter(({ usage }) => usage.total > 0);
  const usageList = used.length ? (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("automation.library.name")}</TableHead>
          <TableHead>{moduleFilter}</TableHead>
          <TableHead>{t("automation.runs")}</TableHead>
          <TableHead>{t("automation.failed")}</TableHead>
          <TableHead>{t("automation.notSent")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody columnCount={5}>
        {used.map(({ id, name, module: of, usage }) => (
          <TableRow key={id}>
            <TableCell>{name}</TableCell>
            <TableCell>{display.getModulePlural(of)}</TableCell>
            <TableCell>{usage.total}</TableCell>
            <TableCell>{usage.failed}</TableCell>
            <TableCell>{usage.notSent}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  ) : (
    <p className="py-8 text-center text-md text-text-muted">{t("automation.library.noUsage")}</p>
  );

  const inRules = (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("automation.name")}</TableHead>
          <TableHead>{moduleFilter}</TableHead>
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
          .filter(
            ({ step }) => tab === "failures" || kinds.some((kind) => kind === step.action.kind),
          )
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
      <PageLinks
        label={t("automation.library.title")}
        current={tab}
        pages={SHOWN_TABS.map((id) => ({
          id,
          label: t(`automation.library.tab.${id}`),
          href: `${base}/${id}`,
        }))}
      />
      <PageHead
        title={t(`automation.library.heading.${tab}`)}
        intro={t(`automation.library.about.${tab}`)}
      />
      <div className="flex flex-wrap items-center gap-3">
        {/* Of the tabs on the screen the reference CRM searches in the tasks only. */}
        {(tab === "tasks" || !SHOWN_TABS.some((id) => id === tab)) && (
          <SettingsListSearch
            label={t("automation.library.search")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        )}
        {kinds[0] && (
          <Button size="settings" className="ms-auto" onPress={() => setOpen("new")}>
            {t(`automation.library.new.${kinds[0]}`)}
          </Button>
        )}
      </div>
      {views && (
        <Pills
          label={t(`automation.library.heading.${tab}`)}
          current={view}
          pills={views.map((id) => ({
            id,
            label: t(
              id === "list"
                ? `automation.library.heading.${tab}`
                : id === "usage"
                  ? "automation.usage"
                  : "automation.library.tab.failures",
            ),
          }))}
          onChange={setView}
        />
      )}
      <ActionProblem result={result} />
      {tab === "rules"
        ? inRules
        : tab === "failures" || view === "failures"
          ? failed
          : view === "usage"
            ? usageList
            : list}
      {webhooks && view === "list" && (
        <Switch
          label={t("automation.webhookDelivery")}
          description={t("automation.webhookDeliveryHint")}
          isSelected={webhooks.enabled}
          isDisabled={switching}
          onChange={async (enabled) => {
            setSwitching(true);
            const answer = await setWebhookDelivery(orgSlug, enabled).catch(() => null);
            setSwitching(false);
            setResult(answer?.ok ? null : NO_ANSWER);
            router.refresh();
          }}
        />
      )}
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

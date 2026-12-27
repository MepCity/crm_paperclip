"use client";

import type { RuleKind, RuleUsage } from "@crm/core/automation";
import {
  AUTOMATION_MODULES,
  type RuleTrigger,
  type StoredAssignmentRule,
  type StoredWorkflowRule,
} from "@crm/core/automation/model";
import { formatDateTime } from "@crm/core/format";
import { searchKey } from "@crm/core/text";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { SettingsListSearch } from "@/components/settings/list-search";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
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
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { UserAvatarPlaceholder } from "@/components/ui/user-avatar-placeholder";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { AssignmentTabs } from "@/modules/assignment-thresholds/assignment-tabs";
import { cloneRule, deleteRule, reorderRules, setRuleActive } from "./actions";
import { Choice, controlClass, Labeled, Problem } from "./controls";
import { HeaderFilter, PageHead, RowMenu } from "./list-parts";
import type { Named, RuleResult } from "./types";

type Rule = StoredWorkflowRule | StoredAssignmentRule;

/** Module, name and description come first, as they cannot all be changed later. */
function CreateDialog({
  kind,
  base,
  chosen,
  onClose,
}: {
  kind: RuleKind;
  base: string;
  /** The module the list is about. */
  chosen: string;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const modules = useWithMadeModules(AUTOMATION_MODULES);
  const [module, setModule] = useState(modules.some((id) => id === chosen) ? chosen : "");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const title = t(kind === "workflow" ? "automation.createRule" : "automation.createAssignment");
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="create-rule-title"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "min(600px, 95vw)" }}
    >
      <form
        className="space-y-5 p-8"
        onSubmit={(event) => {
          event.preventDefault();
          if (!module || !name.trim()) return;
          router.push(`${base}/new?${new URLSearchParams({ module, name, description })}`);
        }}
      >
        <h2 id="create-rule-title" className="text-xl font-semibold text-text">
          {title}
        </h2>
        <Choice
          label={t("automation.module")}
          value={module}
          options={[
            { id: "", label: t("automation.chooseModule") },
            ...modules.map((id) => ({
              id: id as string,
              label: display.getModulePlural(id),
            })),
          ]}
          onChange={setModule}
        />
        <Labeled label={t("automation.name")}>
          <input
            required
            className={controlClass}
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Labeled>
        <Labeled label={t("automation.description")}>
          <textarea
            className={controlClass}
            rows={2}
            maxLength={1000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Labeled>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("automation.cancel")}
          </Button>
          <Button type="submit" isDisabled={!module || !name.trim()}>
            {t("automation.next")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}

function useTriggerText() {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  return (trigger: RuleTrigger, labels: Readonly<Record<string, string>>): string => {
    const label = (field: string) =>
      display.getFieldLabel("", { apiName: field, label: labels[field] ?? field });
    if (trigger.kind === "record")
      return t(
        trigger.on === "create_or_edit"
          ? "automation.createOrEdit"
          : `automation.when.${trigger.on}`,
      );
    if (trigger.kind === "note") return t("automation.when.note");
    if (trigger.kind === "field")
      return t("automation.when.changeOf", {
        fields: trigger.fields.map(({ field }) => label(field)).join(", "),
      });
    const when =
      trigger.direction === "on"
        ? t("automation.when.onDate")
        : `${trigger.amount} ${t(`automation.units.${trigger.unit}`)} ${t(
            `automation.when.${trigger.direction}`,
          )}`;
    return t("automation.when.dateOf", { field: label(trigger.field), when });
  };
}

export function RuleList({
  orgSlug,
  kind,
  rules,
  users,
  fieldLabels = {},
  usage = {},
}: {
  orgSlug: string;
  kind: RuleKind;
  rules: readonly Rule[];
  users: readonly Named[];
  /** Field labels per module, for the fields named by triggers. */
  fieldLabels?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  usage?: Readonly<Record<string, RuleUsage>>;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const modules = useWithMadeModules(AUTOMATION_MODULES);
  const triggerText = useTriggerText();
  // The menu of a module opens the list with that module chosen.
  const asked = useSearchParams().get("module") ?? "";
  const [module, setModule] = useState(modules.some((id) => id === asked) ? asked : "");
  const [state, setState] = useState<"on" | "off" | "">("");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Rule | null>(null);
  const [order, setOrder] = useState<readonly string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<RuleResult<unknown> | null>(null);
  const base = `/crm/${orgSlug}/settings/${kind}-rules`;
  const workflow = kind === "workflow";
  const person = (id: string) =>
    id ? (users.find((user) => user.id === id)?.name ?? t("automation.unknown")) : "—";

  const run = async <T,>(work: () => Promise<RuleResult<T>>, done?: (value: T) => void) => {
    setBusy(true);
    setResult(null);
    const outcome = await work().catch((): RuleResult<T> => ({ ok: false, code: "error" }));
    setBusy(false);
    setResult(outcome);
    if (!outcome.ok) return;
    if (done) done(outcome.value);
    else router.refresh();
  };

  /** The rules of the chosen module: only these have an order. */
  const ofModule = module ? rules.filter((rule) => rule.module === module) : [];
  const wanted = searchKey(query.trim());
  const filtered = rules.filter(
    (rule) =>
      (!module || rule.module === module) &&
      (!state || rule.active === (state === "on")) &&
      (!wanted || searchKey(`${rule.name} ${rule.description}`).includes(wanted)),
  );
  const shown = order
    ? order.flatMap((id) => filtered.find((rule) => rule.id === id) ?? [])
    : filtered;
  const move = (from: number, to: number) => {
    const next = [...(order ?? [])];
    next.splice(to, 0, ...next.splice(from, 1));
    setOrder(next);
  };
  const columns = workflow ? 7 : 5;
  const activeSwitch = ({ id, name, active }: Rule) => (
    <Switch
      hideLabel
      label={t("automation.activate", { name })}
      isSelected={active}
      isDisabled={busy}
      onChange={(next) => run(() => setRuleActive(orgSlug, kind, id, next))}
    />
  );

  const table = (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("automation.name")}</TableHead>
          <TableHead>
            <HeaderFilter
              label={t("automation.filterModule")}
              all={t(workflow ? "automation.all" : "automation.allModules")}
              value={module}
              options={modules.map((id) => ({
                id: id as string,
                label: display.getModulePlural(id),
              }))}
              onChange={(next) => {
                setModule(next);
                setOrder(null);
              }}
            />
          </TableHead>
          {workflow ? (
            <>
              <TableHead>{t("automation.executeOn")}</TableHead>
              <TableHead>{t("automation.actions")}</TableHead>
              <TableHead>{t("automation.modified")}</TableHead>
              <TableHead>
                <HeaderFilter<"on" | "off">
                  label={t("automation.filterStatus")}
                  all={t("automation.status")}
                  value={state}
                  options={[
                    { id: "on", label: t("automation.active") },
                    { id: "off", label: t("automation.inactive") },
                  ]}
                  onChange={(next) => {
                    setState(next);
                    setOrder(null);
                  }}
                />
              </TableHead>
            </>
          ) : (
            <>
              <TableHead>{t("automation.createdBy")}</TableHead>
              <TableHead>{t("automation.modifiedBy")}</TableHead>
            </>
          )}
          <TableHead>
            <span className="sr-only">{t("automation.edit")}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody columnCount={columns} emptyMessage={t("automation.empty")}>
        {shown.map((rule, index) => {
          const { name } = rule;
          return (
            <TableRow key={rule.id}>
              <TableCell>
                {workflow && rule.description ? (
                  <TooltipTrigger>
                    <Link href={`${base}/${rule.id}`}>{name}</Link>
                    <Tooltip>{rule.description}</Tooltip>
                  </TooltipTrigger>
                ) : (
                  <Link href={`${base}/${rule.id}`}>{name}</Link>
                )}
                {!workflow && rule.description && (
                  <span className="block text-text-muted">{rule.description}</span>
                )}
              </TableCell>
              <TableCell>{display.getModulePlural(rule.module)}</TableCell>
              {"trigger" in rule ? (
                <>
                  <TableCell>{triggerText(rule.trigger, fieldLabels[rule.module] ?? {})}</TableCell>
                  <TableCell>
                    {rule.branches.reduce(
                      (sum, { actions, scheduled }) =>
                        sum +
                        actions.length +
                        scheduled.reduce((later, block) => later + block.actions.length, 0),
                      0,
                    )}
                  </TableCell>
                  <TableCell>
                    {person(rule.updatedBy)}
                    <span className="block text-text-muted">
                      {formatDateTime(rule.updatedAt, format)}
                    </span>
                  </TableCell>
                  <TableCell>{activeSwitch(rule)}</TableCell>
                </>
              ) : (
                [rule.createdBy, rule.updatedBy].map((id, index) => (
                  <TableCell key={index === 0 ? "creator" : "modifier"}>
                    <span className="flex items-center gap-2">
                      {id && <UserAvatarPlaceholder />}
                      {person(id)}
                    </span>
                  </TableCell>
                ))
              )}
              <TableCell>
                {order ? (
                  <div className="flex gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      isDisabled={index === 0}
                      aria-label={t("automation.moveUp", { name })}
                      onPress={() => move(index, index - 1)}
                    >
                      ↑
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      isDisabled={index === shown.length - 1}
                      aria-label={t("automation.moveDown", { name })}
                      onPress={() => move(index, index + 1)}
                    >
                      ↓
                    </Button>
                  </div>
                ) : (
                  <RowMenu
                    name={name}
                    actions={[
                      // The list of the reference CRM does not show this state, so it is set here.
                      ...(workflow
                        ? []
                        : [
                            {
                              id: "active",
                              label: t(rule.active ? "automation.turnOff" : "automation.turnOn"),
                              isDisabled: busy,
                              onAction: () =>
                                void run(() => setRuleActive(orgSlug, kind, rule.id, !rule.active)),
                            },
                          ]),
                      {
                        id: "clone",
                        label: t("automation.clone"),
                        isDisabled: busy,
                        onAction: () =>
                          void run(() =>
                            cloneRule(orgSlug, kind, rule.id, t("automation.copyOf", { name })),
                          ),
                      },
                      {
                        id: "delete",
                        label: t("automation.delete"),
                        isDisabled: busy,
                        onAction: () => setDeleting(rule),
                      },
                    ]}
                  />
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );

  const search = (
    <SettingsListSearch
      label={t("automation.search")}
      value={query}
      onChange={(event) => {
        setQuery(event.target.value);
        setOrder(null);
      }}
    />
  );
  const buttons = order ? (
    <>
      <Button variant="secondary" onPress={() => setOrder(null)}>
        {t("automation.cancel")}
      </Button>
      <Button
        isDisabled={busy}
        onPress={() =>
          run(
            () => reorderRules(orgSlug, module, order),
            () => {
              setOrder(null);
              router.refresh();
            },
          )
        }
      >
        {t("automation.saveOrder")}
      </Button>
    </>
  ) : (
    <>
      {workflow && (
        <>
          <Button variant="secondary" laterModule="P3">
            {t("automation.createWithZia")}
          </Button>
          <Button
            variant="secondary"
            {...(ofModule.length < 2
              ? { laterModule: "P3" as const, unavailableReason: t("automation.reorderHint") }
              : {})}
            onPress={() => {
              setQuery("");
              setState("");
              setOrder(ofModule.map(({ id }) => id));
            }}
          >
            {t("automation.reorder")}
          </Button>
        </>
      )}
      <Button
        size="settings"
        className={workflow ? undefined : "gap-(--size-settings-assignment-icon-gap)"}
        onPress={() => setCreating(true)}
      >
        {!workflow && <Icons.plus className="size-4" aria-hidden />}
        {t(workflow ? "automation.createRule" : "automation.createAssignment")}
      </Button>
    </>
  );
  const rulesPanel = (
    <div className="space-y-4">
      {workflow ? (
        <>
          <PageHead title={t("automation.workflowTitle")} intro={t("automation.workflowIntro")} />
          <div className="flex flex-wrap items-center gap-3">
            {search}
            <div className="ml-auto flex flex-wrap items-center gap-3">{buttons}</div>
          </div>
        </>
      ) : (
        <>
          <PageHead
            title={t("automation.assignmentTitle")}
            intro={t("automation.assignmentIntro")}
          />
          <div className="flex flex-wrap justify-end gap-3">{buttons}</div>
        </>
      )}
      {table}
    </div>
  );

  return (
    <section
      aria-label={t(workflow ? "automation.workflowTitle" : "automation.assignmentTitle")}
      className={`min-h-screen rounded-lg border border-border bg-surface p-6 shadow-xs ${workflow ? "space-y-4" : ""}`}
    >
      {!workflow && <AssignmentTabs orgSlug={orgSlug} current="rules" />}
      {workflow && <Problem result={result} />}
      {workflow ? (
        <Tabs>
          <TabList aria-label={t("automation.workflowTitle")}>
            <Tab id="rules">{t("automation.rules")}</Tab>
            <Tab id="usage">{t("automation.usage")}</Tab>
          </TabList>
          <TabPanel id="rules">{rulesPanel}</TabPanel>
          <TabPanel id="usage">
            <h2 className="mb-4 text-xl font-semibold text-text">{t("automation.usage")}</h2>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("automation.name")}</TableHead>
                  <TableHead>{t("automation.module")}</TableHead>
                  <TableHead>{t("automation.runs")}</TableHead>
                  <TableHead>{t("automation.failed")}</TableHead>
                  <TableHead>{t("automation.notSent")}</TableHead>
                  <TableHead>{t("automation.lastRun")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody columnCount={6} emptyMessage={t("automation.empty")}>
                {rules.map(({ id, name, module: of }) => {
                  const row = usage[id];
                  return (
                    <TableRow key={id}>
                      <TableCell>
                        <Link href={`${base}/${id}`}>{name}</Link>
                      </TableCell>
                      <TableCell>{display.getModulePlural(of)}</TableCell>
                      <TableCell>{row?.total ?? 0}</TableCell>
                      <TableCell>{row?.failed ?? 0}</TableCell>
                      <TableCell>{row?.notSent ?? 0}</TableCell>
                      <TableCell>
                        {row?.lastRunAt ? formatDateTime(row.lastRunAt, format) : "—"}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TabPanel>
        </Tabs>
      ) : (
        <div className="space-y-4 pt-(--size-settings-assignment-heading-gap)">
          <Problem result={result} />
          {rulesPanel}
        </div>
      )}
      {creating && (
        <CreateDialog kind={kind} base={base} chosen={module} onClose={() => setCreating(false)} />
      )}
      <ConfirmDialog
        tone="danger"
        title={t("automation.deleteTitle")}
        message={t("automation.deleteText", { name: deleting?.name ?? "" })}
        confirmLabel={t("automation.delete")}
        cancelLabel={t("automation.cancel")}
        isOpen={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        onConfirm={() => (deleting ? run(() => deleteRule(orgSlug, kind, deleting.id)) : undefined)}
      />
    </section>
  );
}

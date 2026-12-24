"use client";

import type {
  DefaultAccess,
  GroupDetail,
  RoleNode,
  SharingLevel,
  SharingRuleDetail,
  SubjectKind,
} from "@crm/core/access";
import { OWNED_MODULES } from "@crm/core/access/catalogue";
import { useCallback, useMemo, useState } from "react";
import { useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { Icons } from "@/components/ui/icon";
import { Select, SelectItem } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TextField } from "@/components/ui/text-field";
import { accessNames } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMadeModules, useOpenModules } from "@/lib/made-modules-context";
import { createAccessClient } from "./api";
import {
  errorText,
  HelpText,
  LEVEL_KEYS,
  Screen,
  SHARING_LEVEL_KEYS,
  SUBJECT_KIND_KEYS,
  useLoad,
  useModuleName,
} from "./shared";

type Data = {
  defaults: { module: string; level: DefaultAccess }[];
  rules: SharingRuleDetail[];
  roles: RoleNode[];
  groups: GroupDetail[];
};

const LEVEL_ITEMS = Object.entries(LEVEL_KEYS).map(([id, labelKey]) => ({ id, labelKey }));
const RULE_LEVEL_ITEMS = Object.entries(SHARING_LEVEL_KEYS).map(([id, labelKey]) => ({
  id,
  labelKey,
}));
const KIND_ITEMS = Object.entries(SUBJECT_KIND_KEYS).map(([id, labelKey]) => ({ id, labelKey }));

function subjectOptions(kind: SubjectKind, data: Data): { id: string; name: string }[] {
  return kind === "group" ? data.groups : data.roles;
}

function subjectName(kind: SubjectKind, id: string, data: Data): string | undefined {
  return subjectOptions(kind, data).find((o) => o.id === id)?.name;
}

function SubjectFields({
  prefix,
  typeLabel,
  kind,
  id,
  data,
  onKind,
  onId,
}: {
  prefix: string;
  typeLabel: string;
  kind: SubjectKind;
  id: string;
  data: Data;
  onKind: (k: SubjectKind) => void;
  onId: (id: string) => void;
}) {
  const t = useUiTranslations();
  return (
    <div className="flex gap-2">
      <Select
        label={typeLabel}
        items={KIND_ITEMS}
        selectedKey={kind}
        onSelectionChange={(key) => {
          onKind(String(key) as SubjectKind);
          onId("");
        }}
      >
        {(item) => <SelectItem id={item.id}>{t(item.labelKey)}</SelectItem>}
      </Select>
      <Select
        label={prefix}
        items={subjectOptions(kind, data)}
        selectedKey={id || null}
        onSelectionChange={(key) => onId(String(key))}
        isRequired
      >
        {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
      </Select>
    </div>
  );
}

function RuleDialog({
  orgSlug,
  data,
  module,
  rule,
  label,
  onDone,
}: {
  orgSlug: string;
  data: Data;
  module: string;
  rule?: SharingRuleDetail;
  label: string;
  onDone: () => void;
}) {
  const t = useUiTranslations();
  const moduleName = useModuleName();
  const api = useMemo(() => createAccessClient(orgSlug), [orgSlug]);
  const [name, setName] = useState(rule?.name ?? "");
  const [sourceKind, setSourceKind] = useState<SubjectKind>(rule?.sourceKind ?? "role");
  const [sourceId, setSourceId] = useState(rule?.sourceId ?? "");
  const [targetKind, setTargetKind] = useState<SubjectKind>(rule?.targetKind ?? "role");
  const [targetId, setTargetId] = useState(rule?.targetId ?? "");
  const [level, setLevel] = useState<SharingLevel>(rule?.level ?? "read");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <DialogTrigger>
      <Button variant={rule ? "secondary" : "primary"}>{label}</Button>
      <Dialog
        title={
          rule
            ? t("access.dataSharing.editRuleTitle")
            : t("access.dataSharing.newRuleTitle", { module: moduleName(module) })
        }
      >
        {({ close }) => (
          <form
            className="flex flex-col gap-4"
            onSubmit={async (event) => {
              event.preventDefault();
              setBusy(true);
              setError(null);
              try {
                await api.saveSharingRule(rule?.id ?? null, {
                  module,
                  name,
                  sourceKind,
                  sourceId,
                  targetKind,
                  targetId,
                  level,
                });
                close();
                onDone();
              } catch (e) {
                setError(errorText(e, t));
                setBusy(false);
              }
            }}
          >
            {error ? <Alert variant="danger">{error}</Alert> : null}
            <TextField
              label={t("access.dataSharing.ruleNameField")}
              value={name}
              onChange={setName}
              isRequired
            />
            <SubjectFields
              prefix={t("access.dataSharing.recordsOwnedBy")}
              typeLabel={t("access.dataSharing.ownerType")}
              kind={sourceKind}
              id={sourceId}
              data={data}
              onKind={setSourceKind}
              onId={setSourceId}
            />
            <SubjectFields
              prefix={t("access.dataSharing.shareWith")}
              typeLabel={t("access.dataSharing.targetType")}
              kind={targetKind}
              id={targetId}
              data={data}
              onKind={setTargetKind}
              onId={setTargetId}
            />
            <Select
              label={t("access.dataSharing.accessLevel")}
              items={RULE_LEVEL_ITEMS}
              selectedKey={level}
              onSelectionChange={(key) => setLevel(String(key) as SharingLevel)}
            >
              {(item) => <SelectItem id={item.id}>{t(item.labelKey)}</SelectItem>}
            </Select>
            <Button type="submit" isPending={busy}>
              {t("access.dataSharing.saveRule")}
            </Button>
          </form>
        )}
      </Dialog>
    </DialogTrigger>
  );
}

/** Row order of the module table, as in the reference; modules it lacks follow. */
const DISPLAY_ORDER = [
  "Leads",
  "Accounts",
  "Contacts",
  "Deals",
  "Campaigns",
  "Tasks",
  "Meetings",
  "Calls",
  "Cases",
  "Solutions",
];
const DISPLAY_MODULES = [
  ...DISPLAY_ORDER.filter((m) => (OWNED_MODULES as readonly string[]).includes(m)),
  ...OWNED_MODULES.filter((m) => !DISPLAY_ORDER.includes(m)),
];

export function DataSharingScreen({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  const moduleName = useModuleName();
  const api = useMemo(() => createAccessClient(orgSlug), [orgSlug]);
  const load = useCallback(
    async (): Promise<Data> => ({
      defaults: await api.getModuleDefaults(),
      rules: await api.listSharingRules(),
      roles: accessNames(await api.listRoles(), t),
      groups: await api.listGroups(),
    }),
    [api, t],
  );
  const [state, reload] = useLoad(load);
  const [tab, setTab] = useState<"defaults" | "rules">("defaults");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, DefaultAccess>>({});
  const unsaved = useUnsavedChanges(Object.keys(draft).length > 0);
  const made = useMadeModules().map(({ apiName }) => apiName);
  const shown = useOpenModules(DISPLAY_MODULES);
  const ruled = useOpenModules(OWNED_MODULES);
  const [ruleModule, setRuleModule] = useState<string>(OWNED_MODULES[0]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <Screen state={state} title={t("access.tabs.dataSharing")}>
      {(data) => {
        const levelOf = (module: string): DefaultAccess =>
          draft[module] ?? data.defaults.find((d) => d.module === module)?.level ?? "private";
        const moduleRules = data.rules.filter((r) => r.module === ruleModule);
        const subject = (kind: SubjectKind, id: string) =>
          t("access.common.subject", {
            kind: t(SUBJECT_KIND_KEYS[kind]),
            name: subjectName(kind, id, data) ?? t("access.common.unknown"),
          });
        return (
          <>
            {unsaved.dialog}
            <div className="flex items-center justify-between gap-4">
              <div role="tablist" className="flex gap-2">
                {(
                  [
                    ["defaults", t("access.dataSharing.defaultsTab")],
                    ["rules", t("access.dataSharing.rulesTab")],
                  ] as const
                ).map(([id, text]) => (
                  <Button
                    key={id}
                    variant={tab === id ? "primary" : "secondary"}
                    onPress={() => setTab(id)}
                    aria-pressed={tab === id}
                  >
                    {text}
                  </Button>
                ))}
              </div>
              <div className="flex items-center gap-2 text-text-muted">
                {tab === "defaults" ? (
                  <div className="flex gap-2">
                    {editing ? (
                      <>
                        <Button
                          isPending={busy}
                          onPress={async () => {
                            setBusy(true);
                            setError(null);
                            try {
                              await api.putModuleDefaults(
                                [...OWNED_MODULES, ...made].map((module) => ({
                                  module,
                                  level: levelOf(module),
                                })),
                              );
                              setEditing(false);
                              setDraft({});
                              reload();
                            } catch (e) {
                              setError(errorText(e, t));
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          {t("common.actions.save")}
                        </Button>
                        <Button
                          variant="secondary"
                          onPress={() => {
                            setEditing(false);
                            setDraft({});
                            setError(null);
                          }}
                        >
                          {t("common.actions.cancel")}
                        </Button>
                      </>
                    ) : (
                      <Button variant="ghost" size="sm" onPress={() => setEditing(true)}>
                        {t("common.actions.edit")}
                      </Button>
                    )}
                  </div>
                ) : null}
                <Icons.help aria-label={t("access.common.help")} role="img" className="size-5" />
              </div>
            </div>
            {error ? <Alert variant="danger">{error}</Alert> : null}
            {tab === "defaults" ? (
              <>
                <HelpText>{t("access.dataSharing.help")}</HelpText>
                <Card>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t("access.dataSharing.module")}</TableHead>
                          <TableHead>{t("access.dataSharing.defaultAccess")}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody columnCount={2}>
                        {[...shown, ...made].map((module) => (
                          <TableRow key={module}>
                            <TableCell>{moduleName(module)}</TableCell>
                            <TableCell>
                              {editing ? (
                                <Select
                                  label={t("access.dataSharing.moduleDefaultAccess", {
                                    module: moduleName(module),
                                  })}
                                  hideLabel
                                  items={LEVEL_ITEMS}
                                  selectedKey={levelOf(module)}
                                  onSelectionChange={(key) =>
                                    setDraft({ ...draft, [module]: String(key) as DefaultAccess })
                                  }
                                >
                                  {(item) => (
                                    <SelectItem id={item.id}>{t(item.labelKey)}</SelectItem>
                                  )}
                                </Select>
                              ) : (
                                t(LEVEL_KEYS[levelOf(module)])
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              </>
            ) : (
              <>
                <div className="flex items-end gap-3">
                  <Select
                    label={t("access.dataSharing.module")}
                    items={[...ruled, ...made].map((m) => ({ id: m }))}
                    selectedKey={ruleModule}
                    onSelectionChange={(key) => setRuleModule(String(key))}
                  >
                    {(item) => <SelectItem id={item.id}>{moduleName(item.id)}</SelectItem>}
                  </Select>
                  <RuleDialog
                    key={`new-${ruleModule}`}
                    orgSlug={orgSlug}
                    data={data}
                    module={ruleModule}
                    label={t("access.dataSharing.newRule")}
                    onDone={reload}
                  />
                </div>
                <Card>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t("access.dataSharing.ruleName")}</TableHead>
                          <TableHead>{t("access.dataSharing.recordsOwnedBy")}</TableHead>
                          <TableHead>{t("access.dataSharing.sharedWith")}</TableHead>
                          <TableHead>{t("access.dataSharing.access")}</TableHead>
                          <TableHead>{t("access.common.actions")}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody columnCount={5} emptyMessage={t("access.dataSharing.empty")}>
                        {moduleRules.map((rule) => (
                          <TableRow key={rule.id}>
                            <TableCell>{rule.name}</TableCell>
                            <TableCell>{subject(rule.sourceKind, rule.sourceId)}</TableCell>
                            <TableCell>{subject(rule.targetKind, rule.targetId)}</TableCell>
                            <TableCell>{t(SHARING_LEVEL_KEYS[rule.level])}</TableCell>
                            <TableCell>
                              <span className="inline-flex gap-2">
                                <RuleDialog
                                  orgSlug={orgSlug}
                                  data={data}
                                  module={rule.module}
                                  rule={rule}
                                  label={t("common.actions.edit")}
                                  onDone={reload}
                                />
                                <Button
                                  variant="danger"
                                  aria-label={t("access.common.deleteName", { name: rule.name })}
                                  onPress={async () => {
                                    try {
                                      await api.deleteSharingRule(rule.id);
                                      reload();
                                    } catch (e) {
                                      setError(errorText(e, t));
                                    }
                                  }}
                                >
                                  {t("common.actions.delete")}
                                </Button>
                              </span>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              </>
            )}
          </>
        );
      }}
    </Screen>
  );
}

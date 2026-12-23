"use client";

import { formatDateTime } from "@crm/core/format";
import { mergeToken } from "@crm/core/mail/merge";
import { searchKey } from "@crm/core/text";
import { VARIABLE_LIMITS, type Variable, type VariableGroup } from "@crm/core/variables/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { controlClass } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER, panelClass, Refusal } from "@/modules/functions/shared";
import { Uses } from "./uses";
import { loadVariableUses, removeGroup, removeVariable } from "./variable-actions";
import { GroupDialog, groupName, ValuesDialog, VariableDialog } from "./variable-dialogs";
import { useVariableText } from "./variable-value";

type Open =
  | { kind: "variable"; variable?: Variable }
  | { kind: "group"; group?: VariableGroup }
  | { kind: "values"; group: VariableGroup }
  | { kind: "delete"; variable: Variable }
  | { kind: "deleteGroup"; group: VariableGroup }
  | null;

export function VariablesScreen({
  orgSlug,
  groups,
  users,
}: {
  orgSlug: string;
  groups: readonly VariableGroup[];
  users: readonly Named[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const text = useVariableText();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Open>(null);
  const [result, setResult] = useState<Result<null> | null>(null);
  const wanted = searchKey(query.trim());
  const total = groups.reduce((sum, { variables }) => sum + variables.length, 0);
  const saved = () => {
    setOpen(null);
    setResult(null);
    router.refresh();
  };
  const remove = async (work: Promise<Result<null>>) => {
    const outcome = await work.catch(() => NO_ANSWER);
    setResult(outcome);
    if (outcome.ok) router.refresh();
  };
  return (
    <section aria-label={t("developer.variables.title")} className={panelClass}>
      <h2 className="text-xl font-semibold text-text">{t("developer.variables.title")}</h2>
      <p className="max-w-3xl text-md text-text-muted">{t("developer.variables.intro")}</p>
      <Refusal result={result} />
      <div className="flex flex-wrap items-center gap-3">
        {total > 0 && (
          <input
            type="search"
            aria-label={t("developer.common.search")}
            placeholder={t("developer.common.search")}
            className={controlClass}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
        <div className="grow" />
        <Button
          variant="secondary"
          isDisabled={groups.length > VARIABLE_LIMITS.groups}
          onPress={() => setOpen({ kind: "group" })}
        >
          {t("developer.variables.newGroup")}
        </Button>
        <Button onPress={() => setOpen({ kind: "variable" })}>
          {t(total ? "developer.variables.create" : "developer.variables.first")}
        </Button>
      </div>
      {groups.length > VARIABLE_LIMITS.groups && (
        <p className="text-sm text-text-muted">
          {t("developer.variables.groupLimit", { max: VARIABLE_LIMITS.groups })}
        </p>
      )}
      {groups.map((group) => {
        const name = groupName(t, group);
        const shown = group.variables.filter(
          (item) =>
            !wanted ||
            [item.name, item.apiName, item.description].some((part) =>
              searchKey(part).includes(wanted),
            ),
        );
        return (
          <section key={group.id} aria-label={name} className="space-y-2 pt-2">
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="text-lg font-semibold text-text">{name}</h3>
              <span className="font-mono text-sm text-text-muted">{group.apiName}</span>
              <span className="text-sm text-text-muted">
                {t("developer.variables.groupCount", {
                  count: group.variables.length,
                  max: VARIABLE_LIMITS.perGroup,
                })}
              </span>
              <div className="grow" />
              {group.variables.length > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("developer.variables.editValuesOf", { name })}
                  onPress={() => setOpen({ kind: "values", group })}
                >
                  {t("developer.variables.editValues")}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                aria-label={`${t("developer.variables.editGroup")}: ${name}`}
                onPress={() => setOpen({ kind: "group", group })}
              >
                {t("developer.variables.editGroup")}
              </Button>
              {!group.isDefault && !group.variables.length && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`${t("developer.variables.deleteGroup")}: ${name}`}
                  onPress={() => setOpen({ kind: "deleteGroup", group })}
                >
                  {t("developer.variables.deleteGroup")}
                </Button>
              )}
            </div>
            {group.description && <p className="text-sm text-text-muted">{group.description}</p>}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("developer.common.name")}</TableHead>
                  <TableHead>{t("developer.common.apiName")}</TableHead>
                  <TableHead>{t("developer.common.type")}</TableHead>
                  <TableHead>{t("developer.common.value")}</TableHead>
                  <TableHead>{t("developer.variables.inTemplatesShort")}</TableHead>
                  <TableHead>{t("developer.common.modified")}</TableHead>
                  <TableHead>
                    <span className="sr-only">{t("developer.common.actions")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody
                columnCount={7}
                emptyMessage={t(
                  group.variables.length
                    ? "developer.variables.noMatch"
                    : "developer.variables.empty",
                )}
              >
                {shown.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      {item.name}
                      {item.description && (
                        <span className="block max-w-md truncate text-sm text-text-muted">
                          {item.description}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <span className="font-mono">{item.apiName}</span>
                    </TableCell>
                    <TableCell>{t(`developer.variables.types.${item.type}`)}</TableCell>
                    <TableCell>
                      <span className="block max-w-xs truncate">{text(item.type, item.value)}</span>
                    </TableCell>
                    <TableCell>
                      {t(`developer.variables.${item.inTemplates ? "yes" : "no"}`)}
                    </TableCell>
                    <TableCell>
                      {users.find(({ id }) => id === item.updatedBy)?.name ??
                        t("developer.common.unknown")}
                      <span className="block text-sm text-text-muted">
                        {formatDateTime(item.updatedAt, format)}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t("developer.common.editOf", { name: item.name })}
                          onPress={() => setOpen({ kind: "variable", variable: item })}
                        >
                          {t("developer.common.edit")}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t("developer.common.deleteOf", { name: item.name })}
                          onPress={() => setOpen({ kind: "delete", variable: item })}
                        >
                          {t("developer.common.delete")}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
        );
      })}
      <section aria-label={t("developer.variables.usage")} className="space-y-2 pt-4 text-sm">
        <h3 className="text-lg font-semibold text-text">{t("developer.variables.usage")}</h3>
        <dl className="space-y-2">
          <div>
            <dt className="text-text-muted">{t("developer.variables.usageFunction")}</dt>
            <dd className="font-mono text-text">
              {`crm.getVariable("Api_Name"), crm.setVariable("Api_Name", value)`}
            </dd>
          </div>
          <div>
            <dt className="text-text-muted">{t("developer.variables.usageTemplate")}</dt>
            <dd className="font-mono text-text">{mergeToken("Variables", "Api_Name")}</dd>
          </div>
          <div>
            <dt className="text-text-muted">{t("developer.variables.usageApi")}</dt>
            <dd className="font-mono text-text">{`GET /crm/v2.2/settings/variables`}</dd>
          </div>
        </dl>
      </section>
      {open?.kind === "variable" && (
        <VariableDialog
          orgSlug={orgSlug}
          groups={groups}
          existing={open.variable}
          onClose={() => setOpen(null)}
          onSaved={saved}
          onNewGroup={() => setOpen({ kind: "group" })}
        />
      )}
      {open?.kind === "group" && (
        <GroupDialog
          orgSlug={orgSlug}
          existing={open.group}
          onClose={() => setOpen(null)}
          onSaved={saved}
        />
      )}
      {open?.kind === "values" && (
        <ValuesDialog
          orgSlug={orgSlug}
          group={open.group}
          onClose={() => setOpen(null)}
          onSaved={saved}
        />
      )}
      {open?.kind === "delete" && (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={t("developer.variables.deleteTitle")}
          message={t("developer.variables.deleteText", { name: open.variable.name })}
          details={
            <Uses orgSlug={orgSlug} load={() => loadVariableUses(orgSlug, open.variable.id)} />
          }
          confirmLabel={t("developer.common.delete")}
          cancelLabel={t("developer.common.cancel")}
          onOpenChange={(shown) => {
            if (!shown) setOpen(null);
          }}
          onConfirm={() => remove(removeVariable(orgSlug, open.variable.id))}
        />
      )}
      {open?.kind === "deleteGroup" && (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={t("developer.variables.deleteGroupTitle")}
          message={t("developer.variables.deleteGroupText", { name: open.group.name })}
          confirmLabel={t("developer.common.delete")}
          cancelLabel={t("developer.common.cancel")}
          onOpenChange={(shown) => {
            if (!shown) setOpen(null);
          }}
          onConfirm={() => remove(removeGroup(orgSlug, open.group.id))}
        />
      )}
    </section>
  );
}

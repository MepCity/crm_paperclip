"use client";

import {
  ADMIN_TOOLS,
  type AdminTool,
  type AdminToolItem,
  type CriteriaField,
  type CriteriaOperator,
  type Criterion,
  MAX_CRITERIA,
  OPERATORS,
  TOOL_FIELDS,
  WORKFLOW_STARTS,
} from "@crm/core/data-admin/unused";
import { formatDateTime } from "@crm/core/format";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DatePicker } from "@/components/ui/date-picker";
import { IntroPage } from "@/components/ui/intro-page";
import { Select, SelectItem } from "@/components/ui/select";
import { SettingsIllustration } from "@/components/ui/settings-illustration";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { DeletionHistory } from "./deletion-history";
import { removeUnused, searchUnused } from "./tool-actions";

type Option = { id: string; name: string };
type Row = Criterion & { key: number };
/** The server deletes no more in one request. */
const MAX_SELECTED = 500;

const firstRow = (tool: AdminTool, key: number): Row => {
  const field = TOOL_FIELDS[tool][0] as CriteriaField;
  return {
    key,
    field,
    operator: OPERATORS[field][0] as CriteriaOperator,
    value: field === "users" ? "0" : "",
  };
};
const complete = ({ operator, value }: Row) => operator === "never" || value.trim() !== "";

export function useToolText() {
  const t = useUiTranslations();
  return {
    tool: (tool: AdminTool) => t(`dataAdmin.tools.tool.${tool}`),
    field: (tool: AdminTool, field: CriteriaField) =>
      field === "lastUsedAt" && (tool === "workflows" || tool === "reports" || tool === "webforms")
        ? t(`dataAdmin.tools.lastUsed.${tool}`)
        : t(`dataAdmin.tools.fields.${field}`),
  };
}

export function AdminToolsScreen({
  orgSlug,
  tools,
  users,
  modules,
}: {
  orgSlug: string;
  tools: readonly AdminTool[];
  users: readonly Option[];
  modules: readonly string[];
}) {
  const t = useUiTranslations();
  const [view, setView] = useState<"intro" | "tools" | "history">("intro");
  return (
    <div className="rounded-lg border border-border bg-surface p-6 shadow-xs">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold text-text">
          {t(view === "history" ? "dataAdmin.tools.history" : "dataAdmin.tools.title")}
        </h2>
        {view !== "intro" && (
          <Button
            variant="secondary"
            onPress={() => setView(view === "history" ? "tools" : "history")}
          >
            {t(view === "history" ? "dataAdmin.tools.back" : "dataAdmin.tools.history")}
          </Button>
        )}
      </div>
      {view === "intro" && (
        <IntroPage
          layout="settings"
          illustration={<SettingsIllustration kind="adminTools" />}
          text={t("dataAdmin.tools.intro")}
        >
          {tools.length ? (
            <Button onPress={() => setView("tools")}>{t("dataAdmin.tools.start")}</Button>
          ) : (
            <p className="text-sm text-text-muted">{t("dataAdmin.tools.none")}</p>
          )}
        </IntroPage>
      )}
      {view === "tools" && (
        <UnusedItems orgSlug={orgSlug} tools={tools} users={users} modules={modules} />
      )}
      {view === "history" && <DeletionHistory orgSlug={orgSlug} tools={tools} />}
    </div>
  );
}

function UnusedItems({
  orgSlug,
  tools,
  users,
  modules,
}: {
  orgSlug: string;
  tools: readonly AdminTool[];
  users: readonly Option[];
  modules: readonly string[];
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const text = useToolText();
  const display = useMetadataDisplayAdapter();
  const nextKey = useRef(1);
  const [tool, setTool] = useState<AdminTool>(tools[0] ?? ADMIN_TOOLS[0]);
  const [rows, setRows] = useState<Row[]>([firstRow(tool, 0)]);
  /** The list with the criteria it was made with: deleting uses exactly those. */
  const [result, setResult] = useState<{
    items: AdminToolItem[];
    names: Record<string, string>;
    criteria: Criterion[];
  } | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string[]>([]);

  const reset = () => {
    setResult(null);
    setSelected(new Set());
    setNotice([]);
    setError(null);
  };
  const change = (key: number, next: Partial<Criterion>) => {
    setRows((old) =>
      old.map((row) => {
        if (row.key !== key) return row;
        const field = next.field ?? row.field;
        if (next.field)
          return {
            key,
            field,
            operator: OPERATORS[field][0] as CriteriaOperator,
            value: field === "users" ? "0" : "",
          };
        return { ...row, ...next, ...(next.operator === "never" ? { value: "" } : {}) };
      }),
    );
    reset();
  };
  const options = (field: CriteriaField): Option[] | null => {
    if (field === "createdBy" || field === "modifiedBy") return [...users];
    if (field === "module") return modules.map((id) => ({ id, name: display.getModulePlural(id) }));
    if (field === "status")
      return (
        tool === "templates"
          ? (["active", "draft"] as const)
          : tool === "workflows"
            ? (["active", "inactive"] as const)
            : (["active", "inactive", "draft"] as const)
      ).map((id) => ({ id, name: t(`dataAdmin.tools.status.${id}`) }));
    if (field === "trigger")
      return WORKFLOW_STARTS.map((id) => ({ id, name: t(`dataAdmin.tools.startOn.${id}`) }));
    return null;
  };

  async function load(criteria: Criterion[]) {
    const answer = await searchUnused(orgSlug, tool, criteria).catch(() => null);
    setSelected(new Set());
    if (answer?.status !== "success") {
      setResult(null);
      setError(answer?.message ?? t("common.error"));
      return;
    }
    setResult({ items: answer.items, names: answer.names, criteria });
  }
  async function show() {
    setPending(true);
    reset();
    await load(rows.map(({ field, operator, value }) => ({ field, operator, value })));
    setPending(false);
  }

  const deletable = (result?.items.filter(({ blocked }) => !blocked) ?? []).slice(0, MAX_SELECTED);
  const withUse = TOOL_FIELDS[tool].includes("lastUsedAt");
  const withModule = TOOL_FIELDS[tool].includes("module");
  const columns = 5 + (withModule ? 1 : 0);
  const person = (id: string | null) => (id && result?.names[id]) || "—";
  const time = (at: string | null) => (at ? formatDateTime(at, format) : "—");

  return (
    <div className="flex flex-col gap-5">
      <div className="w-72">
        <Select
          label={t("dataAdmin.tools.feature")}
          items={tools.map((id) => ({ id, name: text.tool(id) }))}
          selectedKey={tool}
          onSelectionChange={(key) => {
            const next = key as AdminTool;
            setTool(next);
            setRows([firstRow(next, nextKey.current++)]);
            reset();
          }}
        >
          {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
        </Select>
      </div>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-md font-semibold text-text">
          {t("dataAdmin.tools.criteria")}
        </legend>
        <p className="text-sm text-text-muted">{t("dataAdmin.tools.all")}</p>
        {rows.map((row, index) => {
          const choices = options(row.field);
          const isDate = row.operator === "before" || row.operator === "after";
          return (
            <div key={row.key} className="flex flex-wrap items-end gap-3">
              <div className="w-56">
                <Select
                  label={t("dataAdmin.tools.field")}
                  items={TOOL_FIELDS[tool].map((id) => ({ id, name: text.field(tool, id) }))}
                  selectedKey={row.field}
                  onSelectionChange={(key) => change(row.key, { field: key as CriteriaField })}
                >
                  {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
                </Select>
              </div>
              <div className="w-44">
                <Select
                  label={t("dataAdmin.tools.operator")}
                  items={OPERATORS[row.field].map((id) => ({
                    id,
                    name: t(`dataAdmin.tools.operators.${id}`),
                  }))}
                  selectedKey={row.operator}
                  onSelectionChange={(key) =>
                    change(row.key, { operator: key as CriteriaOperator })
                  }
                >
                  {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
                </Select>
              </div>
              {row.operator !== "never" && (
                <div className="w-64">
                  {isDate ? (
                    <DatePicker
                      label={t("dataAdmin.tools.value")}
                      value={row.value || null}
                      onChange={(value) => change(row.key, { value: value ?? "" })}
                    />
                  ) : choices ? (
                    <Select
                      label={t("dataAdmin.tools.value")}
                      items={choices}
                      selectedKey={row.value || null}
                      onSelectionChange={(key) => change(row.key, { value: String(key) })}
                    >
                      {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
                    </Select>
                  ) : (
                    <TextField
                      label={t("dataAdmin.tools.value")}
                      inputMode={row.field === "users" ? "numeric" : "text"}
                      maxLength={200}
                      value={row.value}
                      onChange={(value) =>
                        change(row.key, {
                          value:
                            row.field === "users" ? value.replace(/\D/g, "").slice(0, 6) : value,
                        })
                      }
                    />
                  )}
                </div>
              )}
              {rows.length > 1 && (
                <Button
                  variant="secondary"
                  aria-label={t("dataAdmin.tools.removeCriterion", { number: index + 1 })}
                  onPress={() => {
                    setRows((old) => old.filter(({ key }) => key !== row.key));
                    reset();
                  }}
                >
                  −
                </Button>
              )}
            </div>
          );
        })}
        <div className="flex gap-3">
          <Button
            variant="secondary"
            isDisabled={rows.length >= MAX_CRITERIA}
            onPress={() => {
              setRows((old) => [
                ...old,
                { key: nextKey.current++, field: "name", operator: "contains", value: "" },
              ]);
              reset();
            }}
          >
            {t("dataAdmin.tools.addCriterion")}
          </Button>
          <Button
            isPending={pending}
            isDisabled={!rows.every(complete)}
            onPress={() => {
              void show();
            }}
          >
            {t("dataAdmin.tools.show")}
          </Button>
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {notice.length > 0 && (
        <div role="status" className="text-sm text-text">
          {notice.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
      {result && (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-md font-semibold text-text">
              {t("dataAdmin.tools.found", { count: result.items.length })}
            </h3>
            {deletable.length > 0 && (
              <Button
                variant="danger"
                isDisabled={selected.size === 0}
                onPress={() => setAsking(true)}
              >
                {t("dataAdmin.tools.delete", { count: selected.size })}
              </Button>
            )}
          </div>
          {result.items.filter(({ blocked }) => !blocked).length > MAX_SELECTED && (
            <p className="text-sm text-text-muted">
              {t("dataAdmin.tools.limit", { max: MAX_SELECTED })}
            </p>
          )}
          {result.items.length > 0 && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    <Checkbox
                      hideLabel
                      label={t("dataAdmin.tools.selectAll")}
                      isDisabled={deletable.length === 0}
                      isSelected={deletable.length > 0 && selected.size === deletable.length}
                      onChange={(on) =>
                        setSelected(new Set(on ? deletable.map(({ id }) => id) : []))
                      }
                    />
                  </TableHead>
                  <TableHead>{t("dataAdmin.tools.fields.name")}</TableHead>
                  {withModule && <TableHead>{t("dataAdmin.tools.fields.module")}</TableHead>}
                  <TableHead>{text.field(tool, withUse ? "lastUsedAt" : "users")}</TableHead>
                  <TableHead>{t("dataAdmin.tools.fields.createdBy")}</TableHead>
                  <TableHead>{t("dataAdmin.tools.fields.modifiedAt")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody columnCount={columns}>
                {result.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <Checkbox
                        hideLabel
                        label={t("dataAdmin.tools.select", { name: item.name })}
                        isDisabled={
                          item.blocked !== null ||
                          (!selected.has(item.id) && selected.size >= MAX_SELECTED)
                        }
                        isSelected={selected.has(item.id)}
                        onChange={(on) => {
                          const next = new Set(selected);
                          if (on) next.add(item.id);
                          else next.delete(item.id);
                          setSelected(next);
                        }}
                      />
                    </TableCell>
                    <TableCell>
                      {item.name}
                      {item.blocked && (
                        <span className="ml-2 text-sm text-text-muted">
                          ({t(`dataAdmin.tools.${item.blocked}`)})
                        </span>
                      )}
                    </TableCell>
                    {withModule && (
                      <TableCell>
                        {item.module ? display.getModulePlural(item.module) : "—"}
                      </TableCell>
                    )}
                    <TableCell>
                      {withUse
                        ? item.lastUsedAt
                          ? time(item.lastUsedAt)
                          : t("dataAdmin.tools.never")
                        : item.users}
                    </TableCell>
                    <TableCell>{person(item.createdBy)}</TableCell>
                    <TableCell>{time(item.modifiedAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </section>
      )}
      <ConfirmDialog
        isOpen={asking}
        onOpenChange={setAsking}
        tone="danger"
        title={t(
          tool === "reports"
            ? "dataAdmin.tools.confirmReportsTitle"
            : "dataAdmin.tools.confirmTitle",
          { count: selected.size },
        )}
        message={t(
          tool === "reports" ? "dataAdmin.tools.confirmReports" : "dataAdmin.tools.confirmText",
        )}
        confirmLabel={t("dataAdmin.tools.delete", { count: selected.size })}
        cancelLabel={t("dataAdmin.tools.cancel")}
        onConfirm={async () => {
          if (!result) return;
          setError(null);
          setNotice([]);
          const answer = await removeUnused(orgSlug, tool, result.criteria, [...selected]).catch(
            () => null,
          );
          // Whatever happened, the list shows what is there now.
          await load(result.criteria);
          if (answer?.status !== "success") {
            setError(answer?.message ?? t("common.error"));
            return;
          }
          setNotice([
            t("dataAdmin.tools.done", { count: answer.deleted }),
            ...(answer.kept.length
              ? [t("dataAdmin.tools.kept", { names: answer.kept.join(", ") })]
              : []),
          ]);
        }}
      />
    </div>
  );
}

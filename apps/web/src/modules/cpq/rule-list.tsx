"use client";

import {
  CPQ_MODULES,
  type CpqKind,
  type CpqRule,
  PRICE_FIELDS,
  PRICE_RULE_TYPES,
} from "@crm/core/records/cpq";
import { searchKey } from "@crm/core/text";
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
import type { CpqRights } from "@/lib/cpq";
import { HeaderFilter } from "@/modules/automation-rules/list-parts";
import { Problems } from "@/modules/scoring-rules/problems";
import {
  type CpqResult,
  cloneCpqRule,
  deleteCpqRule,
  reorderCpqRules,
  setCpqRuleActive,
} from "./actions";
import { CreateDialog } from "./create-dialog";
import { cpqPath, layoutIdOf } from "./kinds";
import { linesLabel } from "./names";

type RuleFilter = "module" | "layout" | "subform" | "status" | "type" | "field";
const STANDARD_LAYOUT = "standard";

/** The rules of one kind in the order they are tried. */
export function CpqRuleList({
  orgSlug,
  kind,
  rules,
  rights,
}: {
  orgSlug: string;
  kind: CpqKind;
  rules: readonly CpqRule[];
  rights: CpqRights;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const [filters, setFilters] = useState<Partial<Record<RuleFilter, string>>>({});
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<CpqRule | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CpqResult | null>(null);
  const base = cpqPath(orgSlug, kind);
  const run = async (work: () => Promise<CpqResult>) => {
    setBusy(true);
    setResult(null);
    const outcome = await work().catch(
      (): CpqResult => ({ status: "error", message: t("cpq.error") }),
    );
    setBusy(false);
    setResult(outcome);
    // A refused change may mean that the list is out of date.
    router.refresh();
  };
  const price = kind === "price";
  const modules = CPQ_MODULES.map((id) => ({ id, label: display.getModulePlural(id) }));
  const subforms = CPQ_MODULES.map((id) => ({ id, label: linesLabel(display, id) }));
  const layoutKey = (rule: CpqRule) =>
    rule.layoutId === layoutIdOf(rule.module) ? STANDARD_LAYOUT : `layout:${rule.layoutId}`;
  const layoutLabel = (key: string) =>
    key === STANDARD_LAYOUT ? t("cpq.standardLayout") : key.slice("layout:".length);
  const layouts = [...new Set([STANDARD_LAYOUT, ...rules.map(layoutKey)])].map((id) => ({
    id,
    label: layoutLabel(id),
  }));
  const header = (
    id: RuleFilter,
    label: string,
    options: readonly { id: string; label: string }[],
  ) => (
    <TableHead>
      <HeaderFilter
        label={label}
        all={t("common.all")}
        valuePrefix={`${label} - `}
        value={filters[id] ?? ""}
        options={options}
        onChange={(value) => setFilters((current) => ({ ...current, [id]: value }))}
      />
    </TableHead>
  );
  const wanted = searchKey(query.trim());
  const matches = (id: RuleFilter, value: string) => !filters[id] || filters[id] === value;
  const shown = rules.filter(
    (rule) =>
      matches("module", rule.module) &&
      matches("layout", layoutKey(rule)) &&
      matches("subform", rule.module) &&
      matches("status", rule.active ? "on" : "off") &&
      (rule.kind !== "price" || (matches("type", rule.type) && matches("field", rule.field))) &&
      (!wanted || searchKey(rule.name).includes(wanted)),
  );
  /** Places trade with the neighbour that is shown, so a filtered list moves as it looks. */
  const move = (index: number, by: 1 | -1) => {
    const [one, other] = [shown[index]?.id, shown[index + by]?.id];
    if (!one || !other) return;
    const ids = rules.map(({ id }) => (id === one ? other : id === other ? one : id));
    void run(() => reorderCpqRules(orgSlug, kind, ids));
  };
  return (
    <section
      aria-label={t(`cpq.${kind}.title`)}
      className="min-h-screen space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <h2 className="font-semibold text-text text-xl">{t(`cpq.${kind}.title`)}</h2>
      <p className="text-md text-text-muted">{t(`cpq.${kind}.intro`)}</p>
      <Problems state={result} />
      <div className="flex flex-wrap items-center gap-3">
        <SettingsListSearch
          label={t(kind === "guided" ? "cpq.guided.search" : "cpq.search")}
          className="w-(--size-settings-cpq-search-width)"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="grow" />
        {rights.create && (
          <Button size="settings" onPress={() => setCreating(true)}>
            {t(`cpq.${kind}.create`)}
          </Button>
        )}
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            {rules.length > 0 && <TableHead>{t("cpq.order")}</TableHead>}
            <TableHead>{t(`cpq.${kind}.column`)}</TableHead>
            {price &&
              header(
                "type",
                t("cpq.price.type"),
                PRICE_RULE_TYPES.map((id) => ({
                  id,
                  label: t(`cpq.price.types.${id}`),
                })),
              )}
            {header("module", t("cpq.modules"), modules)}
            {header("layout", t("cpq.layouts"), layouts)}
            {header("subform", t("cpq.subform"), subforms)}
            {price &&
              header(
                "field",
                t("cpq.price.field"),
                PRICE_FIELDS.map((id) => ({
                  id,
                  label: t(`cpq.price.fields.${id}`),
                })),
              )}
            {header("status", t("cpq.status"), [
              { id: "on", label: t("cpq.active") },
              { id: "off", label: t("cpq.inactive") },
            ])}
            <TableHead>
              <span className="sr-only">{t("cpq.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody
          columnCount={(price ? 8 : 6) + Number(rules.length > 0)}
          emptyMessage={t(rules.length ? "cpq.noMatch" : `cpq.${kind}.empty`)}
        >
          {shown.map((rule, index) => {
            const { id, name } = rule;
            return (
              <TableRow key={id}>
                <TableCell>
                  <span className="mr-2">{rules.indexOf(rule) + 1}</span>
                  {rights.edit && (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("cpq.moveUp", { name })}
                        isDisabled={busy || index === 0}
                        onPress={() => move(index, -1)}
                      >
                        ↑
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("cpq.moveDown", { name })}
                        isDisabled={busy || index === shown.length - 1}
                        onPress={() => move(index, 1)}
                      >
                        ↓
                      </Button>
                    </>
                  )}
                </TableCell>
                <TableCell>
                  <Link href={`${base}/${id}`}>{name}</Link>
                </TableCell>
                {rule.kind === "price" && (
                  <TableCell>{t(`cpq.price.types.${rule.type}`)}</TableCell>
                )}
                <TableCell>{display.getModulePlural(rule.module)}</TableCell>
                <TableCell>{layoutLabel(layoutKey(rule))}</TableCell>
                <TableCell>{linesLabel(display, rule.module)}</TableCell>
                {rule.kind === "price" && (
                  <TableCell>{t(`cpq.price.fields.${rule.field}`)}</TableCell>
                )}
                <TableCell>
                  <Switch
                    hideLabel
                    label={t("cpq.activate", { name })}
                    isSelected={rule.active}
                    isDisabled={busy || !rights.edit}
                    onChange={(active) =>
                      void run(() => setCpqRuleActive(orgSlug, kind, id, active))
                    }
                  />
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {rights.edit && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("cpq.editOf", { name })}
                        onPress={() => router.push(`${base}/${id}`)}
                      >
                        {t("cpq.edit")}
                      </Button>
                    )}
                    {rights.create && (
                      <Button
                        variant="ghost"
                        size="sm"
                        isDisabled={busy}
                        aria-label={t("cpq.cloneOf", { name })}
                        onPress={() => void run(() => cloneCpqRule(orgSlug, kind, id))}
                      >
                        {t("cpq.clone")}
                      </Button>
                    )}
                    {rights.delete && (
                      <Button
                        variant="ghost"
                        size="sm"
                        isDisabled={busy}
                        aria-label={t("cpq.deleteOf", { name })}
                        onPress={() => setDeleting(rule)}
                      >
                        {t("cpq.delete")}
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {creating && (
        <CreateDialog orgSlug={orgSlug} kind={kind} onClose={() => setCreating(false)} />
      )}
      <ConfirmDialog
        tone="danger"
        title={t("cpq.deleteTitle")}
        message={t("cpq.deleteText", { name: deleting?.name ?? "" })}
        confirmLabel={t("cpq.delete")}
        cancelLabel={t("cpq.cancel")}
        isOpen={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        onConfirm={() =>
          deleting ? run(() => deleteCpqRule(orgSlug, kind, deleting.id)) : undefined
        }
      />
    </section>
  );
}

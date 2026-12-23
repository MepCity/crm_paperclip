"use client";

import { CPQ_MODULES, type CpqKind, type CpqRule } from "@crm/core/records/cpq";
import { searchKey } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useState } from "react";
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
import { Choice, controlClass } from "@/modules/automation-rules/controls";
import { Problems } from "@/modules/scoring-rules/problems";
import {
  type CpqResult,
  cloneCpqRule,
  deleteCpqRule,
  reorderCpqRules,
  setCpqRuleActive,
} from "./actions";
import { CreateDialog } from "./create-dialog";
import { cpqPath } from "./kinds";
import { linesLabel } from "./names";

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
  const [module, setModule] = useState("");
  const [status, setStatus] = useState<"" | "on" | "off">("");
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
  const wanted = searchKey(query.trim());
  const shown = rules.filter(
    (rule) =>
      (!module || rule.module === module) &&
      (!status || rule.active === (status === "on")) &&
      (!wanted || searchKey(rule.name).includes(wanted)),
  );
  /** Places trade with the neighbour that is shown, so a filtered list moves as it looks. */
  const move = (index: number, by: 1 | -1) => {
    const [one, other] = [shown[index]?.id, shown[index + by]?.id];
    if (!one || !other) return;
    const ids = rules.map(({ id }) => (id === one ? other : id === other ? one : id));
    void run(() => reorderCpqRules(orgSlug, kind, ids));
  };
  const price = kind === "price";
  return (
    <section
      aria-label={t(`cpq.${kind}.title`)}
      className="min-h-screen space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <h2 className="font-semibold text-text text-xl">{t(`cpq.${kind}.title`)}</h2>
      <p className="text-md text-text-muted">{t(`cpq.${kind}.intro`)}</p>
      <Problems state={result} />
      <div className="flex flex-wrap items-center gap-3">
        {rules.length > 0 && (
          <>
            <input
              type="search"
              aria-label={t("cpq.search")}
              placeholder={t("cpq.search")}
              className={controlClass}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <Choice
              hideLabel
              label={t("cpq.filterModule")}
              value={module}
              options={[
                { id: "", label: t("cpq.allModules") },
                ...CPQ_MODULES.map((id) => ({
                  id: id as string,
                  label: display.getModulePlural(id),
                })),
              ]}
              onChange={setModule}
            />
            <Choice
              hideLabel
              label={t("cpq.filterStatus")}
              value={status}
              options={[
                { id: "", label: t("cpq.allStatus") },
                { id: "on", label: t("cpq.active") },
                { id: "off", label: t("cpq.inactive") },
              ]}
              onChange={setStatus}
            />
          </>
        )}
        <div className="grow" />
        {rights.create && (
          <Button onPress={() => setCreating(true)}>{t(`cpq.${kind}.create`)}</Button>
        )}
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("cpq.order")}</TableHead>
            <TableHead>{t(`cpq.${kind}.column`)}</TableHead>
            {price && <TableHead>{t("cpq.price.type")}</TableHead>}
            <TableHead>{t("cpq.modules")}</TableHead>
            <TableHead>{t("cpq.layouts")}</TableHead>
            <TableHead>{t("cpq.subform")}</TableHead>
            {price && <TableHead>{t("cpq.price.field")}</TableHead>}
            <TableHead>{t("cpq.status")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("cpq.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody
          columnCount={price ? 9 : 7}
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
                <TableCell>{t("cpq.standardLayout")}</TableCell>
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

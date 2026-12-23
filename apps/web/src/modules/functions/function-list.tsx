"use client";

import { formatDateTime } from "@crm/core/format";
import {
  FUNCTION_CATEGORIES,
  type FunctionCategory,
  type FunctionSummary,
} from "@crm/core/functions/model";
import { searchKey } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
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
import { useFormat } from "@/lib/format-context";
import { Choice, controlClass } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import { deleteFunction } from "./actions";
import { DetailsDialog } from "./details-dialog";
import type { Result } from "./result";
import { LANGUAGE, Moment, NO_ANSWER, PageTabs, panelClass, Refusal, RunStatus } from "./shared";

export function FunctionList({
  orgSlug,
  functions,
  users,
}: {
  orgSlug: string;
  functions: readonly FunctionSummary[];
  users: readonly Named[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<FunctionCategory | "">("");
  const [creating, setCreating] = useState(false);
  const [asked, setAsked] = useState<FunctionSummary | null>(null);
  const [result, setResult] = useState<Result<null> | null>(null);
  const base = `/crm/${orgSlug}/settings/functions`;
  const wanted = searchKey(query.trim());
  const shown = functions.filter(
    (item) =>
      (!category || item.category === category) &&
      (!wanted ||
        [item.name, item.apiName, item.description].some((text) =>
          searchKey(text).includes(wanted),
        )),
  );
  return (
    <section aria-label={t("functions.title")} className={panelClass}>
      <PageTabs orgSlug={orgSlug} page="functions" current="list" />
      <h2 className="text-xl font-semibold text-text">{t("functions.title")}</h2>
      <p className="text-md text-text-muted">{t("functions.intro")}</p>
      <Refusal result={result} />
      <div className="flex flex-wrap items-center gap-3">
        {functions.length > 0 && (
          <>
            <input
              type="search"
              aria-label={t("functions.search")}
              placeholder={t("functions.search")}
              className={controlClass}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <Choice
              hideLabel
              label={t("functions.filterCategory")}
              value={category}
              options={[
                { id: "" as FunctionCategory, label: t("functions.allCategories") },
                ...FUNCTION_CATEGORIES.map((id) => ({
                  id,
                  label: t(`functions.categories.${id}`),
                })),
              ]}
              onChange={setCategory}
            />
          </>
        )}
        <div className="grow" />
        <Button onPress={() => setCreating(true)}>{t("functions.create")}</Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("functions.name")}</TableHead>
            <TableHead>{t("functions.apiName")}</TableHead>
            <TableHead>{t("functions.category")}</TableHead>
            <TableHead>{t("functions.language")}</TableHead>
            <TableHead>{t("functions.lastRun")}</TableHead>
            <TableHead>{t("functions.modifiedBy")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("functions.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody
          columnCount={7}
          emptyMessage={t(functions.length ? "functions.noMatch" : "functions.empty")}
        >
          {shown.map((item) => (
            <TableRow key={item.id}>
              <TableCell>
                <Link href={`${base}/${item.id}`}>{item.name}</Link>{" "}
                {item.used && <Badge>{t("functions.connected")}</Badge>}
                {item.description && (
                  <span className="block max-w-md truncate text-sm text-text-muted">
                    {item.description}
                  </span>
                )}
              </TableCell>
              <TableCell>
                <span className="font-mono">{item.apiName}</span>
              </TableCell>
              <TableCell>{t(`functions.categories.${item.category}`)}</TableCell>
              <TableCell>{LANGUAGE}</TableCell>
              <TableCell>
                {item.lastRun ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <Moment at={item.lastRun.at} />
                    <RunStatus status={item.lastRun.status} />
                  </span>
                ) : (
                  t("functions.never")
                )}
              </TableCell>
              <TableCell>
                {users.find(({ id }) => id === item.updatedBy)?.name ?? t("functions.unknown")}
                <span className="block text-sm text-text-muted">
                  {formatDateTime(item.updatedAt, format)}
                </span>
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("functions.editOf", { name: item.name })}
                    onPress={() => router.push(`${base}/${item.id}`)}
                  >
                    {t("functions.edit")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("functions.deleteOf", { name: item.name })}
                    onPress={() => setAsked(item)}
                  >
                    {t("functions.delete")}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {creating && (
        <DetailsDialog
          orgSlug={orgSlug}
          onClose={() => setCreating(false)}
          onSaved={({ id }) => router.push(`${base}/${id}`)}
        />
      )}
      <ConfirmDialog
        tone="danger"
        title={t("functions.deleteTitle")}
        message={t("functions.deleteText", { name: asked?.name ?? "" })}
        confirmLabel={t("functions.delete")}
        cancelLabel={t("functions.cancel")}
        isOpen={asked !== null}
        onOpenChange={(open) => {
          if (!open) setAsked(null);
        }}
        onConfirm={async () => {
          if (!asked) return;
          const outcome = await deleteFunction(orgSlug, asked.id).catch(() => NO_ANSWER);
          setResult(outcome);
          if (outcome.ok) router.refresh();
        }}
      />
    </section>
  );
}

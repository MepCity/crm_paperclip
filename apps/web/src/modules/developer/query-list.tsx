"use client";

import { formatDateTime } from "@crm/core/format";
import type { StoredQuery } from "@crm/core/queries/model";
import { searchKey } from "@crm/core/text";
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
import { useFormat } from "@/lib/format-context";
import { controlClass } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER, panelClass, Refusal } from "@/modules/functions/shared";
import { loadQueryUses, removeQuery } from "./query-actions";
import { Uses } from "./uses";

export function QueryList({
  orgSlug,
  queries,
  users,
}: {
  orgSlug: string;
  queries: readonly StoredQuery[];
  users: readonly Named[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const [search, setSearch] = useState("");
  const [asked, setAsked] = useState<StoredQuery | null>(null);
  const [result, setResult] = useState<Result<null> | null>(null);
  const base = `/crm/${orgSlug}/settings/queries`;
  const wanted = searchKey(search.trim());
  const shown = queries.filter(
    (item) =>
      !wanted ||
      [item.name, item.apiName, item.description].some((text) => searchKey(text).includes(wanted)),
  );
  return (
    <section aria-label={t("developer.queries.title")} className={panelClass}>
      <h2 className="text-xl font-semibold text-text">{t("developer.queries.title")}</h2>
      <p className="max-w-3xl text-md text-text-muted">{t("developer.queries.intro")}</p>
      <Refusal result={result} />
      <div className="flex flex-wrap items-center gap-3">
        {queries.length > 0 && (
          <input
            type="search"
            aria-label={t("developer.common.search")}
            placeholder={t("developer.common.search")}
            className={controlClass}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        )}
        <div className="grow" />
        <Button onPress={() => router.push(`${base}/new`)}>{t("developer.queries.create")}</Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("developer.common.name")}</TableHead>
            <TableHead>{t("developer.common.apiName")}</TableHead>
            <TableHead>{t("developer.common.modified")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("developer.common.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody
          columnCount={4}
          emptyMessage={t(queries.length ? "developer.queries.noMatch" : "developer.queries.empty")}
        >
          {shown.map((item) => (
            <TableRow key={item.id}>
              <TableCell>
                <Link href={`${base}/${item.id}`}>{item.name}</Link>
                {item.description && (
                  <span className="block max-w-md truncate text-sm text-text-muted">
                    {item.description}
                  </span>
                )}
              </TableCell>
              <TableCell>
                <span className="font-mono">{item.apiName}</span>
              </TableCell>
              <TableCell>
                {users.find(({ id }) => id === item.updatedBy)?.name ??
                  t("developer.common.unknown")}
                <span className="block text-sm text-text-muted">
                  {formatDateTime(item.updatedAt, format)}
                </span>
              </TableCell>
              <TableCell>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("developer.common.deleteOf", { name: item.name })}
                  onPress={() => setAsked(item)}
                >
                  {t("developer.common.delete")}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <section aria-label={t("developer.queries.sources")} className="space-y-1 pt-4 text-sm">
        <h3 className="text-lg font-semibold text-text">{t("developer.queries.sources")}</h3>
        <p className="max-w-3xl text-text-muted">{t("developer.queries.sourcesText")}</p>
      </section>
      {asked && (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={t("developer.queries.deleteTitle")}
          message={t("developer.queries.deleteText", { name: asked.name })}
          details={<Uses orgSlug={orgSlug} load={() => loadQueryUses(orgSlug, asked.id)} />}
          confirmLabel={t("developer.common.delete")}
          cancelLabel={t("developer.common.cancel")}
          onOpenChange={(open) => {
            if (!open) setAsked(null);
          }}
          onConfirm={async () => {
            const outcome = await removeQuery(orgSlug, asked.id).catch(() => NO_ANSWER);
            setResult(outcome);
            if (outcome.ok) router.refresh();
          }}
        />
      )}
    </section>
  );
}

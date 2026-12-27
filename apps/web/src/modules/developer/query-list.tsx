"use client";

import { formatDateTime } from "@crm/core/format";
import type { StoredQuery } from "@crm/core/queries/model";
import { searchKey } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SettingsListSearch } from "@/components/settings/list-search";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { IntroPage } from "@/components/ui/intro-page";
import { Link } from "@/components/ui/link";
import { SettingsIllustration } from "@/components/ui/settings-illustration";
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
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import { PageHead, PageLinks, RowMenu } from "@/modules/automation-rules/list-parts";
import type { Named } from "@/modules/automation-rules/types";
import { apiNameOf } from "@/modules/functions/details-dialog";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER, panelClass, Refusal } from "@/modules/functions/shared";
import { loadQueryUses, removeQuery } from "./query-actions";
import { Uses } from "./uses";

export function QueryList({
  orgSlug,
  queries,
  users,
  page = "queries",
}: {
  orgSlug: string;
  page?: "queries" | "sources";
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
  const [creating, setCreating] = useState(false);
  const tabs = (
    <PageLinks
      label={t("developer.queries.title")}
      current={page}
      atCardEdge
      pages={[
        { id: "queries", label: t("developer.queries.title"), href: base },
        { id: "sources", label: t("developer.queries.sources"), href: `${base}?tab=sources` },
      ]}
    />
  );
  if (page === "sources")
    return (
      <section aria-label={t("developer.queries.sources")} className={panelClass}>
        {tabs}
        <PageHead title={t("developer.queries.sources")} intro={t("developer.queries.sourcesText")}>
          <Button laterModule="P3" unavailableReason={t("developer.queries.sourcesLater")}>
            {t("developer.queries.createSource")}
          </Button>
        </PageHead>
      </section>
    );
  return (
    <section aria-label={t("developer.queries.title")} className={panelClass}>
      {tabs}
      {queries.length > 0 && (
        <PageHead title={t("developer.queries.title")} intro={t("developer.queries.intro")} />
      )}
      <Refusal result={result} />
      {queries.length === 0 ? (
        <IntroPage
          layout="settings"
          text={t("developer.queries.intro")}
          illustration={<SettingsIllustration kind="queries" />}
        >
          <span className="sr-only">{t("developer.queries.empty")}</span>
          <Button size="settings" onPress={() => setCreating(true)}>
            {t("developer.queries.create")}
          </Button>
        </IntroPage>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <SettingsListSearch
              label={t("developer.common.search")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <div className="grow" />
            <Button size="settings" onPress={() => setCreating(true)}>
              {t("developer.queries.create")}
            </Button>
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
            <TableBody columnCount={4} emptyMessage={t("developer.queries.noMatch")}>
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
                    <RowMenu
                      name={item.name}
                      actions={[
                        {
                          id: "delete",
                          label: t("developer.common.delete"),
                          onAction: () => setAsked(item),
                        },
                      ]}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
      {creating && (
        <CreateQuery
          onClose={() => setCreating(false)}
          onNext={(name, apiName) =>
            router.push(`${base}/new?${new URLSearchParams({ name, apiName })}`)
          }
        />
      )}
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

/** The names; the editor opens next. */
function CreateQuery({
  onClose,
  onNext,
}: {
  onClose: () => void;
  onNext: (name: string, apiName: string) => void;
}) {
  const t = useUiTranslations();
  const [name, setName] = useState("");
  /** Null while it follows the name. */
  const [typed, setTyped] = useState<string | null>(null);
  const apiName = typed ?? apiNameOf(name);
  return (
    <DialogFrame title={t("developer.queries.create")} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onNext(name.trim(), apiName);
        }}
      >
        <Labeled label={`${t("developer.queries.name")} *`}>
          <input
            required
            maxLength={100}
            className={controlClass}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Labeled>
        <Labeled label={`${t("developer.common.apiName")} *`}>
          <input
            required
            maxLength={50}
            className={`${controlClass} font-mono`}
            value={apiName}
            onChange={(event) => setTyped(event.target.value)}
          />
        </Labeled>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("developer.common.cancel")}
          </Button>
          <Button type="submit" isDisabled={!name.trim() || !apiName}>
            {t("developer.queries.next")}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}

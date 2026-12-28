"use client";

import { formatDateTime } from "@crm/core/format";
import { WEB_TAB_LIMITS, type WebTab, type WebTabFolder } from "@crm/core/web-tabs/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { accessName } from "@/i18n/access-names";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { moduleTabPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { ModuleSubtabIntro } from "@/modules/settings-modules/module-subtab-intro";
import { ModuleTabs } from "@/modules/settings-modules/module-tabs";
import { deleteWebTab } from "./actions";

export interface Named {
  id: string;
  name: string;
}

export const folderKey = (folder: WebTabFolder): MessageKey =>
  folder === "root" ? "webTabs.folders.root" : `shell.${folder}`;

export function WebTabList({
  orgSlug,
  tabs,
  profiles,
  members,
}: {
  orgSlug: string;
  tabs: readonly WebTab[];
  profiles: readonly Named[];
  members: readonly Named[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const [deleting, setDeleting] = useState<WebTab | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const base = `/crm/${orgSlug}/settings/web-tabs`;
  const full = tabs.length >= WEB_TAB_LIMITS.tabs;

  const remove = async (tab: WebTab) => {
    setBusy(true);
    setProblem(null);
    const result = await deleteWebTab(orgSlug, tab.id).catch(
      (): ActionState => ({ status: "error", message: t("common.error") }),
    );
    setBusy(false);
    if (result.status === "error") return setProblem(result.message);
    setDeleting(null);
    router.refresh();
  };

  return (
    <section
      aria-label={t("webTabs.title")}
      className="rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <ModuleTabs orgSlug={orgSlug} current="web-tabs" />
      <ModuleSubtabIntro
        title={t("webTabs.heading")}
        description={t("webTabs.intro")}
        descriptionClassName="max-w-(--size-web-tabs-copy)"
      />
      <div className="mb-4 flex flex-wrap items-center justify-end gap-4">
        <span className="text-sm text-text-muted">
          {t("webTabs.limit", { max: WEB_TAB_LIMITS.tabs })}
        </span>
        <Button size="settings" isDisabled={full} onPress={() => router.push(`${base}/create`)}>
          <Icons.plus aria-hidden className="me-1 size-4" />
          {t("webTabs.new")}
        </Button>
      </div>
      {full && (
        <p className="mb-4 text-sm text-text-muted">
          {t("webTabs.full", { max: WEB_TAB_LIMITS.tabs })}
        </p>
      )}
      <Table
        className={
          tabs.length === 0
            ? "h-(--size-web-tabs-empty-row) rounded-md border border-border [&>table]:h-full [&_td]:p-0 [&_td]:text-(length:--text-settings-body)"
            : undefined
        }
      >
        {tabs.length > 0 && (
          <TableHeader>
            <TableRow>
              <TableHead>{t("webTabs.name")}</TableHead>
              <TableHead>{t("webTabs.link")}</TableHead>
              <TableHead>{t("webTabs.folder")}</TableHead>
              <TableHead>{t("webTabs.access")}</TableHead>
              <TableHead>{t("webTabs.modified")}</TableHead>
              <TableHead>{t("webTabs.actions")}</TableHead>
            </TableRow>
          </TableHeader>
        )}
        <TableBody columnCount={6} emptyMessage={t("webTabs.empty")}>
          {tabs.map((tab) => (
            <TableRow key={tab.id}>
              <TableCell>
                <Link href={`${base}/${tab.id}`}>{tab.name}</Link>
              </TableCell>
              <TableCell>
                <span className="break-all">
                  {tab.url ||
                    t(tab.componentId ? "webTabs.sources.component" : "webTabs.sources.widget")}
                </span>
              </TableCell>
              <TableCell>{t(folderKey(tab.folder))}</TableCell>
              <TableCell>
                {profiles
                  .filter(({ id }) => tab.profileIds.includes(id))
                  .map(({ name }) => accessName(name, t))
                  .join(", ") || t("webTabs.administratorOnly")}
              </TableCell>
              <TableCell>
                {formatDateTime(tab.updatedAt, format)}
                <span className="block text-text-muted">
                  {members.find(({ id }) => id === tab.updatedBy)?.name ??
                    t("webTabs.unknownPerson")}
                </span>
              </TableCell>
              <TableCell>
                <div className="flex items-center gap-3">
                  <Link
                    href={moduleTabPath(orgSlug, "WebTabs", tab.id)}
                    aria-label={t("webTabs.openNamed", { name: tab.name })}
                  >
                    {t("webTabs.openShort")}
                  </Link>
                  <Link
                    href={`${base}/${tab.id}`}
                    aria-label={t("webTabs.editNamed", { name: tab.name })}
                  >
                    {t("common.actions.edit")}
                  </Link>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("webTabs.deleteNamed", { name: tab.name })}
                    onPress={() => {
                      setProblem(null);
                      setDeleting(tab);
                    }}
                  >
                    {t("common.actions.delete")}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {deleting && (
        <ConfirmDialog
          tone="danger"
          isOpen
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          title={t("webTabs.deleteTitle")}
          message={t("webTabs.deleteText", { name: deleting.name })}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          busy={busy}
          errorMessage={problem}
          onConfirm={() => remove(deleting)}
        />
      )}
    </section>
  );
}

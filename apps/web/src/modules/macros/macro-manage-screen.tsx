"use client";

import { formatDateTime, formatNumber } from "@crm/core/format";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { moduleListDefaultPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { readSettingsReturn } from "@/lib/settings-return";
import { MacroDialog } from "./macro-dialog";
import { MacroCard, MacroPageFrame, type MacroPageProps, useMacroPage } from "./macro-page";
import type { MacroPort, ShownMacro, ShownRun } from "./port";

/** The macros of a module: one's own, those others share, and what one ran lately. */
export function MacroManageScreen(props: MacroPageProps) {
  const { orgSlug, module } = props;
  const t = useUiTranslations();
  const format = useFormat();
  const { port, messageOf, path, go } = useMacroPage(props);
  const [loaded, setLoaded] = useState<Awaited<ReturnType<MacroPort["list"]>> | null>(null);
  const [runs, setRuns] = useState<readonly ShownRun[]>([]);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<ShownMacro | null>(null);
  const [run, setRun] = useState<string | null>(null);
  const [back, setBack] = useState(() => ({
    href: moduleListDefaultPath(orgSlug, module),
    label: t("macros.back"),
  }));
  useEffect(() => {
    const from = readSettingsReturn(orgSlug);
    if (from)
      setBack({ href: from.href, label: t("recordTools.page.backTo", { name: from.name }) });
  }, [orgSlug, t]);
  useEffect(() => {
    let live = true;
    Promise.all([port.list(), port.runs()]).then(
      ([list, latest]) => {
        if (!live) return;
        setLoaded(list);
        setRuns(latest);
      },
      (failure) => live && setError(messageOf(failure)),
    );
    return () => {
      live = false;
    };
  }, [port, messageOf]);

  const mine = loaded?.data.filter(({ isMine }) => isMine) ?? [];
  const others = loaded?.data.filter(({ isMine }) => !isMine) ?? [];
  const table = (rows: readonly ShownMacro[], title: string) => (
    <MacroCard title={title}>
      <Table>
        <TableHeader>
          <tr>
            <TableHead>{t("macros.form.name")}</TableHead>
            <TableHead>{t("macros.form.description")}</TableHead>
            {rows === others ? <TableHead>{t("macros.manage.createdBy")}</TableHead> : null}
            <TableHead>
              <span className="sr-only">{t("macros.manage.actions")}</span>
            </TableHead>
          </tr>
        </TableHeader>
        <TableBody>
          {rows.map((macro) => (
            <TableRow key={macro.id}>
              <TableCell>
                <Link href={path(macro.id)}>{macro.name}</Link>
              </TableCell>
              <TableCell>{macro.description || "-"}</TableCell>
              {rows === others ? (
                <TableCell>
                  {macro.creatorLeft ? t("macros.list.creatorLeft") : macro.createdBy}
                </TableCell>
              ) : null}
              <TableCell>
                <MacroRowMenu
                  macro={macro}
                  mayEdit={macro.isMine && loaded?.canCreate === true}
                  onEdit={() => go(macro.id, "edit")}
                  onDelete={() => setRemoving(macro)}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </MacroCard>
  );
  return (
    <MacroPageFrame
      title={t("macros.manage.title")}
      back={back}
      actions={
        loaded?.canCreate ? (
          <Button onPress={() => go("create")}>{t("macros.list.create")}</Button>
        ) : null
      }
    >
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {!loaded && !error ? <Spinner /> : null}
      {loaded && !loaded.data.length ? (
        <p className="text-text-muted">
          {t(loaded.canCreate ? "macros.list.empty" : "macros.list.emptyReader")}
        </p>
      ) : null}
      {mine.length ? table(mine, t("macros.manage.mine")) : null}
      {others.length ? table(others, t("macros.manage.others")) : null}
      {runs.length ? (
        <MacroCard title={t("macros.list.runs")}>
          <ul className="space-y-1">
            {runs.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="w-full rounded-md px-2 py-1 text-left text-sm hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-primary"
                  onClick={() => setRun(item.id)}
                >
                  {t("macros.list.oneRun", {
                    name: item.macroName,
                    time: formatDateTime(item.createdAt, format),
                    count: formatNumber(item.counts.total, format),
                  })}{" "}
                  <span className="text-text-muted">{t(`macros.status.${item.status}`)}</span>
                </button>
              </li>
            ))}
          </ul>
        </MacroCard>
      ) : null}
      {run ? (
        <MacroDialog
          orgSlug={orgSlug}
          module={module}
          port={port}
          show={{ run }}
          onClose={() => setRun(null)}
        />
      ) : null}
      {removing ? (
        <DeleteMacroDialog
          macro={removing}
          port={port}
          messageOf={messageOf}
          onClose={() => setRemoving(null)}
          onDeleted={() => {
            setLoaded(
              (now) => now && { ...now, data: now.data.filter(({ id }) => id !== removing.id) },
            );
            setRemoving(null);
          }}
        />
      ) : null}
    </MacroPageFrame>
  );
}

function MacroRowMenu({
  macro,
  mayEdit,
  onEdit,
  onDelete,
}: {
  macro: ShownMacro;
  mayEdit: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const t = useUiTranslations();
  if (!mayEdit && !macro.canDelete) return null;
  return (
    <div className="flex justify-end">
      <MenuTrigger>
        <Button
          variant="ghost"
          size="compact"
          aria-label={t("macros.manage.rowActions", { name: macro.name })}
        >
          <Icons.ellipsis aria-hidden className="h-4 w-4" />
        </Button>
        <Menu aria-label={t("macros.manage.rowActions", { name: macro.name })}>
          {[
            mayEdit && (
              <MenuItem key="edit" id="edit" onAction={onEdit}>
                {t("macros.list.edit")}
              </MenuItem>
            ),
            macro.canDelete && (
              <MenuItem key="delete" id="delete" onAction={onDelete}>
                {t("macros.list.delete")}
              </MenuItem>
            ),
          ].filter(Boolean)}
        </Menu>
      </MenuTrigger>
    </div>
  );
}

export function DeleteMacroDialog({
  macro,
  port,
  messageOf,
  onClose,
  onDeleted,
}: {
  macro: Pick<ShownMacro, "id" | "name">;
  port: MacroPort;
  messageOf: (failure: unknown) => string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const t = useUiTranslations();
  const [error, setError] = useState("");
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => !open && onClose()}
      title={t("macros.delete.title")}
      message={t("macros.delete.question", { name: macro.name })}
      details={<p className="mb-6 text-sm text-text-muted">{t("macros.delete.note")}</p>}
      confirmLabel={t("macros.delete.confirm")}
      cancelLabel={t("common.actions.cancel")}
      tone="danger"
      errorMessage={error}
      onConfirm={async () => {
        try {
          await port.remove(macro.id);
        } catch (failure) {
          setError(messageOf(failure));
          throw failure;
        }
        onDeleted();
      }}
    />
  );
}

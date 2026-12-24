"use client";

import { COUNTRY_SET, STATE_SET } from "@crm/core/customization/global-sets";
import { formatDateTime } from "@crm/core/format";
import type { GlobalSetRow } from "@crm/core/records/global-set-service";
import { compareText, findsText } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { Fragment, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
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
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { useChange } from "../settings-pipelines/parts";
import { deleteGlobalSet } from "./actions";
import { SetDialog } from "./set-dialog";
import { shownName } from "./set-draft";

/** The countries and the states are one entry; the later change of the two is shown. */
function entries(sets: readonly GlobalSetRow[]): GlobalSetRow[] {
  const states = sets.find(({ id }) => id === STATE_SET);
  return sets.flatMap((set) => {
    if (set.id === STATE_SET) return [];
    const later =
      set.id === COUNTRY_SET && (states?.modifiedTime ?? "") > (set.modifiedTime ?? "")
        ? states
        : undefined;
    return [
      later
        ? { ...set, modifiedBy: later.modifiedBy ?? "", modifiedTime: later.modifiedTime ?? "" }
        : set,
    ];
  });
}

/** The lists of values that pick lists of several modules share. */
export function GlobalSetsScreen({
  orgSlug,
  sets,
  members,
}: {
  orgSlug: string;
  sets: readonly GlobalSetRow[];
  members: Readonly<Record<string, string>>;
}) {
  const t = useUiTranslations();
  const text = (key: string, values?: MessageValues) =>
    t(`settings.globalSets.${key}` as MessageKey, values);
  const router = useRouter();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const { busy, error, run, clear } = useChange();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{ id?: string; title: string } | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);

  const all = entries(sets)
    .map((set) => ({
      ...set,
      shown: shownName(t, set),
    }))
    .sort(
      (a, b) => Number(b.ready) - Number(a.ready) || (a.ready ? 0 : compareText(a.shown, b.shown)),
    );
  const rows = all.filter(
    ({ shown, name }) => findsText(shown, query.trim()) || findsText(name, query.trim()),
  );
  const change = (user: string | undefined, time: string | undefined) =>
    user && time
      ? text("by", { name: members[user] ?? "–", time: formatDateTime(time, format) })
      : "–";

  return (
    <section
      aria-label={text("title")}
      className="space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <nav className="flex gap-8 border-b border-border text-md" aria-label={text("title")}>
        <Link href={`/crm/${orgSlug}/settings/modules`}>{t("settings.labels.modules")}</Link>
        <Link href={`/crm/${orgSlug}/settings/web-tabs`}>{t("settings.labels.webTabs")}</Link>
        <span
          aria-current="page"
          className="border-b-2 border-primary pb-3 font-semibold text-text"
        >
          {text("title")}
        </span>
        <Link href={`/crm/${orgSlug}/settings/field-masking`}>
          {t("settings.fieldMasking.title")}
        </Link>
      </nav>
      <p className="text-md text-text-muted">{text("intro")}</p>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <input
          type="search"
          aria-label={text("search")}
          placeholder={text("search")}
          value={query}
          className={`max-w-72 ${controlClass}`}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Button onPress={() => setEditing({ title: text("create") })}>{text("create")}</Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            {["name", "usedIn", "createdBy", "modifiedBy", "actions"].map((column) => (
              <TableHead key={column}>{text(column)}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody columnCount={5} emptyMessage={text(all.length ? "noMatch" : "empty")}>
          {rows.map((set) => (
            <TableRow key={set.id}>
              <TableCell>
                <span className="font-semibold">{set.shown}</span>
                {set.description ? (
                  <span className="block break-words text-sm text-text-muted">
                    {set.description}
                  </span>
                ) : null}
              </TableCell>
              <TableCell>
                {set.usedIn.length
                  ? set.usedIn.map(({ module, label, fields }, index) => (
                      <Fragment key={module}>
                        {index ? ", " : null}
                        <span
                          title={fields
                            .map((field) =>
                              display.getFieldLabel(module, {
                                apiName: field.id.replace(/^field:/, ""),
                                label: field.label,
                                custom: !field.id.startsWith("field:"),
                              }),
                            )
                            .join(", ")}
                        >
                          <Link href={`/crm/${orgSlug}/settings/modules/${module}/fields`}>
                            {display.getModulePlural(module, label)}
                          </Link>
                        </span>
                      </Fragment>
                    ))
                  : text("notUsed")}
              </TableCell>
              <TableCell>{change(set.createdBy, set.createdTime)}</TableCell>
              <TableCell>{change(set.modifiedBy, set.modifiedTime)}</TableCell>
              <TableCell>
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={text("editSet", { name: set.shown })}
                    onPress={() =>
                      setEditing({ id: set.id, title: text("edit", { name: set.shown }) })
                    }
                  >
                    {t("common.actions.edit")}
                  </Button>
                  {set.ready ? null : (
                    <span title={set.usedIn.length ? text("inUse") : undefined}>
                      <Button
                        variant="secondary"
                        size="sm"
                        isDisabled={set.usedIn.length > 0}
                        aria-label={text("deleteSet", { name: set.shown })}
                        onPress={() => {
                          clear();
                          setDeleting(set);
                        }}
                      >
                        {t("common.actions.delete")}
                      </Button>
                    </span>
                  )}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {editing ? (
        <SetDialog
          orgSlug={orgSlug}
          {...(editing.id ? { id: editing.id } : {})}
          title={editing.title}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          tone="danger"
          isOpen
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          title={text("deleteTitle", { name: deleting.name })}
          message={text("deleteMessage")}
          confirmLabel={text("deleteConfirm")}
          cancelLabel={t("common.actions.cancel")}
          busy={busy}
          errorMessage={error}
          onConfirm={async () => {
            if (!(await run(() => deleteGlobalSet(orgSlug, deleting.id, deleting.name)))) return;
            setDeleting(null);
            router.refresh();
          }}
        />
      ) : null}
    </section>
  );
}

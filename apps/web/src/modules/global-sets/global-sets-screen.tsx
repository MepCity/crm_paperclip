"use client";

import { COUNTRY_SET, STATE_SET } from "@crm/core/customization/global-sets";
import { formatDateTime } from "@crm/core/format";
import type { GlobalSetRow } from "@crm/core/records/global-set-service";
import { compareText, findsText } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";
import { Link as DialogLink } from "react-aria-components";
import { SettingsListSearch } from "@/components/settings/list-search";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { UserAvatarPlaceholder } from "@/components/ui/user-avatar-placeholder";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { ModuleSubtabIntro } from "@/modules/settings-modules/module-subtab-intro";
import { ModuleTabs } from "@/modules/settings-modules/module-tabs";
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
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{ id?: string; title: string } | null>(null);
  const editorTrigger = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (editing) return;
    editorTrigger.current?.focus();
    editorTrigger.current = null;
  }, [editing]);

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
  const audit = (user: string | undefined, time: string | undefined) => {
    const name = user ? members[user] : undefined;
    if (!name && !time) return "-";
    return (
      <div className="flex items-center gap-2 py-1">
        <UserAvatarPlaceholder size="var(--size-global-set-avatar)" />
        <div>
          <span>{name || "-"}</span>
          <span className="block text-sm text-text-muted">
            {time ? formatDateTime(time, format) : "-"}
          </span>
        </div>
      </div>
    );
  };

  return (
    <section
      aria-label={text("title")}
      className="rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <ModuleTabs orgSlug={orgSlug} current="global-sets" />
      <ModuleSubtabIntro title={text("title")} description={text("intro")} />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <SettingsListSearch
          label={text("search")}
          placeholder={t("common.actions.search")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Button
          size="settings"
          onPress={({ target }) => {
            if (target instanceof HTMLElement) editorTrigger.current = target;
            setEditing({ title: text("create") });
          }}
        >
          {text("create")}
        </Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{text("name")}</TableHead>
            <TableHead className="w-(--size-global-set-usage)">{text("usedIn")}</TableHead>
            <TableHead>{text("createdBy")}</TableHead>
            <TableHead>{text("modifiedBy")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={4} emptyMessage={text(all.length ? "noMatch" : "empty")}>
          {rows.map((set) => (
            <TableRow key={set.id}>
              <TableCell>
                <DialogLink
                  className="cursor-pointer rounded-sm text-primary data-hovered:underline focus-visible:outline-focus-ring"
                  render={(props) => <span {...props} aria-haspopup="dialog" />}
                  onPress={({ target }) => {
                    if (target instanceof HTMLElement) editorTrigger.current = target;
                    setEditing({ id: set.id, title: text("edit", { name: set.shown }) });
                  }}
                >
                  {set.shown}
                </DialogLink>
                {set.description ? (
                  <span className="block break-words text-sm text-text-muted">
                    {set.description}
                  </span>
                ) : null}
              </TableCell>
              <TableCell className="wrap-anywhere">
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
                  : "-"}
              </TableCell>
              <TableCell>{audit(set.createdBy, set.createdTime)}</TableCell>
              <TableCell>{audit(set.modifiedBy, set.modifiedTime)}</TableCell>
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
    </section>
  );
}

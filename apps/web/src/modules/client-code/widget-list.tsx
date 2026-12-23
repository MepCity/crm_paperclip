"use client";

import {
  type CodeVersion,
  WIDGET_KINDS,
  type Widget,
  type WidgetType,
} from "@crm/core/client-code/model";
import { formatDateTime } from "@crm/core/format";
import { searchKey } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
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
import { useFormat } from "@/lib/format-context";
import { Choice, controlClass } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER, panelClass, Refusal } from "@/modules/functions/shared";
import { MasterSwitch } from "./settings-shared";
import { deleteWidget, loadWidgetVersions, restoreWidget, setWidgetActive } from "./widget-actions";
import { WidgetDialog } from "./widget-dialog";

export function WidgetList({
  orgSlug,
  widgets,
  users,
  enabled,
  sdk,
}: {
  orgSlug: string;
  widgets: readonly Widget[];
  users: readonly Named[];
  enabled: boolean;
  /** Whole address of the script a widget loads. */
  sdk: string;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const [query, setQuery] = useState("");
  const [type, setType] = useState<WidgetType | "">("");
  const [module, setModule] = useState("");
  const [state, setState] = useState<"" | "on" | "off">("");
  const [editing, setEditing] = useState<Widget | "new" | null>(null);
  const [asked, setAsked] = useState<Widget | null>(null);
  const [opened, setOpened] = useState<{
    widget: Widget;
    versions: Result<CodeVersion[]>;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const settle = (answer: Result<unknown>) => {
    setResult(answer);
    if (answer.ok) router.refresh();
  };
  const wanted = searchKey(query.trim());
  const shown = widgets.filter(
    (widget) =>
      (!wanted ||
        [widget.name, widget.description].some((text) => searchKey(text).includes(wanted))) &&
      (!type || widget.type === type) &&
      (!module || widget.module === module) &&
      (!state || widget.active === (state === "on")),
  );
  const person = (id: string) =>
    users.find((user) => user.id === id)?.name ?? t("functions.unknown");
  const modules = [...new Set(widgets.flatMap((widget) => widget.module ?? []))];
  return (
    <section aria-label={t("clientCode.widgets.title")} className={panelClass}>
      <h2 className="text-xl font-semibold text-text">{t("clientCode.widgets.title")}</h2>
      <p className="text-md text-text-muted">{t("clientCode.widgets.intro")}</p>
      <p className="text-md text-text-muted">
        {t("clientCode.widgets.sdkHint")}{" "}
        <code className="break-all text-text">{`<script src="${sdk}"></script>`}</code>
      </p>
      <MasterSwitch orgSlug={orgSlug} enabled={enabled} />
      <Refusal result={result} />
      <div className="flex flex-wrap items-center gap-3">
        {widgets.length > 0 && (
          <>
            <input
              type="search"
              aria-label={t("clientCode.widgets.search")}
              placeholder={t("clientCode.widgets.search")}
              className={controlClass}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <Choice<WidgetType | "">
              hideLabel
              label={t("clientCode.widgets.type")}
              value={type}
              options={[
                { id: "", label: t("clientCode.widgets.allTypes") },
                ...WIDGET_KINDS.map((id) => ({ id, label: t(`clientCode.widgets.types.${id}`) })),
              ]}
              onChange={setType}
            />
            <Choice
              hideLabel
              label={t("clientCode.widgets.module")}
              value={module}
              options={[
                { id: "", label: t("clientCode.widgets.allModules") },
                ...modules.map((id) => ({ id, label: display.getModulePlural(id) })),
              ]}
              onChange={setModule}
            />
            <Choice<"" | "on" | "off">
              hideLabel
              label={t("clientCode.widgets.status")}
              value={state}
              options={[
                { id: "", label: t("clientCode.widgets.allStates") },
                { id: "on", label: t("clientCode.widgets.on") },
                { id: "off", label: t("clientCode.widgets.off") },
              ]}
              onChange={setState}
            />
          </>
        )}
        <div className="grow" />
        <Button onPress={() => setEditing("new")}>{t("clientCode.widgets.create")}</Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("clientCode.widgets.name")}</TableHead>
            <TableHead>{t("clientCode.widgets.hosting")}</TableHead>
            <TableHead>{t("clientCode.widgets.type")}</TableHead>
            <TableHead>{t("clientCode.widgets.version")}</TableHead>
            <TableHead>{t("functions.modifiedBy")}</TableHead>
            <TableHead>{t("clientCode.widgets.status")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("functions.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody
          columnCount={7}
          emptyMessage={t(
            widgets.length ? "clientCode.widgets.noMatch" : "clientCode.widgets.empty",
          )}
        >
          {shown.map((widget) => (
            <TableRow key={widget.id}>
              <TableCell>
                {widget.name}
                {widget.description && (
                  <span className="block max-w-md truncate text-sm text-text-muted">
                    {widget.description}
                  </span>
                )}
                {widget.usedBy.length > 0 && (
                  <span className="block max-w-md text-sm text-text-muted">
                    {t("clientCode.widgets.usedBy", { names: widget.usedBy.join(", ") })}
                  </span>
                )}
              </TableCell>
              <TableCell>
                {t(`clientCode.widgets.${widget.hosting}`)}
                <span className="block max-w-xs truncate text-sm text-text-muted">
                  {widget.page}
                </span>
              </TableCell>
              <TableCell>
                {t(`clientCode.widgets.types.${widget.type}`)}
                {widget.module && (
                  <span className="block text-sm text-text-muted">
                    {display.getModulePlural(widget.module)}
                  </span>
                )}
              </TableCell>
              <TableCell>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("clientCode.widgets.versionsOf", { name: widget.name })}
                  onPress={async () =>
                    setOpened({
                      widget,
                      versions: await loadWidgetVersions(orgSlug, widget.id).catch(() => NO_ANSWER),
                    })
                  }
                >
                  {widget.version}
                </Button>
              </TableCell>
              <TableCell>
                {person(widget.updatedBy)}
                <span className="block text-sm text-text-muted">
                  {formatDateTime(widget.updatedAt, format)}
                </span>
              </TableCell>
              <TableCell>
                <Switch
                  hideLabel
                  label={t("clientCode.activeOf", { name: widget.name })}
                  isSelected={widget.active}
                  isDisabled={busy}
                  onChange={async (active) => {
                    setBusy(true);
                    settle(
                      await setWidgetActive(orgSlug, widget.id, active).catch(() => NO_ANSWER),
                    );
                    setBusy(false);
                  }}
                />
              </TableCell>
              <TableCell>
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("clientCode.widgets.editOf", { name: widget.name })}
                    onPress={() => setEditing(widget)}
                  >
                    {t("functions.edit")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("functions.deleteOf", { name: widget.name })}
                    onPress={() => setAsked(widget)}
                  >
                    {t("functions.delete")}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {editing && (
        <WidgetDialog
          orgSlug={orgSlug}
          existing={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setResult(null);
            router.refresh();
          }}
        />
      )}
      {opened && (
        <DialogFrame
          title={t("clientCode.widgets.versionsOf", { name: opened.widget.name })}
          onClose={() => setOpened(null)}
        >
          <Refusal result={opened.versions} />
          <ul className="space-y-3">
            {opened.versions.ok &&
              opened.versions.value.map(({ version, savedAt, savedBy, restoredFrom }) => (
                <li key={version} className="flex flex-wrap items-center gap-3">
                  <span className="grow">
                    {t("functions.versionNow", { version })} ·{" "}
                    {t("functions.by", {
                      time: formatDateTime(savedAt, format),
                      name: person(savedBy),
                    })}
                    {restoredFrom !== null &&
                      ` · ${t("functions.restoredFrom", { version: restoredFrom })}`}
                  </span>
                  {version !== opened.widget.version && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("functions.restoreOf", { version })}
                      onPress={async () => {
                        const { id, revision } = opened.widget;
                        setOpened(null);
                        settle(
                          await restoreWidget(orgSlug, id, version, revision).catch(
                            () => NO_ANSWER,
                          ),
                        );
                      }}
                    >
                      {t("functions.restore")}
                    </Button>
                  )}
                </li>
              ))}
          </ul>
        </DialogFrame>
      )}
      <ConfirmDialog
        tone="danger"
        title={t("clientCode.widgets.deleteTitle")}
        message={t("clientCode.widgets.deleteText", { name: asked?.name ?? "" })}
        confirmLabel={t("functions.delete")}
        cancelLabel={t("functions.cancel")}
        isOpen={asked !== null}
        onOpenChange={(open) => {
          if (!open) setAsked(null);
        }}
        onConfirm={async () => {
          if (asked) settle(await deleteWidget(orgSlug, asked.id).catch(() => NO_ANSWER));
        }}
      />
    </section>
  );
}

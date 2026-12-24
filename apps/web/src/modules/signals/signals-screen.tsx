"use client";

import {
  type BuiltInSignal,
  customKey,
  ICON_TYPES,
  isOurs,
  SIGNAL_LIMITS,
  SIGNAL_SERVICES,
  type SignalDefinition,
  type SignalServiceRow,
  type SignalSetting,
  type SignalSource,
} from "@crm/core/signals/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useChanged, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import { RowMenu } from "@/modules/automation-rules/list-parts";
import { PeoplePicker } from "@/modules/automation-rules/people-picker";
import type { EditorChoices } from "@/modules/automation-rules/types";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER, panelClass, Refusal } from "@/modules/functions/shared";
import { removeSignalDefinition, saveSignalDefinition, saveSignalSettings } from "./actions";
import { signalName } from "./labels";

type People = Pick<EditorChoices, "users" | "roles" | "groups">;
type Open =
  | { kind: "definition"; definition?: SignalDefinition }
  | { kind: "delete"; definition: SignalDefinition }
  | { kind: "people"; source: SignalSource; name: string }
  | null;
interface Row {
  id: string;
  service: string;
  signals: { source: SignalSource; name: string; definition?: SignalDefinition }[];
  unavailable: string[];
}
/** Every line of a service is as high as its box. */
const line = "flex min-h-8 items-center gap-2";

export function SignalsScreen({
  orgSlug,
  settings,
  ours,
  definitions,
  people,
}: {
  orgSlug: string;
  settings: readonly SignalSetting[];
  /** The signals only we have that this organization has had on. */
  ours: readonly SignalSource[];
  definitions: readonly SignalDefinition[];
  people: People;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [draft, setDraft] = useState(settings);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<Open>(null);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [changed, keep] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);
  const of = (source: SignalSource) => draft.find((one) => one.source === source);
  const change = (source: SignalSource, patch: Partial<SignalSetting>) =>
    setDraft(draft.map((one) => (one.source === source ? { ...one, ...patch } : one)));

  const own = new Map<string, Row>();
  for (const definition of definitions) {
    const row = own.get(definition.service) ?? {
      id: `own:${definition.service}`,
      service: definition.service,
      signals: [],
      unavailable: [],
    };
    row.signals.push({ source: customKey(definition.id), name: definition.label, definition });
    own.set(definition.service, row);
  }
  const rows: Row[] = [
    ...own.values(),
    ...SIGNAL_SERVICES.map(
      (service: SignalServiceRow & { id: (typeof SIGNAL_SERVICES)[number]["id"] }) => ({
        id: service.id,
        service: t(`signals.services.${service.id}`),
        signals: service.signals
          .filter((source) => !isOurs(source) || ours.includes(source))
          .map((source: BuiltInSignal) => ({
            source,
            name: source === "call_missed" ? t("signals.missed") : signalName(t, source, null),
          })),
        unavailable: service.unavailable.map((id) => t(`signals.unavailableNames.${id}`)),
      }),
    ),
  ];
  const wanted = search.trim().toLocaleLowerCase("tr");
  const shown = rows.filter(
    ({ service, signals, unavailable }) =>
      signals.length + unavailable.length > 0 && service.toLocaleLowerCase("tr").includes(wanted),
  );

  const save = async () => {
    setBusy(true);
    const outcome = await saveSignalSettings(orgSlug, [...draft]).catch(() => NO_ANSWER);
    setBusy(false);
    setResult(outcome);
    if (!outcome.ok) return;
    keep(draft);
    router.refresh();
  };
  const nameOf = (source: string) =>
    rows.flatMap(({ signals }) => signals).find((one) => one.source === source)?.name;
  const editing = open?.kind === "people" ? of(open.source) : undefined;
  return (
    <section aria-label={t("signals.title")} className={panelClass}>
      <h2 className="text-xl font-semibold text-text">{t("signals.title")}</h2>
      <p className="max-w-3xl text-md text-text-muted">{t("signals.intro")}</p>
      <Refusal result={result} place={nameOf} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <input
          type="search"
          aria-label={t("signals.search")}
          placeholder={t("signals.search")}
          className={`${controlClass} max-w-xs`}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Button isDisabled={changed || busy} onPress={() => setOpen({ kind: "definition" })}>
          {t("signals.create")}
        </Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("signals.service")}</TableHead>
            <TableHead>{t("signals.signals")}</TableHead>
            <TableHead>{t("signals.inCrm")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={3} emptyMessage={t("signals.noService")}>
          {shown.map((row) => (
            <TableRow key={row.id}>
              <TableCell>{row.service}</TableCell>
              <TableCell>
                <ul>
                  {row.signals.map(({ source, name, definition }) => {
                    const extra = of(source)?.alsoNotify.length ?? 0;
                    return (
                      <li key={source} className={line}>
                        <span>{name}</span>
                        {definition && (
                          <span className="font-mono text-sm text-text-muted">
                            {definition.namespace}
                          </span>
                        )}
                        {extra > 0 && (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={t("signals.receiversOf", { name })}
                            onPress={() => setOpen({ kind: "people", source, name })}
                          >
                            {t("signals.ownerAndMore", { count: extra })}
                          </Button>
                        )}
                        {definition && (
                          <RowMenu
                            name={name}
                            actions={[
                              {
                                id: "edit",
                                label: t("signals.edit"),
                                isDisabled: changed,
                                onAction: () => setOpen({ kind: "definition", definition }),
                              },
                              {
                                id: "delete",
                                label: t("signals.delete"),
                                isDisabled: changed,
                                onAction: () => setOpen({ kind: "delete", definition }),
                              },
                            ]}
                          />
                        )}
                      </li>
                    );
                  })}
                  {row.unavailable.map((name) => (
                    <li key={name} className={`${line} text-text-muted`}>
                      {name} <Badge>{t("signals.unavailable")}</Badge>
                    </li>
                  ))}
                </ul>
              </TableCell>
              <TableCell>
                <ul>
                  {row.signals.map(({ source, name }) => (
                    <li key={source} className={line}>
                      <Checkbox
                        hideLabel
                        isSelected={of(source)?.enabled ?? false}
                        onChange={(enabled) => change(source, { enabled })}
                        label={`${row.service}: ${name}`}
                      />
                    </li>
                  ))}
                  {row.unavailable.map((name) => (
                    <li key={name} className={line}>
                      <Checkbox hideLabel isDisabled label={`${row.service}: ${name}`} />
                    </li>
                  ))}
                </ul>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="max-w-3xl text-sm text-text-muted">{t("signals.unavailableHint")}</p>
      <p className="max-w-3xl text-sm text-text-muted">
        {t("signals.rules", { days: SIGNAL_LIMITS.keptDays })}
      </p>
      <div className="flex gap-2">
        <Button isDisabled={!changed || busy} onPress={() => void save()}>
          {t("signals.save")}
        </Button>
        <Button
          variant="secondary"
          isDisabled={!changed || busy}
          onPress={() => {
            setDraft(settings);
            setResult(null);
          }}
        >
          {t("signals.cancel")}
        </Button>
      </div>
      {unsaved.dialog}
      {open?.kind === "people" && editing && (
        <DialogFrame
          title={t("signals.receiversOf", { name: open.name })}
          onClose={() => setOpen(null)}
        >
          <p className="text-md text-text">{t("signals.receiversHint")}</p>
          <PeoplePicker
            label={t("signals.alsoNotify")}
            choices={people as EditorChoices}
            value={editing.alsoNotify}
            onChange={(alsoNotify) => change(open.source, { alsoNotify })}
          />
          <div className="flex justify-end">
            <Button onPress={() => setOpen(null)}>{t("signals.done")}</Button>
          </div>
        </DialogFrame>
      )}
      {open?.kind === "definition" && (
        <DefinitionDialog
          orgSlug={orgSlug}
          existing={open.definition}
          onClose={() => setOpen(null)}
          onSaved={() => {
            setOpen(null);
            setResult(null);
            router.refresh();
          }}
        />
      )}
      {open?.kind === "delete" && (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={t("signals.deleteTitle")}
          message={t("signals.deleteText", { name: open.definition.label })}
          confirmLabel={t("signals.delete")}
          cancelLabel={t("signals.cancel")}
          onOpenChange={(shown) => {
            if (!shown) setOpen(null);
          }}
          onConfirm={async () => {
            const outcome = await removeSignalDefinition(orgSlug, open.definition.id).catch(
              () => NO_ANSWER,
            );
            setResult(outcome);
            if (outcome.ok) router.refresh();
          }}
        />
      )}
    </section>
  );
}

const dataOf = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

function DefinitionDialog({
  orgSlug,
  existing,
  onClose,
  onSaved,
}: {
  orgSlug: string;
  existing?: SignalDefinition;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useUiTranslations();
  const [label, setLabel] = useState(existing?.label ?? "");
  const [service, setService] = useState(existing?.service ?? "");
  const [icon, setIcon] = useState<string | null | undefined>(undefined);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (file: File | undefined) => {
    setResult(null);
    if (!file) return setIcon(undefined);
    const fits =
      file.size <= SIGNAL_LIMITS.iconBytes && ICON_TYPES.some((type) => type === file.type);
    const data = fits ? await dataOf(file).catch(() => null) : null;
    if (data) return setIcon(data);
    setIcon(undefined);
    setResult({ ok: false, message: null, fields: { icon: ["picture"] } });
  };
  const place = (path: string) =>
    ({
      label: t("signals.label"),
      service: t("signals.service"),
      icon: t("signals.icon"),
    })[path];
  const url = "/crm/v2.2/signals/notifications";
  const example = JSON.stringify(
    {
      signals: [
        {
          signal_namespace: existing?.namespace,
          email: "ad@example.com",
          subject: "…",
          message: "…",
        },
      ],
    },
    null,
    2,
  );
  return (
    <DialogFrame title={t(existing ? "signals.editTitle" : "signals.create")} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          const saved = await saveSignalDefinition(
            orgSlug,
            { label, service, ...(icon === undefined ? {} : { icon }) },
            existing?.id,
          ).catch(() => NO_ANSWER);
          setBusy(false);
          setResult(saved);
          if (saved.ok) onSaved();
        }}
      >
        <Refusal result={result} place={place} />
        <Labeled label={t("signals.label")}>
          <input
            required
            maxLength={100}
            className={controlClass}
            placeholder={t("signals.labelHint")}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
        </Labeled>
        <Labeled label={t("signals.service")}>
          <input
            required
            maxLength={100}
            className={controlClass}
            placeholder={t("signals.serviceHint")}
            value={service}
            onChange={(event) => setService(event.target.value)}
          />
        </Labeled>
        <Labeled label={t("signals.namespace")}>
          <input
            readOnly
            className={`${controlClass} font-mono`}
            value={existing?.namespace ?? t("signals.namespaceHint")}
          />
        </Labeled>
        <Labeled label={t("signals.icon")}>
          <input
            type="file"
            accept={ICON_TYPES.join(",")}
            className="block text-sm text-text"
            onChange={(event) => void pick(event.target.files?.[0])}
          />
        </Labeled>
        <p className="text-sm text-text-muted">
          {t("signals.iconHint", { size: SIGNAL_LIMITS.iconBytes / 1000 })}
        </p>
        {existing?.hasIcon && (
          <Checkbox
            isSelected={icon === null}
            onChange={(remove) => setIcon(remove ? null : undefined)}
            label={t("signals.removeIcon")}
          />
        )}
        <Labeled label={t("signals.triggerWith")}>
          <input readOnly className={controlClass} value="API" />
        </Labeled>
        <div className="text-sm text-text">
          <p>{t("signals.triggeredBy")}</p>
          <pre className="mt-2 overflow-x-auto rounded-md border border-border bg-bg p-3 font-mono text-xs">
            {existing
              ? `POST ${url}\n${example}\n\ncrm.raiseSignal({ signal_namespace: "${existing.namespace}", id, subject: "…" })`
              : `POST ${url}\ncrm.raiseSignal({ … })`}
          </pre>
        </div>
        <Labeled label={t("signals.detailsWith")}>
          <input readOnly className={controlClass} value={t("signals.defaultView")} />
        </Labeled>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onPress={onClose}>
            {t("signals.cancel")}
          </Button>
          <Button type="submit" isDisabled={!label.trim() || !service.trim() || busy}>
            {t(existing ? "signals.save" : "signals.make")}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}

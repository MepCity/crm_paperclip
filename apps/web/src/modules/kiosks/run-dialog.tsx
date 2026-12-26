"use client";

import { ValidationError } from "@crm/core/errors";
import type { FieldDefinition, FieldValue, ModuleApiName } from "@crm/core/records";
import { useId, useRef, useState } from "react";
import { FieldValueView } from "@/components/records/detail/field-value";
import { RecordFilesProvider } from "@/components/records/files/record-files-context";
import { FieldInput } from "@/components/records/form/field-input";
import { normalizeFormValue } from "@/components/records/form/form-model";
import { validateRecordForm } from "@/components/records/form/form-validation";
import { useValidationTexts } from "@/components/records/form/use-validation-texts";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useUserNames, useUsers } from "@/lib/api/client/hooks";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { activeCurrencies } from "@/lib/records/record-format";
import { errorText } from "@/modules/approvals/error-text";
import { moduleEntry } from "@/modules/directory";
import {
  answerKiosk,
  fetchKioskRun,
  type KioskLogEntry,
  type KioskRunView,
  type KioskStart,
  type KioskViewItem,
  leaveKiosk,
} from "./run-api";

type Begin = (fresh: boolean) => Promise<KioskStart>;
type RecordsItem = Extract<KioskViewItem, { kind: "records" }>;

interface Opened {
  title: string;
  begin: Begin;
  start: KioskStart | null;
  problem: string | null;
}

/**
 * Opens kiosks. `open` is given the call that starts one, so a new place (a custom button, for
 * example) needs only its own route in front of the runner. It is called from a click, never
 * while a page is drawn, because a kiosk may begin with an action.
 */
export function useKiosk({
  orgSlug,
  onClosed,
}: {
  orgSlug: string;
  /** The kiosk was closed; `finished` when it reached its end. */
  onClosed?: (finished: boolean) => void;
}) {
  const t = useUiTranslations();
  const [opened, setOpened] = useState<Opened | null>(null);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);

  async function call(title: string, begin: Begin, work: () => Promise<KioskStart>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try {
      setOpened({ title, begin, start: await work(), problem: null });
    } catch (error) {
      setOpened({ title, begin, start: null, problem: startProblem(error) });
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  const startProblem = (error: unknown) => {
    // The builder lists what is missing itself; anyone else gets the first reason.
    const [reasons] = error instanceof ValidationError ? Object.values(error.fieldErrors) : [];
    return reasons?.[0] ?? errorText(error, t("kiosks.run.failed"));
  };
  const close = (finished: boolean) => {
    setOpened(null);
    onClosed?.(finished);
  };
  const dialog = opened ? (
    <KioskDialog
      key={opened.start && "run" in opened.start ? opened.start.run.id : "none"}
      orgSlug={orgSlug}
      opened={opened}
      busy={busy}
      onFresh={() => void call(opened.title, opened.begin, () => opened.begin(true))}
      onContinue={(id) =>
        void call(opened.title, opened.begin, async () => ({
          run: await fetchKioskRun(orgSlug, id),
        }))
      }
      onClose={close}
    />
  ) : null;
  return {
    open: (title: string, begin: Begin) => void call(title, begin, () => begin(false)),
    busy,
    dialog,
  };
}

function KioskDialog({
  orgSlug,
  opened: { title, start, problem },
  busy,
  onFresh,
  onContinue,
  onClose,
}: {
  orgSlug: string;
  opened: Opened;
  busy: boolean;
  onFresh: () => void;
  onContinue: (id: string) => void;
  onClose: (finished: boolean) => void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const [run, setRun] = useState(start && "run" in start ? start.run : null);
  const [sending, setSending] = useState(false);
  const [asking, setAsking] = useState(false);
  const close = () => {
    if (run?.status === "waiting" && run.test)
      // A trial is not offered again.
      void leaveKiosk(orgSlug, run.id).catch(() => {});
    onClose(run?.status === "finished");
  };
  const unfinished = start && "unfinished" in start ? start.unfinished : null;
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(open) => {
        if (open || sending || busy) return;
        if (run?.status === "waiting") setAsking(true);
        else close();
      }}
      panelStyle={{ width: "min(760px, 95vw)" }}
    >
      <div className="space-y-5 p-8" aria-busy={sending || busy} data-testid="kiosk-run">
        <h2 id={titleId} className="text-xl font-semibold text-text">
          {title}
        </h2>
        {run?.test && <Alert variant="warning">{t("kiosks.run.test")}</Alert>}
        {problem && <Alert variant="danger">{problem}</Alert>}
        {unfinished && (
          <>
            <p className="text-text">{t("kiosks.run.unfinished")}</p>
            <div className="flex justify-end gap-3">
              <Button variant="secondary" isDisabled={busy} onPress={onFresh}>
                {t("kiosks.run.startAgain")}
              </Button>
              <Button isDisabled={busy} onPress={() => onContinue(unfinished.id)}>
                {t("kiosks.run.continue")}
              </Button>
            </div>
          </>
        )}
        {asking ? (
          <div role="alert" className="space-y-3 rounded-md border border-border p-4 text-text">
            <p>{t(run?.test ? "kiosks.run.leaveTest" : "kiosks.run.leave")}</p>
            {run?.log.some(({ state }) => state === "done") && <p>{t("kiosks.run.leaveDone")}</p>}
            <div className="flex justify-end gap-3">
              <Button variant="secondary" onPress={() => setAsking(false)}>
                {t("kiosks.run.stay")}
              </Button>
              <Button onPress={close}>{t("kiosks.run.close")}</Button>
            </div>
          </div>
        ) : null}
        {run && (
          <div hidden={asking} className="space-y-5">
            <Links orgSlug={orgSlug} run={run} />
            {run.status === "waiting" && run.page ? (
              <Page
                key={`${run.id}:${run.step}`}
                orgSlug={orgSlug}
                run={run}
                sending={sending}
                onSending={setSending}
                onRun={setRun}
              />
            ) : (
              <End
                run={run}
                onAgain={() =>
                  void fetchKioskRun(orgSlug, run.id)
                    .then(setRun)
                    .catch(() => {})
                }
              />
            )}
          </div>
        )}
        {run?.status !== "waiting" && !unfinished && (
          <div className="flex justify-end">
            <Button onPress={close}>{t("kiosks.run.close")}</Button>
          </div>
        )}
      </div>
    </TopAlignedModal>
  );
}

function Links({ orgSlug, run }: { orgSlug: string; run: KioskRunView }) {
  const t = useUiTranslations();
  if (!run.links.length) return null;
  return (
    <ul aria-label={t("kiosks.run.links")} className="space-y-1">
      {run.links.map((link, index) => {
        const tab = link.kind === "record" ? moduleEntry(link.module)?.tab : undefined;
        const href =
          link.kind === "link"
            ? link.url
            : tab
              ? moduleRecordPath(orgSlug, tab, link.id)
              : undefined;
        return href ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: links are only ever added at the end
          <li key={index}>
            <Link href={href} target="_blank" rel="noopener noreferrer">
              {link.label}
            </Link>
          </li>
        ) : null;
      })}
    </ul>
  );
}

function End({ run, onAgain }: { run: KioskRunView; onAgain: () => void }) {
  const t = useUiTranslations();
  if (run.status === "running")
    return (
      <div className="space-y-3">
        <p role="status" className="text-text">
          {t("kiosks.run.working")}
        </p>
        <Button variant="secondary" onPress={onAgain}>
          {t("kiosks.run.refresh")}
        </Button>
      </div>
    );
  return (
    <div className="space-y-3">
      {run.status === "finished" && (
        <p role="status" className="text-text">
          {t("kiosks.run.finished")}
        </p>
      )}
      {run.status === "left" && (
        <p role="status" className="text-text">
          {t("kiosks.run.left")}
        </p>
      )}
      {run.failure && <Failure failure={run.failure} />}
      {run.log.length > 0 && (
        <section aria-label={t("kiosks.run.log")}>
          <h3 className="font-semibold text-text">{t("kiosks.run.log")}</h3>
          <ul className="mt-1 max-h-60 list-disc overflow-auto pl-5 text-sm text-text">
            {run.log.map((entry, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the log is finished
              <li key={index}>
                {entry.element}: {t(`kiosks.run.state.${entry.state}`)}
                {entry.failure && entry.state === "skipped" ? ` — ${entry.failure.message}` : ""}
              </li>
            ))}
          </ul>
        </section>
      )}
      {run.status === "stopped" && !run.log.some(({ state }) => state === "done") && (
        <p className="text-sm text-text-muted">{t("kiosks.run.nothingDone")}</p>
      )}
    </div>
  );
}

function Failure({ failure }: { failure: NonNullable<KioskLogEntry["failure"]> }) {
  const display = useMetadataDisplayAdapter();
  const { field } = failure;
  const label =
    field &&
    display.getFieldLabel(field.module, {
      apiName: field.name,
      label: field.label,
    } as FieldDefinition);
  return (
    <Alert variant="danger">
      {failure.message}
      {field ? ` ${label}: ${field.message}` : ""}
    </Alert>
  );
}

function Page({
  orgSlug,
  run,
  sending,
  onSending,
  onRun,
}: {
  orgSlug: string;
  run: KioskRunView;
  sending: boolean;
  onSending: (sending: boolean) => void;
  onRun: (run: KioskRunView) => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const texts = useValidationTexts();
  const users = useUsers().data ?? [];
  const ownerNames = useUserNames();
  const page = run.page as NonNullable<KioskRunView["page"]>;
  const inputs =
    page.kind === "form"
      ? page.fields.map(({ field, value }) => ({
          field: display.adaptField(page.module, field),
          value,
        }))
      : page.items.flatMap((item) =>
          item.kind === "input" ? [{ field: item.field, value: item.value }] : [],
        );
  const first = Object.fromEntries(inputs.map(({ field, value }) => [field.apiName, value]));
  const [values, setValues] = useState<Record<string, FieldValue>>(first);
  const [chosen, setChosen] = useState<Record<string, readonly string[]>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const clear = (name: string) => setErrors(({ [name]: _gone, ...rest }) => rest);

  async function send(button: string | null) {
    if (sending) return;
    setProblem(null);
    const found: Record<string, string> = validateRecordForm(
      inputs.map(({ field }) => field),
      values,
      (field) => field.label,
      texts,
    );
    if (page.kind === "screen")
      for (const item of page.items)
        if (item.kind === "records" && item.required && !chosen[item.id]?.length)
          found[item.id] = t("kiosks.run.chooseOne");
    setErrors(found);
    if (Object.keys(found).length) return;
    onSending(true);
    try {
      onRun(
        await answerKiosk(orgSlug, run.id, {
          step: run.step,
          button,
          values: Object.fromEntries(
            inputs.flatMap(({ field }) => {
              const value = normalizeFormValue(field, values[field.apiName]);
              const untouched = page.kind === "form" && value === null && !first[field.apiName];
              return field.readOnly || untouched ? [] : [[field.apiName, value]];
            }),
          ),
          chosen: Object.fromEntries(Object.entries(chosen).map(([id, ids]) => [id, [...ids]])),
        }),
      );
    } catch (error) {
      const reasons = error instanceof ValidationError ? Object.entries(error.fieldErrors) : [];
      setErrors(Object.fromEntries(reasons.map(([name, list]) => [name, list.join(" ")])));
      const shown = new Set([
        ...inputs.map(({ field }) => field.apiName),
        ...(page.kind === "screen" ? page.items.map(({ id }) => id) : []),
      ]);
      const elsewhere = reasons.filter(([name]) => !shown.has(name));
      if (!reasons.length) setProblem(errorText(error, t("kiosks.run.failed")));
      else if (elsewhere.length)
        setProblem(elsewhere.map(([name, list]) => `${name}: ${list.join(" ")}`).join(" "));
    } finally {
      onSending(false);
    }
  }

  const input = (field: FieldDefinition) => {
    const name = field.apiName;
    return (
      <div key={name} data-form-field={name}>
        <FieldInput
          field={activeCurrencies({ ...field, readOnly: false }, format, values[name] ?? null)}
          value={values[name] ?? null}
          onChange={(next) => {
            setValues((all) => ({ ...all, [name]: next }));
            clear(name);
          }}
          users={users.map((user) => ({ id: user.userId, name: user.name, email: user.email }))}
          errorMessage={errors[name]}
          disabled={field.readOnly || sending}
          lookupOwnerNames={ownerNames}
        />
      </div>
    );
  };
  const item = (part: KioskViewItem) => {
    if (part.kind === "text")
      return (
        <p key={part.id} className="whitespace-pre-wrap text-text">
          {part.text}
        </p>
      );
    if (part.kind === "input") return input(part.field);
    if (part.kind === "details")
      return part.empty ? (
        <p key={part.id} className="text-sm text-text-muted">
          {t("kiosks.run.noRecord")}
        </p>
      ) : (
        <RecordFilesProvider key={part.id} module={part.module} recordId={part.recordId}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-text">
            {part.fields.map(({ field, value }) => {
              const shown = display.adaptField(part.module, field);
              return (
                <div key={field.apiName} className="contents">
                  <dt className="text-text-muted">{shown.label}</dt>
                  <dd>
                    <FieldValueView
                      field={shown}
                      value={value}
                      ownerNames={ownerNames}
                      format={format}
                      orgSlug={orgSlug}
                    />
                  </dd>
                </div>
              );
            })}
          </dl>
        </RecordFilesProvider>
      );
    return (
      <RecordsTable
        key={part.id}
        item={part}
        chosen={chosen[part.id] ?? []}
        error={errors[part.id]}
        disabled={sending}
        ownerNames={ownerNames}
        orgSlug={orgSlug}
        onChoose={(ids) => {
          setChosen((all) => ({ ...all, [part.id]: ids }));
          clear(part.id);
        }}
      />
    );
  };

  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        // Enter does what a single button would; with several the person has to choose.
        if (page.kind === "form") void send(null);
        else if (page.buttons.length === 1) void send(page.buttons[0]?.id ?? null);
      }}
    >
      <div>
        <h3 className="text-lg font-semibold text-text">{page.title}</h3>
        {run.round && (
          <p className="text-sm text-text-muted">
            {t("kiosks.run.round", { number: run.round.number, total: run.round.total })}
          </p>
        )}
        {page.kind === "form" && (
          <p className="text-sm text-text-muted">
            {t("kiosks.run.newRecord", {
              module: display.getModuleSingular(page.module as ModuleApiName),
            })}
          </p>
        )}
      </div>
      {problem && <Alert variant="danger">{problem}</Alert>}
      {page.kind === "form" ? (
        <RecordFilesProvider module={page.module}>
          {inputs.map(({ field }) => input(field))}
        </RecordFilesProvider>
      ) : (
        <RecordFilesProvider module="" kioskRunId={run.id}>
          {page.items.map(item)}
        </RecordFilesProvider>
      )}
      <div className="flex flex-row-reverse flex-wrap gap-3">
        {page.kind === "form" ? (
          <Button type="submit" isDisabled={sending}>
            {t("kiosks.run.save")}
          </Button>
        ) : (
          page.buttons.map((button) => (
            <Button
              key={button.id}
              variant={button.style}
              isDisabled={sending}
              onPress={() => void send(button.id)}
            >
              {button.label}
            </Button>
          ))
        )}
        {sending && (
          <span role="status" className="self-center text-sm text-text-muted">
            {t("kiosks.run.working")}
          </span>
        )}
      </div>
    </form>
  );
}

function RecordsTable({
  item,
  chosen,
  error,
  disabled,
  ownerNames,
  orgSlug,
  onChoose,
}: {
  item: RecordsItem;
  chosen: readonly string[];
  error: string | undefined;
  disabled: boolean;
  ownerNames: Readonly<Record<string, string>>;
  orgSlug: string;
  onChoose: (ids: readonly string[]) => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const group = useId();
  const columns = item.columns.map((field) => display.adaptField(item.module, field));
  const one = item.choose === "one";
  return (
    <section aria-label={item.label} className="space-y-2">
      <h4 className="font-semibold text-text">
        {item.label}
        {item.required && item.choose !== "none" ? " *" : ""}
      </h4>
      <div className="max-h-80 overflow-auto rounded-md border border-border">
        <table className="w-full text-left text-sm text-text">
          <thead className="sticky top-0 bg-surface-secondary">
            <tr>
              {item.choose !== "none" && (
                <th className="w-10 p-2">
                  <span className="sr-only">{t("kiosks.choose")}</span>
                </th>
              )}
              {columns.map((field) => (
                <th key={field.apiName} className="p-2 font-semibold">
                  {field.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {item.rows.map((row, index) => (
              <tr key={row.id} className="border-t border-border">
                {item.choose !== "none" && (
                  <td className="p-2">
                    <input
                      type={one ? "radio" : "checkbox"}
                      name={group}
                      aria-label={t("kiosks.run.chooseRow", { number: index + 1 })}
                      disabled={disabled}
                      checked={chosen.includes(row.id)}
                      onChange={(event) =>
                        onChoose(
                          one
                            ? [row.id]
                            : event.target.checked
                              ? [...chosen, row.id]
                              : chosen.filter((id) => id !== row.id),
                        )
                      }
                    />
                  </td>
                )}
                {columns.map((field, column) => (
                  <td key={field.apiName} className="p-2">
                    <FieldValueView
                      field={field}
                      value={row.values[column] ?? null}
                      ownerNames={ownerNames}
                      format={format}
                      orgSlug={orgSlug}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!item.rows.length && (
          <p className="p-3 text-sm text-text-muted">{t("kiosks.run.noRows")}</p>
        )}
      </div>
      {item.more && (
        <p className="text-sm text-text-muted">
          {t("kiosks.run.more", { count: item.rows.length })}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

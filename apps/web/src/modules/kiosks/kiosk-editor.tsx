"use client";

import { AUTOMATION_MODULES } from "@crm/core/automation/model";
import {
  emptyKiosk,
  type FieldsOf,
  KIOSK_LIMITS,
  type Kiosk,
  type KioskDefinition,
  type KioskFunctionInfo,
  type KioskHead,
  type KioskPlace,
  kioskReferences,
  kioskStatus,
  recordSources,
} from "@crm/core/kiosks/model";
import type { FieldDefinition, FieldValue, ModuleRecordReference } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { FieldInput } from "@/components/records/form/field-input";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import { discardKioskDraft, loadKioskFields, publishKiosk, saveKioskDraft } from "./actions";
import { KioskCanvas } from "./canvas";
import { Problem } from "./controls";
import { addElement, connect, type ElementKind, removeElement, replaceElement } from "./draft";
import { ElementPanel } from "./element-panel";
import { PlacesPanel } from "./places-panel";
import { startKiosk } from "./run-api";
import { useKiosk } from "./run-dialog";
import type { BuilderKit, KioskResult, Named } from "./types";

const KINDS: readonly ElementKind[] = ["screen", "decision", "action", "loop"];
const shown = (kiosk: Kiosk): KioskDefinition => kiosk.draft ?? kiosk.published ?? emptyKiosk();

export function KioskEditor({
  orgSlug,
  kiosk: first,
  places,
  fields: loaded,
  users,
  profiles,
  functions = [],
}: {
  orgSlug: string;
  kiosk: Kiosk;
  places: readonly KioskPlace[];
  /** Fields of the modules the kiosk works with so far. */
  fields: Readonly<Record<string, readonly FieldDefinition[]>>;
  users: readonly Named[];
  profiles: readonly Named[];
  /** Allowed functions of the organization; null when the caller is not an administrator. */
  functions?: readonly KioskFunctionInfo[] | null;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const modules = useWithMadeModules(AUTOMATION_MODULES);
  const [kiosk, setKiosk] = useState(first);
  const [head, setHead] = useState<KioskHead>({
    name: first.name,
    description: first.description,
  });
  const [definition, setDefinition] = useState(() => shown(first));
  const [selected, setSelected] = useState<string | null>(null);
  const [fields, setFields] = useState(loaded);
  const asked = useRef(new Set(Object.keys(loaded)));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<KioskResult<unknown> | null>(null);
  const [message, setMessage] = useState("");
  const [discarding, setDiscarding] = useState(false);
  const [testing, setTesting] = useState(false);
  const [record, setRecord] = useState<FieldValue>(null);
  const run = useKiosk({ orgSlug });
  const input = { head, definition };
  const [changed, keep] = useChanged(input);
  const unsaved = useUnsavedChanges(changed);
  const list = `/crm/${orgSlug}/settings/kiosk`;

  const kit = useMemo((): BuilderKit => {
    const fieldsOf: FieldsOf = (module) =>
      (fields[module] ?? []).map((field) => display.adaptField(module, field));
    const current = kiosk.module
      ? t("kiosks.ref.current", { module: display.getModuleSingular(kiosk.module) })
      : "";
    const sourceTexts = {
      current,
      contact: display.getModuleSingular("Contacts"),
      account: display.getModuleSingular("Accounts"),
      deal: display.getModuleSingular("Deals"),
    };
    return {
      definition,
      module: kiosk.module,
      modules: modules.map((id) => ({ id, label: display.getModulePlural(id) })),
      users,
      functions,
      fieldsOf,
      load: (module) => {
        if (asked.current.has(module)) return;
        asked.current.add(module);
        void loadKioskFields(orgSlug, module)
          .catch((): KioskResult<never> => ({ ok: false, message: t("common.error") }))
          .then((answer) => {
            if (answer.ok) return setFields((all) => ({ ...all, [module]: answer.value }));
            asked.current.delete(module);
            setResult(answer);
          });
      },
      references: kioskReferences(definition, kiosk.module, fieldsOf, {
        ...sourceTexts,
        userId: t("kiosks.ref.user"),
        userName: t("kiosks.ref.userName"),
        userEmail: t("kiosks.ref.userEmail"),
        organization: t("kiosks.ref.organization"),
        count: t("kiosks.ref.count"),
        round: t("kiosks.ref.round"),
        functionResult: t("kiosks.ref.functionResult"),
      }),
      sources: recordSources(definition, kiosk.module, sourceTexts),
    };
  }, [definition, kiosk.module, fields, display, modules, users, functions, orgSlug, t]);
  // A saved conversion without a deal comes without the fields a deal starts with.
  const converts = definition.elements.some(
    (element) => element.kind === "action" && element.action.kind === "convert",
  );
  useEffect(() => {
    if (converts) kit.load("Deals");
  }, [converts, kit]);

  const change = (next: KioskDefinition) => {
    setMessage("");
    setDefinition(next);
  };
  const add = (kind: ElementKind) => {
    const added = addElement(
      definition,
      kind,
      {
        name: (count) => t(`kiosks.newName.${kind}`, { count }),
        button: t("automation.next"),
        branch: t("kiosks.newBranch"),
      },
      selected,
    );
    change(added.definition);
    setSelected(added.id);
  };
  const remove = (id: string) => {
    change(removeElement(definition, id));
    setSelected(null);
  };

  async function work(
    call: () => Promise<KioskResult<Kiosk>>,
    done: (saved: Kiosk) => void,
  ): Promise<boolean> {
    setBusy(true);
    setResult(null);
    setMessage("");
    const answer = await call().catch(
      (): KioskResult<Kiosk> => ({ ok: false, message: t("common.error") }),
    );
    setBusy(false);
    setResult(answer);
    if (!answer.ok) return false;
    setKiosk(answer.value);
    done(answer.value);
    return true;
  }
  const save = () =>
    work(
      () => saveKioskDraft(orgSlug, kiosk.id, kiosk.revision, input),
      () => {
        keep(input);
        setMessage(t("kiosks.draftSaved"));
      },
    );
  const publish = () =>
    work(
      () => publishKiosk(orgSlug, kiosk.id, kiosk.revision, input),
      () => {
        keep(input);
        setMessage(t("kiosks.published"));
      },
    );
  const discard = async () => {
    await work(
      () => discardKioskDraft(orgSlug, kiosk.id, kiosk.revision),
      (saved) => {
        const next = shown(saved);
        keep({ head, definition: next });
        setDefinition(next);
        setSelected(null);
      },
    );
  };
  /** The trial runs what is stored, so the drawing is stored first. */
  const test = async () => {
    if (changed && !(await save())) return setTesting(false);
    setTesting(false);
    const chosen = record as ModuleRecordReference | null;
    run.open(head.name, () =>
      startKiosk(orgSlug, {
        from: { kind: "test", kiosk: kiosk.id },
        record: kiosk.module && chosen ? { module: kiosk.module, recordId: chosen.id } : null,
        fresh: true,
      }),
    );
  };

  /** `elements.screen1.input2` as "Screen 1, Email". */
  const where = (path: string) => {
    if (path === "name") return t("kiosks.name");
    const [part, id, ...rest] = path.split(".");
    if (part === "start") return t("kiosks.start");
    if (part !== "elements" || !id) return "";
    // The form of a draft is reported by position, its content by id.
    const element =
      definition.elements.find((item) => item.id === id) ?? definition.elements[Number(id)];
    if (!element) return "";
    const [inner] = rest;
    const item =
      element.kind === "screen"
        ? element.items.find((other) => other.id === inner)
        : element.kind === "decision"
          ? element.branches.find((other) => other.id === inner)
          : undefined;
    const module =
      element.kind === "action" &&
      ("module" in element.action
        ? element.action.module
        : element.action.kind === "convert"
          ? "Deals"
          : "target" in element.action
            ? kit.sources.find(
                ({ ref }) =>
                  element.action.kind !== "webhook" &&
                  "target" in element.action &&
                  ref === element.action.target,
              )?.module
            : undefined);
    const field =
      element.kind === "action" && element.action.kind === "convert" && inner === "owner"
        ? t("automation.newOwner")
        : module
          ? kit.fieldsOf(module).find(({ apiName }) => apiName === inner)?.label
          : undefined;
    const label = item
      ? "label" in item && item.label
        ? item.label
        : "kind" in item
          ? t(`kiosks.item.${item.kind}`)
          : t("kiosks.unnamed")
      : (field ?? (element.kind === "action" && inner && inner !== "name" ? inner : ""));
    const name = element.name || t("kiosks.unnamed");
    return label ? `${name}, ${label}` : name;
  };

  const element = definition.elements.find(({ id }) => id === selected);
  const full = definition.elements.length >= KIOSK_LIMITS.elements;
  return (
    <section
      aria-label={head.name}
      className="space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      {unsaved.dialog}
      {run.dialog}
      <Link href={list}>{t("kiosks.back")}</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-semibold text-text text-xl">{head.name}</h2>
        <span className="rounded-full border border-border px-3 py-0.5 text-sm text-text-muted">
          {t(`kiosks.statuses.${kioskStatus(kiosk)}`)}
        </span>
        {kiosk.draft && kiosk.published && (
          <span className="text-sm text-text-muted">{t("kiosks.showingDraft")}</span>
        )}
        <div className="grow" />
        {kiosk.draft && kiosk.published && (
          <Button variant="secondary" isDisabled={busy} onPress={() => setDiscarding(true)}>
            {t("kiosks.discard")}
          </Button>
        )}
        <Button
          variant="secondary"
          isDisabled={busy}
          onPress={() => leaveOpenForms(() => router.push(list))}
        >
          {t("common.actions.cancel")}
        </Button>
        <Button
          variant="secondary"
          isDisabled={busy || run.busy || !definition.elements.length}
          onPress={() => setTesting(true)}
        >
          {t("kiosks.test")}
        </Button>
        <Button variant="secondary" isDisabled={busy || !changed} onPress={() => void save()}>
          {t("kiosks.saveDraft")}
        </Button>
        <Button isDisabled={busy} onPress={() => void publish()}>
          {t("kiosks.publish")}
        </Button>
      </div>
      <Problem result={result} where={where} />
      <p role="status" className="text-sm text-text">
        {message}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-text-muted">{t("kiosks.add")}</span>
        {KINDS.map((kind) => (
          <Button
            key={kind}
            variant="secondary"
            size="sm"
            isDisabled={full}
            aria-label={t(`kiosks.addKind.${kind}`)}
            onPress={() => add(kind)}
          >
            + {t(`kiosks.kind.${kind}`)}
          </Button>
        ))}
      </div>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <KioskCanvas
          definition={definition}
          selected={selected}
          onSelect={setSelected}
          onChange={change}
          onConnect={(from, outlet, to) => change(connect(definition, from, outlet, to))}
          onRemove={remove}
        />
        <aside
          aria-label={t("kiosks.panel")}
          className="w-full shrink-0 space-y-4 rounded-md border border-border p-4 lg:w-[420px] [&_fieldset]:min-w-0 [&_select]:min-w-0 [&_select]:max-w-full"
        >
          {element ? (
            <>
              <Button variant="ghost" size="sm" onPress={() => setSelected(null)}>
                ← {t("kiosks.info")}
              </Button>
              <ElementPanel
                key={element.id}
                element={element}
                kit={kit}
                isStart={definition.start === element.id}
                onChange={(next) => change(replaceElement(definition, next))}
                onStart={() => change({ ...definition, start: element.id })}
                onRemove={() => remove(element.id)}
              />
            </>
          ) : (
            <div className="space-y-5">
              <h3 className="font-semibold text-lg text-text">{t("kiosks.info")}</h3>
              <Labeled label={t("kiosks.name")}>
                <input
                  className={controlClass}
                  maxLength={KIOSK_LIMITS.name}
                  value={head.name}
                  onChange={(event) => setHead({ ...head, name: event.target.value })}
                />
              </Labeled>
              <Labeled label={t("kiosks.description")}>
                <textarea
                  className={`${controlClass} h-auto py-2`}
                  rows={3}
                  maxLength={1000}
                  value={head.description}
                  onChange={(event) => setHead({ ...head, description: event.target.value })}
                />
              </Labeled>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-md text-text">
                <dt className="text-text-muted">{t("kiosks.apiName")}</dt>
                <dd className="break-all">{kiosk.apiName}</dd>
                <dt className="text-text-muted">{t("kiosks.module")}</dt>
                <dd>
                  {kiosk.module ? display.getModulePlural(kiosk.module) : t("kiosks.noModule")}
                </dd>
              </dl>
              <PlacesPanel orgSlug={orgSlug} kiosk={kiosk} places={places} profiles={profiles} />
            </div>
          )}
        </aside>
      </div>
      <ConfirmDialog
        isOpen={testing}
        title={t("kiosks.testTitle")}
        message={t("kiosks.testText")}
        confirmLabel={t("kiosks.testStart")}
        cancelLabel={t("common.actions.cancel")}
        busy={busy}
        details={
          <div className="mb-4 space-y-3 text-left">
            <Alert variant="warning">{t("kiosks.testReal")}</Alert>
            {kiosk.module && (
              <FieldInput
                field={{
                  apiName: "kiosk_record",
                  label: t("kiosks.testRecord"),
                  dataType: "lookup",
                  lookup: { module: kiosk.module },
                  required: true,
                  readOnly: false,
                  unique: false,
                  massUpdate: false,
                  custom: true,
                  views: { view: true, create: true, edit: true, quickCreate: true },
                }}
                value={record}
                onChange={setRecord}
              />
            )}
          </div>
        }
        onOpenChange={setTesting}
        onConfirm={test}
      />
      <ConfirmDialog
        tone="danger"
        isOpen={discarding}
        title={t("kiosks.discardTitle")}
        message={t("kiosks.discardText")}
        confirmLabel={t("kiosks.discard")}
        cancelLabel={t("common.actions.cancel")}
        onOpenChange={setDiscarding}
        onConfirm={discard}
      />
    </section>
  );
}

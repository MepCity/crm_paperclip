"use client";

import {
  WIZARD_LIMITS,
  type Wizard,
  type WizardDefinition,
  type WizardInput,
  type WizardScreen,
} from "@crm/core/wizards/model";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { saveWizard } from "./actions";
import { Canvas } from "./canvas";
import { type FieldLabel, Problem, ProfileAccess } from "./controls";
import { addScreen, connect, freePlace, linkOf, removeScreen, withScreen } from "./draft";
import { ScreenEditor, SegmentInput } from "./screen-editor";
import type { WizardChoices, WizardResult } from "./types";

const SEEN = "crm-wizard-tour";
const STEPS = ["screens", "fields", "links", "save"] as const;

/** Draws a wizard; everything stays in the browser until it is saved as a whole. */
export function WizardBuilder({
  orgSlug,
  wizard: first,
  draft,
  choices,
}: {
  orgSlug: string;
  /** Null while the wizard was never saved. */
  wizard: Wizard | null;
  draft: WizardInput;
  choices: WizardChoices;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const [wizard, setWizard] = useState(first);
  const [name, setName] = useState(draft.name);
  const [profiles, setProfiles] = useState(draft.profiles);
  const [definition, setDefinition] = useState(draft.definition);
  const [selected, setSelected] = useState<string | null>(null);
  /** The screen that is open, and how it looked when it was opened. */
  const [open, setOpen] = useState<WizardScreen | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [asking, setAsking] = useState<string[] | null>(null);
  const [tour, setTour] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<WizardResult<unknown> | null>(null);
  const input: WizardInput = { ...draft, name, profiles, definition };
  const [changed, keep] = useChanged(input);
  // A generated wizard holds work that nobody has saved, although nothing was touched yet.
  const unsaved = useUnsavedChanges(changed || (!wizard && definition.screens.length > 0));
  const list = `/crm/${orgSlug}/settings/wizard`;

  useEffect(() => {
    try {
      setTour(!window.localStorage.getItem(SEEN));
    } catch {
      // Without storage the tour waits behind Help.
    }
  }, []);
  const endTour = () => {
    setTour(false);
    try {
      window.localStorage.setItem(SEEN, "1");
    } catch {
      // It will be shown again.
    }
  };

  const { module } = choices;
  const fieldLabel: FieldLabel = useCallback(
    (field) => display.getFieldLabel(module, field),
    [display, module],
  );
  const labelOf = (apiName: string) => {
    const field = choices.fields.find((one) => one.apiName === apiName);
    return field ? fieldLabel(field) : apiName;
  };
  const change = (next: WizardDefinition) => {
    setMessage("");
    setDefinition(next);
  };
  const add = (at: { x: number; y: number }, from?: string) => {
    if (definition.screens.length >= WIZARD_LIMITS.screens) return;
    const taken = new Set(definition.screens.map((screen) => screen.name));
    let number = definition.screens.length + 1;
    while (taken.has(t("wizards.screenNumber", { number }))) number++;
    const added = addScreen(
      definition,
      at,
      {
        screen: t("wizards.screenNumber", { number }),
        section: t("wizards.sectionNumber", { number: 1 }),
      },
      choices.form.mandatory,
    );
    change(from ? connect(added.definition, from, added.id, t("wizards.next")) : added.definition);
    setSelected(added.id);
  };
  const remove = (id: string) => {
    change(removeScreen(definition, id));
    setSelected(null);
  };
  async function save() {
    setBusy(true);
    setResult(null);
    setMessage("");
    const answer = await saveWizard(
      orgSlug,
      input,
      wizard ? { id: wizard.id, revision: wizard.revision } : undefined,
    ).catch((): WizardResult<Wizard> => ({ ok: false, message: t("common.error") }));
    setBusy(false);
    setResult(answer);
    if (!answer.ok) return;
    keep({ ...input, name: answer.value.name });
    setName(answer.value.name);
    setWizard(answer.value);
    setMessage(t("wizards.saved"));
    if (!wizard) {
      // Another save must change this wizard, also after the page was loaded again.
      await unsaved.settle();
      router.replace(`${list}/${answer.value.id}`);
    }
  }

  /** `screens.1.buttons.0` as "Screen 2, Next". */
  const where = (path: string) => {
    const [part, index, inner, position] = path.split(".");
    if (part === "name") return t("wizards.name");
    if (part === "layoutId") return t("wizards.layout");
    if (part === "profiles") return t("wizards.permissions");
    if (part === "module") return t("wizards.module");
    if (part !== "screens" || index === undefined) return "";
    const screen = definition.screens[Number(index)];
    const title = screen?.name || t("wizards.screenNumber", { number: Number(index) + 1 });
    if (!inner || position === undefined) return title;
    if (inner === "buttons")
      return `${title}, ${screen?.buttons[Number(position)]?.name || t("wizards.button")}`;
    if (inner === "rules")
      return `${title}, ${t("wizards.ruleNumber", { number: Number(position) + 1 })}`;
    const section = screen?.sections[Number(position)];
    const item = section?.items[Number(path.split(".")[5])];
    const what = item?.kind === "field" ? labelOf(item.field) : section?.title;
    return what ? `${title}, ${what}` : title;
  };

  const screen = definition.screens.find(({ id }) => id === selected);
  const editing = open && definition.screens.find(({ id }) => id === open.id);
  const openScreen = (id: string) => {
    setSelected(id);
    setOpen(definition.screens.find((other) => other.id === id) ?? null);
  };
  return (
    <section
      aria-label={name || t("wizards.create")}
      className="space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      {unsaved.dialog}
      <Link href={list}>{t("wizards.back")}</Link>
      <div className="flex flex-wrap items-end gap-3">
        <Labeled label={t("wizards.name")}>
          <input
            className={`${controlClass} w-72`}
            maxLength={WIZARD_LIMITS.name}
            value={name}
            onChange={(event) => {
              setMessage("");
              setName(event.target.value);
            }}
          />
        </Labeled>
        <p className="pb-2 text-md text-text-muted">
          {display.getModulePlural(module)} · {t("wizards.standardLayout")}
        </p>
        <div className="grow" />
        <Button variant="secondary" onPress={() => setTour(true)}>
          {t("wizards.help")}
        </Button>
        <Button variant="secondary" onPress={() => setAsking(profiles)}>
          {t("wizards.permissions")}
        </Button>
        <Button
          variant="secondary"
          isDisabled={busy}
          onPress={() => leaveOpenForms(() => router.push(list))}
        >
          {t("wizards.exit")}
        </Button>
        <Button
          isDisabled={busy || !definition.screens.length || (wizard !== null && !changed)}
          onPress={() => void save()}
        >
          {t("wizards.save")}
        </Button>
      </div>
      <Problem result={result} where={where} fieldLabel={labelOf} />
      <p role="status" className="text-sm text-text">
        {message}
      </p>
      {editing ? (
        <ScreenEditor
          key={editing.id}
          definition={definition}
          screen={editing}
          choices={choices}
          fieldLabel={fieldLabel}
          onChange={(next) => change(withScreen(definition, next))}
          onDiscard={() => {
            change(withScreen(definition, open));
            setOpen(null);
          }}
          onDone={() => setOpen(null)}
        />
      ) : (
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <Canvas
            definition={definition}
            selected={selected}
            onSelect={setSelected}
            onOpen={openScreen}
            onChange={change}
            onAdd={add}
            onConnect={(from, to) => change(connect(definition, from, to, t("wizards.next")))}
            onRemove={setRemoving}
          />
          <aside
            aria-label={t("wizards.panel")}
            className="w-full shrink-0 space-y-4 rounded-md border border-border p-4 lg:w-[300px]"
          >
            <Button
              className="w-full"
              onPress={() => add(freePlace(definition), selected ?? undefined)}
            >
              {t("wizards.addScreen")}
            </Button>
            {screen ? (
              <>
                <Labeled label={t("wizards.screenName")}>
                  <input
                    className={controlClass}
                    maxLength={100}
                    value={screen.name}
                    onChange={(event) =>
                      change(
                        withScreen(definition, {
                          ...screen,
                          name: event.target.value,
                          segment:
                            screen.segment === screen.name ? event.target.value : screen.segment,
                        }),
                      )
                    }
                  />
                </Labeled>
                <SegmentInput
                  screen={screen}
                  onChange={(next) => change(withScreen(definition, next))}
                />
                <Choice
                  label={t("wizards.leadsTo")}
                  value={linkOf(definition, screen) ?? ""}
                  options={[
                    { id: "", label: t("wizards.nowhere") },
                    ...definition.screens
                      .filter(({ id }) => id !== screen.id)
                      .map(({ id, name: label }) => ({ id, label })),
                  ]}
                  onChange={(to) =>
                    change(connect(definition, screen.id, to || null, t("wizards.next")))
                  }
                />
                <Button
                  variant="secondary"
                  className="w-full"
                  onPress={() => openScreen(screen.id)}
                >
                  {t("wizards.openScreen")}
                </Button>
                <Button
                  variant="secondary"
                  className="w-full"
                  isDisabled={definition.home === screen.id}
                  onPress={() => change({ ...definition, home: screen.id })}
                >
                  {t("wizards.makeHome")}
                </Button>
                <Button
                  variant="secondary"
                  className="w-full"
                  onPress={() => setRemoving(screen.id)}
                >
                  {t("wizards.removeScreen")}
                </Button>
              </>
            ) : (
              <p className="text-sm text-text-muted">{t("wizards.panelEmpty")}</p>
            )}
          </aside>
        </div>
      )}
      {removing && (
        <ConfirmDialog
          tone="danger"
          isOpen
          title={t("wizards.removeScreenTitle")}
          message={t("wizards.removeScreenText", {
            name: definition.screens.find(({ id }) => id === removing)?.name ?? "",
          })}
          confirmLabel={t("wizards.removeScreen")}
          cancelLabel={t("wizards.cancel")}
          onOpenChange={(next) => {
            if (!next) setRemoving(null);
          }}
          onConfirm={() => remove(removing)}
        />
      )}
      {asking && (
        <TopAlignedModal
          isOpen
          aria-labelledby="wizard-permissions-title"
          onOpenChange={(next) => {
            if (!next) setAsking(null);
          }}
          panelStyle={{ width: "min(560px, 95vw)" }}
        >
          <div className="space-y-5 p-8">
            <h2 id="wizard-permissions-title" className="font-semibold text-text text-xl">
              {t("wizards.permissions")}
            </h2>
            <p className="text-md text-text-muted">{t("wizards.permissionsHint")}</p>
            <ProfileAccess
              legend={t("wizards.access")}
              profiles={choices.profiles}
              value={asking}
              onChange={setAsking}
            />
            <div className="flex justify-end gap-3">
              <Button variant="secondary" onPress={() => setAsking(null)}>
                {t("wizards.cancel")}
              </Button>
              <Button
                onPress={() => {
                  setMessage("");
                  setProfiles(asking);
                  setAsking(null);
                }}
              >
                {t("wizards.apply")}
              </Button>
            </div>
          </div>
        </TopAlignedModal>
      )}
      {tour && (
        <TopAlignedModal
          isOpen
          aria-labelledby="wizard-tour-title"
          onOpenChange={(next) => {
            if (!next) endTour();
          }}
          panelStyle={{ width: "min(560px, 95vw)" }}
        >
          <div className="space-y-4 p-8">
            <h2 id="wizard-tour-title" className="font-semibold text-text text-xl">
              {t("wizards.tour")}
            </h2>
            {STEPS.map((step) => (
              <p key={step} className="text-md text-text">
                {t(`wizards.tourSteps.${step}`)}
              </p>
            ))}
            <div className="flex justify-end">
              <Button onPress={endTour}>{t("wizards.gotIt")}</Button>
            </div>
          </div>
        </TopAlignedModal>
      )}
    </section>
  );
}

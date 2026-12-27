"use client";

import type { MarkableModule } from "@crm/core/compliance";
import {
  type ComplianceInput,
  type ComplianceSettings,
  DEFAULT_MODULES,
  type HealthSettings,
} from "@crm/core/compliance/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { useUiTranslations } from "@/i18n/client-provider";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER, panelClass } from "@/modules/functions/shared";
import { saveSettings } from "./actions";
import { FieldsTab } from "./fields-tab";
import { FormTab } from "./form-tab";
import { HealthArea } from "./health-area";
import { OverviewTab } from "./overview-tab";
import { PreferencesTab } from "./preferences-tab";
import { Problem } from "./problem";
import type { Overview } from "./types";

const TABS = ["overview", "preferences", "form"] as const;
type TabId = (typeof TABS)[number];
const CARDS = ["collection", "processing", "request"] as const;
type CardId = (typeof CARDS)[number];

function ComplianceIllustration({ kind }: { kind: CardId }) {
  return (
    <svg
      viewBox="0 0 120 88"
      className="h-22 w-30 shrink-0"
      fill="none"
      aria-hidden="true"
      data-illustration={kind}
    >
      <circle cx="60" cy="44" r="36" fill="var(--color-illustration-paper)" />
      {kind === "collection" && (
        <>
          <rect
            x="32"
            y="18"
            width="42"
            height="52"
            rx="5"
            fill="var(--color-surface)"
            stroke="var(--color-illustration-line)"
            strokeWidth="2"
          />
          <path
            d="M42 32h22M42 42h18M42 52h14"
            stroke="var(--color-illustration-quiet)"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <circle cx="76" cy="54" r="14" fill="var(--color-success)" />
          <path
            d="m70 54 4 4 8-8"
            stroke="var(--color-success-text)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {kind === "processing" && (
        <>
          <rect
            x="28"
            y="24"
            width="64"
            height="40"
            rx="6"
            fill="var(--color-surface)"
            stroke="var(--color-illustration-line)"
            strokeWidth="2"
          />
          <circle
            cx="50"
            cy="44"
            r="10"
            fill="var(--color-illustration-fill)"
            stroke="var(--color-illustration-ink)"
            strokeWidth="2"
          />
          <circle cx="50" cy="44" r="3.5" fill="var(--color-primary)" />
          <path
            d="M66 37h16M66 44h12M66 51h16"
            stroke="var(--color-illustration-quiet)"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </>
      )}
      {kind === "request" && (
        <>
          <rect
            x="26"
            y="26"
            width="54"
            height="38"
            rx="5"
            fill="var(--color-surface)"
            stroke="var(--color-illustration-line)"
            strokeWidth="2"
          />
          <path
            d="m28 29 25 18 25-18"
            stroke="var(--color-illustration-ink)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="80" cy="56" r="13" fill="var(--color-primary)" />
          <path
            d="M80 51v6M80 61h.01"
            stroke="var(--color-primary-text)"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
}

interface PersonalProps {
  orgSlug: string;
  initial: ComplianceSettings;
  modules: readonly MarkableModule[];
  overview: Overview;
  users: Readonly<Record<string, string>>;
}

/** The two areas of the page, each with settings and a Save of its own. */
export function ComplianceScreen({
  health,
  healthFields,
  ...personal
}: PersonalProps & { health: HealthSettings; healthFields: readonly MarkableModule[] }) {
  const t = useUiTranslations();
  return (
    <section aria-label={t("compliance.title")} className={panelClass}>
      <Tabs>
        <TabList aria-label={t("compliance.areas.label")}>
          <Tab id="personal">{t("compliance.areas.personal")}</Tab>
          <Tab id="health">{t("compliance.areas.health")}</Tab>
        </TabList>
        {/* Both stay mounted: what was changed in one survives a look at the other. */}
        <TabPanel id="personal" shouldForceMount className="space-y-6 pt-6 data-inert:hidden">
          <PersonalArea {...personal} />
        </TabPanel>
        <TabPanel id="health" shouldForceMount className="space-y-6 pt-6 data-inert:hidden">
          <HealthArea orgSlug={personal.orgSlug} initial={health} marked={healthFields} />
        </TabPanel>
      </Tabs>
    </section>
  );
}

function PersonalArea({ orgSlug, initial, modules, overview, users }: PersonalProps) {
  const t = useUiTranslations();
  const [stored, setStored] = useState(initial);
  const [draft, setDraft] = useState<ComplianceSettings>(initial);
  const [tab, setTab] = useState<TabId>("overview");
  const [pending, setPending] = useState(false);
  const [closing, setClosing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  // Fresh numbers from the server replace what the tab loaded itself.
  const overviewKey = JSON.stringify(overview);
  const changed = JSON.stringify(draft) !== JSON.stringify(stored);
  const router = useRouter();
  const save = async (next: ComplianceSettings) => {
    const { revision, ...input } = next;
    setPending(true);
    const outcome = await saveSettings(orgSlug, input satisfies ComplianceInput, revision).catch(
      () => NO_ANSWER,
    );
    setPending(false);
    setResult(outcome);
    setSaved(outcome.ok);
    if (!outcome.ok) return;
    setStored(outcome.value);
    setDraft(outcome.value);
    // The numbers of the overview follow the settings.
    router.refresh();
  };
  const change = (next: ComplianceSettings) => {
    setDraft(next);
    setSaved(false);
  };

  if (!stored.enabled)
    return (
      <div className="space-y-6">
        <div className="space-y-3">
          <p className="max-w-3xl text-[length:var(--text-settings-body)] text-text-muted">
            {t("compliance.intro")}
          </p>
          <h2 className="text-md font-semibold text-text-strong">{t("compliance.start")}</h2>
        </div>
        <ul className="grid gap-8 pt-2 lg:grid-cols-3">
          {CARDS.map((card) => (
            <li key={card} className="flex flex-col items-center px-4 text-center">
              <ComplianceIllustration kind={card} />
              <h3 className="mt-4 text-md font-semibold text-text-strong">
                {t(`compliance.cards.${card}.title`)}
              </h3>
              <p className="mt-2 text-sm text-text-muted">{t(`compliance.cards.${card}.text`)}</p>
            </li>
          ))}
        </ul>
        <Problem result={result} />
        <div className="flex flex-col items-center gap-3 pt-4">
          <Button
            variant="primary"
            className="bg-none bg-success text-success-text data-hovered:bg-success-hover data-pressed:bg-success-pressed"
            isPending={pending}
            onPress={() =>
              void save({
                ...draft,
                enabled: true,
                modules: draft.modules.length ? draft.modules : [...DEFAULT_MODULES],
              })
            }
          >
            {t("compliance.enable")}
          </Button>
          <p className="max-w-2xl text-center text-xs text-text-muted">
            {t("compliance.notAdvice")}
          </p>
        </div>
      </div>
    );

  return (
    <>
      <Tabs selectedKey={tab} onSelectionChange={(id) => setTab(id as TabId)}>
        <TabList aria-label={t("compliance.areas.personal")}>
          {TABS.map((id) => (
            <Tab key={id} id={id}>
              {t(`compliance.tabs.${id}`)}
            </Tab>
          ))}
        </TabList>
        <TabPanel id="overview" className="space-y-6">
          <OverviewTab key={overviewKey} orgSlug={orgSlug} initial={overview} users={users} />
        </TabPanel>
        <TabPanel id="preferences" className="space-y-6">
          <h3 className="text-lg font-semibold">{t("compliance.tabs.fields")}</h3>
          <FieldsTab modules={modules} draft={draft} onChange={change} />
          <PreferencesTab draft={draft} onChange={change} onTurnOff={() => setClosing(true)} />
        </TabPanel>
        <TabPanel id="form" className="space-y-6">
          <FormTab draft={draft} onChange={change} />
        </TabPanel>
      </Tabs>
      {tab !== "overview" && (
        <div className="sticky bottom-0 space-y-3 border-t border-border bg-surface py-4">
          <Problem result={result} />
          {saved && !changed && (
            <p role="status" className="text-sm text-success">
              {t("compliance.saved")}
            </p>
          )}
          <div className="flex gap-3">
            <Button isDisabled={!changed} isPending={pending} onPress={() => void save(draft)}>
              {t("common.actions.save")}
            </Button>
            <Button
              variant="secondary"
              isDisabled={!changed || pending}
              onPress={() => {
                setDraft(stored);
                setResult(null);
              }}
            >
              {t("compliance.undo")}
            </Button>
          </div>
        </div>
      )}
      <ConfirmDialog
        isOpen={closing}
        tone="danger"
        title={t("compliance.off.title")}
        message={t("compliance.off.text")}
        confirmLabel={t("compliance.off.confirm")}
        cancelLabel={t("common.actions.cancel")}
        onOpenChange={setClosing}
        onConfirm={async () => {
          await save({ ...stored, enabled: false });
          setClosing(false);
        }}
      />
    </>
  );
}

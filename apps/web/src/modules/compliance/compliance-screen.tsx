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
      <h2 className="text-xl font-semibold text-text">{t("compliance.title")}</h2>
      <Tabs>
        <TabList aria-label={t("compliance.areas.label")}>
          <Tab id="personal">{t("compliance.areas.personal")}</Tab>
          <Tab id="health">{t("compliance.areas.health")}</Tab>
        </TabList>
        {/* Both stay mounted: what was changed in one survives a look at the other. */}
        <TabPanel id="personal" shouldForceMount className="space-y-6 data-inert:hidden">
          <PersonalArea {...personal} />
        </TabPanel>
        <TabPanel id="health" shouldForceMount className="space-y-6 data-inert:hidden">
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
      <>
        <h3 className="text-lg font-semibold">{t("compliance.start")}</h3>
        <p className="max-w-3xl text-md text-text">{t("compliance.intro")}</p>
        <ul className="grid gap-4 lg:grid-cols-3">
          {CARDS.map((card) => (
            <li key={card} className="rounded-md border border-border p-5">
              <h3 className="font-semibold text-text">{t(`compliance.cards.${card}.title`)}</h3>
              <p className="mt-2 text-sm text-text-muted">{t(`compliance.cards.${card}.text`)}</p>
            </li>
          ))}
        </ul>
        <p className="max-w-3xl text-sm text-text-muted">{t("compliance.notAdvice")}</p>
        <Problem result={result} />
        <Button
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
      </>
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

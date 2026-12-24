"use client";

import type { FieldDefinition } from "@crm/core/records";
import {
  ABM_LIMITS,
  type AbmChoices,
  type AbmInput,
  type AbmSettings,
  ENGAGEMENT_CHANNELS,
  isCalculating,
  STANDARD_POINTS,
  TECHNIQUES,
  type Technique,
} from "@crm/core/records/abm";
import { isScorable } from "@crm/core/records/scoring";
import { SEGMENTATION_LIMITS } from "@crm/core/records/segmentation";
import { useRouter } from "next/navigation";
import { type ReactNode, useState, useTransition } from "react";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { CriteriaRows, withRow } from "@/modules/automation-rules/condition-editor";
import { Choice, controlClass, WholeNumber } from "@/modules/automation-rules/controls";
import {
  type ConditionDraft,
  conditionCriteria,
  conditionDraft,
  newKey,
} from "@/modules/automation-rules/draft";
import type { Named } from "@/modules/automation-rules/types";
import { Problems } from "@/modules/scoring-rules/problems";
import {
  type Bounds,
  BoundsTable,
  boundsFor,
  LabelRanges,
  rescaled,
  useStandardLabels,
} from "@/modules/segmentation/score-parts";
import { type AbmResult, saveAbmSettings, switchOffAbm } from "./actions";
import { panel, useFigures, useProgress } from "./parts";

type Rfm = NonNullable<AbmInput["rfm"]>;
type Engagement = NonNullable<AbmInput["engagement"]>;
type Mapping = AbmInput["mapping"];
type FirmLabel = { id: string; name: string; condition: ConditionDraft };

const NO_ROWS: ConditionDraft = { all: false, rows: [], pattern: "" };
const NONE = "";
const NO_BOUNDS = { recency: [], frequency: [], monetary: [] };
const emptyFirm = (): FirmLabel => ({ id: newKey(), name: "", condition: withRow(NO_ROWS) });
/** An empty box or a word is no number; the server says what it expects. */
const given = (value: number | null) => (value === null || Number.isNaN(value) ? -1 : value);
const typed = (value: number) => (value < 0 ? null : value);

/** The first fitting modules and fields, the usual ones before others. */
function mappingFor(choices: AbmChoices, module?: string, dealModule?: string): Mapping {
  const account =
    choices.accounts.find((item) => item.module === (module ?? "Accounts")) ?? choices.accounts[0];
  const deals =
    account?.deals.find((item) => item.module === (dealModule ?? "Deals")) ?? account?.deals[0];
  const contacts = account?.contacts[0];
  const usual = (names: readonly string[] = [], ...wanted: string[]) =>
    wanted.find((name) => names.includes(name));
  return {
    accounts: {
      module: account?.module ?? "",
      industry: usual(account?.texts, "Industry") ?? null,
      location: usual(account?.texts, "Billing_Country") ?? null,
    },
    contacts: contacts ? { module: contacts.module, link: contacts.links[0] ?? "" } : null,
    deals: {
      module: deals?.module ?? "",
      link: deals?.links[0] ?? "",
      date: usual(deals?.dates, "Closing_Date") ?? deals?.dates[0] ?? "",
      amount: usual(deals?.amounts, "Amount", "Grand_Total") ?? deals?.amounts[0] ?? "",
    },
    products: deals?.products[0] ?? null,
  };
}

function TechniquePanel({
  technique,
  isOn,
  onChange,
  children,
}: {
  technique: Technique;
  isOn: boolean;
  onChange(isOn: boolean): void;
  children: ReactNode;
}) {
  const t = useUiTranslations();
  const title = t(`abm.${technique}Section`);
  return (
    <section aria-label={title} className={panel}>
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-sm text-text-muted">{t(`abm.techniqueText.${technique}`)}</p>
      <label className="flex items-center gap-2 text-md">
        <input
          type="checkbox"
          checked={isOn}
          onChange={(event) => onChange(event.target.checked)}
        />
        {t("abm.use", { technique: t(`abm.technique.${technique}`) })}
      </label>
      {isOn && children}
    </section>
  );
}

export function AbmSetupScreen({
  orgSlug,
  settings,
  choices,
  fields,
  users,
}: {
  orgSlug: string;
  settings: AbmSettings | null;
  choices: AbmChoices;
  fields: Readonly<Record<string, readonly FieldDefinition[]>>;
  users: readonly Named[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const { number } = useFigures();
  const standard = useStandardLabels();
  const base = `/crm/${orgSlug}/abm`;
  const [mapping, setMapping] = useState(() => settings?.mapping ?? mappingFor(choices));
  const [mode, setMode] = useState<AbmInput["entry"]["mode"]>(settings?.entry.mode ?? "all");
  const [entry, setEntry] = useState(() =>
    settings?.entry.criteria ? conditionDraft(settings.entry.criteria) : withRow(NO_ROWS),
  );
  const [isOn, setIsOn] = useState<Record<Technique, boolean>>({
    rfm: settings ? settings.rfm !== null : true,
    firmographics: settings ? settings.firmographics !== null : false,
    engagement: settings ? settings.engagement !== null : true,
  });
  const [rfm, setRfm] = useState<Rfm>(
    () =>
      settings?.rfm ?? {
        ...{ maxScore: 5, method: "automatic", bounds: NO_BOUNDS },
        labels: standard(5),
      },
  );
  const [bounds, setBounds] = useState<Bounds>(() => boundsFor(rfm.maxScore, rfm.bounds));
  const [firms, setFirms] = useState<FirmLabel[]>(
    () =>
      settings?.firmographics?.labels.map(({ id, name, criteria }) => ({
        ...{ id, name },
        condition: conditionDraft(criteria),
      })) ?? [emptyFirm(), emptyFirm()],
  );
  const [engagement, setEngagement] = useState<Engagement>(
    () =>
      settings?.engagement ?? {
        days: 90,
        points: { ...STANDARD_POINTS },
        labels: ([80, 60, 40, 20, 0] as const).map((from) => ({
          id: newKey(),
          name: t(`abm.standard.${from}`),
          from,
        })),
      },
  );
  const [result, setResult] = useState<AbmResult | null>(null);
  const [asked, setAsked] = useState(false);
  const [calling, setCalling] = useState(false);
  const [refreshing, refresh] = useTransition();
  const busy = calling || refreshing;
  const values = [mapping, mode, entry, isOn, rfm, bounds, firms, engagement];
  const [changed, keep] = useChanged(values);
  const unsaved = useUnsavedChanges(changed);
  useProgress(isCalculating(settings));

  const { accounts, contacts, deals, products } = mapping;
  const account = choices.accounts.find(({ module }) => module === accounts.module);
  const source = account?.deals.find(({ module }) => module === deals.module);
  const accountFields = (fields[accounts.module] ?? []).filter(isScorable);
  const labelOf = (module: string, name: string) => {
    const field = fields[module]?.find(({ apiName }) => apiName === name);
    return field ? display.getFieldLabel(module, field) : name;
  };
  const fieldOptions = (module: string, names: readonly string[] = []) =>
    names.map((id) => ({ id, label: labelOf(module, id) }));
  const none = { id: NONE, label: t("abm.none") };
  const moduleOptions = (names: readonly { module: string }[] = []) =>
    names.map(({ module }) => ({ id: module, label: display.getModulePlural(module) }));
  const setModule = (module: string, dealModule?: string) => {
    const next = mappingFor(choices, module, dealModule);
    setMapping(module === accounts.module ? { ...next, accounts, contacts } : next);
    if (module === accounts.module) return;
    // Conditions name fields of the module that was left.
    setEntry(withRow(NO_ROWS));
    setFirms(firms.map((label) => ({ ...label, condition: withRow(NO_ROWS) })));
  };
  const productKey = (item: Mapping["products"]) =>
    item ? `${item.module} ${item.link ?? ""}` : NONE;

  async function run(work: Promise<AbmResult>, after?: () => void) {
    setCalling(true);
    setResult(null);
    const outcome = await work.catch(
      (): AbmResult => ({ status: "error", message: t("common.error") }),
    );
    setCalling(false);
    setResult(outcome);
    if (outcome.status === "success") after?.();
  }
  const save = () =>
    run(
      saveAbmSettings(
        orgSlug,
        {
          mapping,
          entry: { mode, criteria: mode === "criteria" ? conditionCriteria(entry) : null },
          rfm: isOn.rfm ? { ...rfm, bounds: rfm.method === "manual" ? bounds : NO_BOUNDS } : null,
          firmographics: isOn.firmographics
            ? {
                labels: firms.map(({ id, name, condition }) => ({
                  ...{ id, name },
                  criteria: conditionCriteria(condition),
                })),
              }
            : null,
          engagement: isOn.engagement ? engagement : null,
        } as AbmInput,
        settings?.revision ?? null,
      ),
      async () => {
        keep(values);
        if (settings) refresh(() => router.refresh());
        else {
          await unsaved.settle();
          router.push(base);
          router.refresh();
        }
      },
    );
  const place = (path: string) =>
    (["mapping", "entry", "techniques", ...TECHNIQUES] as const).flatMap((name) =>
      name === path ? [t(`abm.place.${name}`)] : [],
    )[0];

  return (
    <div className="space-y-4 p-4">
      {unsaved.dialog}
      <header className={panel}>
        <Link href={base}>{t("abm.back")}</Link>
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-64 grow text-md text-text-muted">{t("abm.setupIntro")}</p>
          {settings?.active && (
            <Button variant="secondary" isDisabled={busy} onPress={() => setAsked(true)}>
              {t("abm.switchOff")}
            </Button>
          )}
          <Button
            variant="secondary"
            isDisabled={busy}
            onPress={() => leaveOpenForms(() => router.push(base))}
          >
            {t("abm.cancel")}
          </Button>
          <Button isDisabled={busy || !choices.accounts.length} onPress={() => void save()}>
            {t(busy ? "abm.saving" : "abm.save")}
          </Button>
        </div>
        {settings && !settings.active && <p className="text-sm">{t("abm.off")}</p>}
        <Problems state={result} place={place} />
        {result?.status === "success" && settings?.active && (
          <p role="status" className="text-sm">
            {t("abm.saved")}
          </p>
        )}
        {!choices.accounts.length && <p>{t("abm.unavailable")}</p>}
      </header>

      <section aria-label={t("abm.mapping")} className={panel}>
        <h2 className="text-lg font-semibold">{t("abm.mapping")}</h2>
        <div className="grid gap-4 sm:grid-cols-4">
          <Choice
            label={t("abm.accountModule")}
            value={accounts.module}
            options={moduleOptions(choices.accounts)}
            onChange={(module) => setModule(module)}
          />
          {(["industry", "location"] as const).map((name) => (
            <Choice
              key={name}
              label={t(`abm.${name}`)}
              value={accounts[name] ?? NONE}
              options={[none, ...fieldOptions(accounts.module, account?.texts)]}
              onChange={(value) =>
                setMapping({ ...mapping, accounts: { ...accounts, [name]: value || null } })
              }
            />
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-4">
          <Choice
            label={t("abm.contactModule")}
            value={contacts?.module ?? NONE}
            options={[none, ...moduleOptions(account?.contacts)]}
            onChange={(module) => {
              const found = account?.contacts.find((item) => item.module === module);
              setMapping({
                ...mapping,
                contacts: found ? { module, link: found.links[0] ?? "" } : null,
              });
            }}
          />
          {contacts && (
            <Choice
              label={t("abm.linkField")}
              value={contacts.link}
              options={fieldOptions(
                contacts.module,
                account?.contacts.find(({ module }) => module === contacts.module)?.links,
              )}
              onChange={(link) => setMapping({ ...mapping, contacts: { ...contacts, link } })}
            />
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-4">
          <Choice
            label={t("abm.dealModule")}
            value={deals.module}
            options={moduleOptions(account?.deals)}
            onChange={(module) => setModule(accounts.module, module)}
          />
          {(
            [
              ["link", "linkField", source?.links],
              ["date", "dateField", source?.dates],
              ["amount", "amountField", source?.amounts],
            ] as const
          ).map(([name, label, names]) => (
            <Choice
              key={name}
              label={t(`abm.${label}`)}
              value={deals[name]}
              options={fieldOptions(deals.module, names)}
              onChange={(value) => setMapping({ ...mapping, deals: { ...deals, [name]: value } })}
            />
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-4">
          <Choice
            label={t("abm.productModule")}
            value={productKey(products)}
            options={[
              none,
              ...(source?.products ?? []).map((item) => ({
                id: productKey(item),
                label: item.link
                  ? t("abm.productLink", {
                      module: display.getModulePlural(item.module),
                      field: labelOf(deals.module, item.link),
                    })
                  : t("abm.productList", { module: display.getModulePlural(item.module) }),
              })),
            ]}
            onChange={(key) =>
              setMapping({
                ...mapping,
                products: source?.products.find((item) => productKey(item) === key) ?? null,
              })
            }
          />
        </div>
      </section>

      <section aria-label={t("abm.entry")} className={panel}>
        <h2 className="text-lg font-semibold">{t("abm.entry")}</h2>
        {(["all", "top", "criteria"] as const).map((id) => (
          <label key={id} className="flex items-center gap-2 text-md">
            <input
              type="radio"
              name="abm-entry"
              checked={mode === id}
              onChange={() => setMode(id)}
            />
            {t(`abm.entryMode.${id}`, { max: number(ABM_LIMITS.top) })}
          </label>
        ))}
        {mode === "criteria" && (
          <CriteriaRows
            choices={{ module: accounts.module, fields: accountFields, users }}
            draft={entry}
            onChange={setEntry}
          />
        )}
        {mode !== "all" && <p className="text-sm text-text-muted">{t("abm.entryHint")}</p>}
      </section>

      <p className="text-sm text-text-muted">{t("abm.renameHint")}</p>

      <TechniquePanel
        technique="rfm"
        isOn={isOn.rfm}
        onChange={(on) => setIsOn({ ...isOn, rfm: on })}
      >
        <div className="flex flex-wrap gap-4">
          <Choice
            label={t("segmentation.scale")}
            value={String(rfm.maxScore)}
            options={[2, 3, 4, 5].map((max) => ({
              id: String(max),
              label: t("segmentation.scaleOption", { max }),
            }))}
            onChange={(max) => {
              const maxScore = Number(max);
              setRfm({
                ...rfm,
                maxScore,
                labels: rescaled(rfm.labels, maxScore, standard(maxScore)),
              });
              setBounds(boundsFor(maxScore, bounds));
            }}
          />
          <Choice
            label={t("segmentation.method")}
            value={rfm.method}
            options={(["automatic", "manual"] as const).map((id) => ({
              id,
              label: t(`segmentation.${id}`),
            }))}
            onChange={(method) => setRfm({ ...rfm, method })}
          />
        </div>
        <p className="text-sm text-text-muted">
          {rfm.method === "automatic"
            ? t("segmentation.automaticHint", { max: rfm.maxScore })
            : t("segmentation.manualHint")}
        </p>
        {rfm.method === "manual" && (
          <BoundsTable maxScore={rfm.maxScore} bounds={bounds} onChange={setBounds} />
        )}
        <h3 className="font-semibold">{t("abm.labels")}</h3>
        <p className="text-sm text-text-muted">{t("abm.rfmLabelsHint")}</p>
        <LabelRanges
          words="abm"
          labels={rfm.labels}
          maxScore={rfm.maxScore}
          max={SEGMENTATION_LIMITS.labels}
          onChange={(labels) => setRfm({ ...rfm, labels })}
        />
      </TechniquePanel>

      <TechniquePanel
        technique="firmographics"
        isOn={isOn.firmographics}
        onChange={(on) => setIsOn({ ...isOn, firmographics: on })}
      >
        <p className="text-sm text-text-muted">
          {t("abm.firmLabelsHint", ABM_LIMITS.firmographics)}
        </p>
        {firms.map((label, index) => {
          const update = (patch: Partial<FirmLabel>) =>
            setFirms(firms.map((item) => (item.id === label.id ? { ...item, ...patch } : item)));
          return (
            <fieldset key={label.id} className="space-y-3 rounded-md border border-border p-4">
              <legend className="sr-only">{t("abm.conditionsOf", { number: index + 1 })}</legend>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  className={`${controlClass} w-64`}
                  aria-label={t("abm.labelName", { number: index + 1 })}
                  placeholder={t("abm.labelName", { number: index + 1 })}
                  maxLength={50}
                  value={label.name}
                  onChange={(event) => update({ name: event.target.value })}
                />
                {firms.length > ABM_LIMITS.firmographics.min && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("abm.removeLabel", { name: label.name })}
                    onPress={() => setFirms(firms.filter(({ id }) => id !== label.id))}
                  >
                    {t("criteria.remove")}
                  </Button>
                )}
              </div>
              <CriteriaRows
                choices={{ module: accounts.module, fields: accountFields, users }}
                draft={label.condition}
                onChange={(condition) => update({ condition })}
              />
            </fieldset>
          );
        })}
        <Button
          variant="secondary"
          isDisabled={firms.length >= ABM_LIMITS.firmographics.max}
          onPress={() => setFirms([...firms, emptyFirm()])}
        >
          {t("abm.addLabel")}
        </Button>
      </TechniquePanel>

      <TechniquePanel
        technique="engagement"
        isOn={isOn.engagement}
        onChange={(on) => setIsOn({ ...isOn, engagement: on })}
      >
        <WholeNumber
          label={t("abm.days")}
          min={1}
          value={typed(engagement.days)}
          onChange={(days) => setEngagement({ ...engagement, days: given(days) })}
        />
        <h3 className="font-semibold">{t("abm.points")}</h3>
        <p className="text-sm text-text-muted">{t("abm.pointsHint")}</p>
        <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {ENGAGEMENT_CHANNELS.map((channel) => (
            <WholeNumber
              key={channel}
              label={t(`abm.channel.${channel}`)}
              min={0}
              value={typed(engagement.points[channel])}
              onChange={(value) =>
                setEngagement({
                  ...engagement,
                  points: { ...engagement.points, [channel]: given(value) },
                })
              }
            />
          ))}
        </div>
        <h3 className="font-semibold">{t("abm.labels")}</h3>
        <p className="text-sm text-text-muted">
          {t("abm.engagementLabelsHint", ABM_LIMITS.engagement)}
        </p>
        <ul className="space-y-2">
          {engagement.labels.map((label, index) => {
            const update = (patch: Partial<typeof label>) =>
              setEngagement({
                ...engagement,
                labels: engagement.labels.map((item) =>
                  item.id === label.id ? { ...item, ...patch } : item,
                ),
              });
            return (
              <li key={label.id} className="flex flex-wrap items-center gap-3">
                <input
                  className={`${controlClass} w-64`}
                  aria-label={t("abm.labelName", { number: index + 1 })}
                  maxLength={50}
                  value={label.name}
                  onChange={(event) => update({ name: event.target.value })}
                />
                <span className="text-sm text-text-muted">{t("abm.from")}</span>
                <WholeNumber
                  hideLabel
                  label={t("abm.fromOf", { number: index + 1 })}
                  min={0}
                  value={typed(label.from)}
                  onChange={(from) => update({ from: given(from) })}
                />
                {engagement.labels.length > ABM_LIMITS.engagement.min && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("abm.removeLabel", { name: label.name })}
                    onPress={() =>
                      setEngagement({
                        ...engagement,
                        labels: engagement.labels.filter(({ id }) => id !== label.id),
                      })
                    }
                  >
                    {t("criteria.remove")}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
        <Button
          variant="secondary"
          isDisabled={engagement.labels.length >= ABM_LIMITS.engagement.max}
          onPress={() =>
            setEngagement({
              ...engagement,
              labels: [...engagement.labels, { id: newKey(), name: "", from: -1 }],
            })
          }
        >
          {t("abm.addLabel")}
        </Button>
      </TechniquePanel>
      {asked && (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={t("abm.switchOff")}
          message={t("abm.switchOffText")}
          confirmLabel={t("abm.switchOff")}
          cancelLabel={t("abm.cancel")}
          onOpenChange={(open) => !open && setAsked(false)}
          onConfirm={() => {
            setAsked(false);
            void run(switchOffAbm(orgSlug), () => refresh(() => router.refresh()));
          }}
        />
      )}
    </div>
  );
}

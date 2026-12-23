"use client";

import {
  byPeriod,
  type Channel,
  SLIDE_KINDS,
  type SlideInput,
  type SlideKind,
  TARGET_UNITS,
} from "@crm/core/motivator/model";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { MultiSelect } from "@/components/ui/multi-select";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { Choice, WholeNumber } from "@/modules/automation-rules/controls";
import { saveChannel } from "./actions";
import type { DialogProps } from "./dialogs";
import { FormDialog } from "./form-dialog";

type Draft = Omit<SlideInput, "seconds"> & { key: number; seconds: number | null };

/** A channel: what a big screen shows in turn, for how long, and who may open it. */
export function ChannelDialog({
  orgSlug,
  channel,
  setup,
  onClose,
  onSaved,
}: DialogProps & { channel: Channel | null }) {
  const t = useUiTranslations();
  const sources: Record<SlideKind, readonly { id: string; name: string }[]> = {
    kpi: setup.kpis,
    leaderboard: setup.kpis,
    target: setup.goals,
    game: setup.plans,
  };
  const slide = (kind: SlideKind, key: number, before?: Draft): Draft => ({
    kind,
    key,
    // The same KPI stays chosen when a number becomes a leaderboard.
    id: sources[kind].some((one) => one.id === before?.id)
      ? (before?.id ?? "")
      : (sources[kind][0]?.id ?? ""),
    unit: byPeriod(kind) ? (before?.unit ?? "month") : null,
    seconds: before ? before.seconds : 15,
  });
  const [draft, setDraft] = useState(() => ({
    name: channel?.name ?? "",
    slides: channel?.slides.map((one, key): Draft => ({ ...one, key })) ?? [slide("kpi", 0)],
    everyone: channel?.everyone ?? false,
    viewers: channel?.viewers ?? [],
  }));
  const update = (changes: Partial<typeof draft>) => setDraft({ ...draft, ...changes });
  const change = (key: number, next: Draft) =>
    update({ slides: draft.slides.map((one) => (one.key === key ? next : one)) });
  const moveUp = (index: number) => {
    const slides = [...draft.slides];
    slides.splice(index - 1, 0, ...slides.splice(index, 1));
    update({ slides });
  };
  return (
    <FormDialog
      title={t(channel ? "motivator.channel.edit" : "motivator.channel.new")}
      places={{
        name: t("motivator.form.name"),
        slides: t("motivator.channel.slides"),
        viewers: t("motivator.channel.viewers"),
      }}
      onClose={onClose}
      onSaved={onSaved}
      onSave={() =>
        saveChannel(orgSlug, channel?.id ?? null, {
          ...draft,
          slides: draft.slides.map(({ key: _key, seconds, ...one }) => ({
            ...one,
            seconds: seconds ?? 0,
          })),
        })
      }
    >
      <TextField
        label={t("motivator.form.name")}
        isRequired
        maxLength={100}
        value={draft.name}
        onChange={(name) => update({ name })}
      />
      <fieldset className="space-y-4">
        <legend className="font-semibold text-text">{t("motivator.channel.slides")}</legend>
        {draft.slides.map((one, index) => {
          const number = index + 1;
          const options = sources[one.kind].map(({ id, name }) => ({ id, label: name }));
          return (
            <fieldset key={one.key} className="flex flex-wrap items-end gap-3">
              <legend className="sr-only">{t("motivator.channel.slide", { number })}</legend>
              <Choice
                label={t("motivator.channel.kind", { number })}
                value={one.kind}
                options={SLIDE_KINDS.map((id) => ({ id, label: t(`motivator.slides.${id}`) }))}
                onChange={(kind) => change(one.key, slide(kind, one.key, one))}
              />
              <Choice
                label={t("motivator.channel.source", { number })}
                value={one.id}
                options={
                  options.some(({ id }) => id === one.id)
                    ? options
                    : [{ id: one.id, label: t("motivator.form.choose") }, ...options]
                }
                onChange={(id) => change(one.key, { ...one, id })}
              />
              {one.unit && (
                <Choice
                  label={t("motivator.channel.unit", { number })}
                  value={one.unit}
                  options={TARGET_UNITS.map((id) => ({ id, label: t(`motivator.units.${id}`) }))}
                  onChange={(unit) => change(one.key, { ...one, unit })}
                />
              )}
              <WholeNumber
                label={t("motivator.channel.seconds", { number })}
                value={one.seconds}
                onChange={(seconds) => change(one.key, { ...one, seconds })}
              />
              {index > 0 && (
                <Button
                  variant="ghost"
                  size="compact"
                  aria-label={t("motivator.channel.upOf", { number })}
                  onPress={() => moveUp(index)}
                >
                  {t("motivator.channel.up")}
                </Button>
              )}
              {draft.slides.length > 1 && (
                <Button
                  variant="ghost"
                  size="compact"
                  aria-label={t("motivator.channel.removeOf", { number })}
                  onPress={() =>
                    update({ slides: draft.slides.filter(({ key }) => key !== one.key) })
                  }
                >
                  {t("motivator.channel.remove")}
                </Button>
              )}
            </fieldset>
          );
        })}
        <Button
          variant="secondary"
          onPress={() =>
            update({
              slides: [
                ...draft.slides,
                slide("kpi", Math.max(...draft.slides.map(({ key }) => key)) + 1),
              ],
            })
          }
        >
          {t("motivator.channel.add")}
        </Button>
      </fieldset>
      <Checkbox
        label={t("motivator.channel.everyone")}
        isSelected={draft.everyone}
        onChange={(everyone) => update({ everyone })}
      />
      {!draft.everyone && (
        <MultiSelect
          variant="users"
          showLabel
          label={t("motivator.channel.viewers")}
          placeholder={t("motivator.form.nobody")}
          options={setup.people.map(({ id, name }) => ({ id, label: name }))}
          value={draft.viewers}
          onChange={(viewers) => update({ viewers })}
        />
      )}
      <p className="text-sm text-text-muted">{t("motivator.channel.sharing")}</p>
    </FormDialog>
  );
}

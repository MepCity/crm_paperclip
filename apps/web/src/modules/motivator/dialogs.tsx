"use client";

import type { MotivatorSetup } from "@crm/core/motivator";
import {
  BADGES,
  type Game,
  type GameInput,
  MOTIVATOR_LIMITS,
  REPEAT_UNITS,
  type RepeatUnit,
  TARGET_UNITS,
  type Target,
  type Team,
} from "@crm/core/motivator/model";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { MultiSelect } from "@/components/ui/multi-select";
import { RadioGroup } from "@/components/ui/radio-group";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { Choice, controlClass, Labeled, WholeNumber } from "@/modules/automation-rules/controls";
import { saveGame, saveTarget, saveTeam } from "./actions";
import { FormDialog } from "./form-dialog";
import { Amount } from "./number-input";

export interface DialogProps {
  orgSlug: string;
  setup: MotivatorSetup;
  onClose: () => void;
  onSaved: (setup: MotivatorSetup) => void;
}
const optionsOf = (rows: readonly { id: string; name: string }[]) =>
  rows.map(({ id, name }) => ({ id, label: name }));

export function TargetDialog({
  orgSlug,
  target,
  setup,
  onClose,
  onSaved,
}: DialogProps & { target: Target | null }) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState(() => ({
    name: target?.name ?? "",
    kpiId: target?.kpiId ?? setup.kpis[0]?.id ?? "",
    unit: target?.unit ?? ("month" as const),
    badge: target?.badge ?? ("star" as const),
    entries: (target?.entries ?? [{ node: "company", amount: null }]).map((entry, key) => ({
      ...entry,
      amount: entry.amount as number | null,
      key,
    })),
  }));
  const update = (changes: Partial<typeof draft>) => setDraft({ ...draft, ...changes });
  const nodes = [
    { id: "company", label: t("motivator.company") },
    ...(["role", "team", "user"] as const).flatMap((kind) =>
      ({ role: setup.roles, team: setup.teams, user: setup.people })[kind].map(({ id, name }) => ({
        id: `${kind}:${id}`,
        label: `${t(`motivator.nodes.${kind}`)}: ${name}`,
      })),
    ),
  ];
  const change = (key: number, changes: { node?: string; amount?: number | null }) =>
    update({
      entries: draft.entries.map((entry) => (entry.key === key ? { ...entry, ...changes } : entry)),
    });
  return (
    <FormDialog
      title={t(target ? "motivator.target.edit" : "motivator.target.new")}
      places={{
        name: t("motivator.form.name"),
        kpiId: t("motivator.target.kpi"),
        entries: t("motivator.target.entries"),
      }}
      onClose={onClose}
      onSaved={onSaved}
      onSave={() =>
        saveTarget(orgSlug, target?.id ?? null, {
          ...draft,
          entries: draft.entries.map(({ node, amount }) => ({ node, amount: amount ?? 0 })),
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
      <div className="grid gap-4 sm:grid-cols-3">
        <Choice
          label={t("motivator.target.kpi")}
          value={draft.kpiId}
          options={optionsOf(setup.kpis)}
          onChange={(kpiId) => update({ kpiId })}
        />
        <Choice
          label={t("motivator.target.unit")}
          value={draft.unit}
          options={TARGET_UNITS.map((id) => ({ id, label: t(`motivator.units.${id}`) }))}
          onChange={(unit) => update({ unit })}
        />
        <Choice
          label={t("motivator.target.badge")}
          value={draft.badge}
          options={BADGES.map((id) => ({ id, label: t(`motivator.badges.${id}`) }))}
          onChange={(badge) => update({ badge })}
        />
      </div>
      <fieldset className="space-y-3">
        <legend className="font-semibold text-text">{t("motivator.target.entries")}</legend>
        <p className="text-sm text-text-muted">{t("motivator.target.roleHelp")}</p>
        {draft.entries.map((entry, index) => (
          <div key={entry.key} className="flex flex-wrap items-end gap-3">
            <Choice
              label={t("motivator.target.node", { number: index + 1 })}
              value={entry.node}
              options={
                nodes.some((node) => node.id === entry.node)
                  ? nodes
                  : [{ id: entry.node, label: t("motivator.form.choose") }, ...nodes]
              }
              onChange={(node) => change(entry.key, { node })}
            />
            <Amount
              label={t("motivator.target.amount", { number: index + 1 })}
              value={entry.amount}
              onChange={(amount) => change(entry.key, { amount })}
            />
            {draft.entries.length > 1 && (
              <Button
                variant="ghost"
                size="compact"
                aria-label={t("motivator.target.remove", { number: index + 1 })}
                onPress={() =>
                  update({ entries: draft.entries.filter((one) => one.key !== entry.key) })
                }
              >
                {t("motivator.form.delete")}
              </Button>
            )}
          </div>
        ))}
        {draft.entries.length < MOTIVATOR_LIMITS.entries && (
          <Button
            variant="secondary"
            onPress={() =>
              update({
                entries: [
                  ...draft.entries,
                  {
                    node: "",
                    amount: null,
                    key: Math.max(...draft.entries.map((entry) => entry.key)) + 1,
                  },
                ],
              })
            }
          >
            {t("motivator.target.add")}
          </Button>
        )}
      </fieldset>
    </FormDialog>
  );
}

export function TeamDialog({
  orgSlug,
  team,
  setup,
  onClose,
  onSaved,
}: DialogProps & { team: Team | null }) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState({
    name: team?.name ?? "",
    leadId: team?.leadId ?? "",
    members: team?.members ?? [],
  });
  const update = (changes: Partial<typeof draft>) => setDraft({ ...draft, ...changes });
  return (
    <FormDialog
      title={t(team ? "motivator.team.edit" : "motivator.team.new")}
      places={{
        name: t("motivator.form.name"),
        leadId: t("motivator.team.lead"),
        members: t("motivator.team.members"),
      }}
      onClose={onClose}
      onSaved={onSaved}
      onSave={() => saveTeam(orgSlug, team?.id ?? null, { ...draft, leadId: draft.leadId || null })}
    >
      <TextField
        label={t("motivator.form.name")}
        isRequired
        maxLength={100}
        value={draft.name}
        onChange={(name) => update({ name })}
      />
      <MultiSelect
        variant="users"
        showLabel
        label={t("motivator.team.members")}
        placeholder={t("motivator.form.nobody")}
        options={optionsOf(setup.people)}
        value={draft.members}
        onChange={(members) => update({ members })}
      />
      <Choice
        label={t("motivator.team.lead")}
        value={draft.leadId}
        options={[{ id: "", label: t("motivator.team.noLead") }, ...optionsOf(setup.people)]}
        onChange={(leadId) => update({ leadId })}
      />
      <p className="text-sm text-text-muted">{t("motivator.team.leadHelp")}</p>
    </FormDialog>
  );
}

export function GameDialog({
  orgSlug,
  game,
  setup,
  onClose,
  onSaved,
}: DialogProps & { game: Game | null }) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState(() => ({
    name: game?.name ?? "",
    description: game?.description ?? "",
    kind: game?.kind ?? ("users" as GameInput["kind"]),
    kpis: game?.kpis ?? [],
    participants: game?.participants ?? [],
    viewers: game?.viewers ?? [],
    from: game?.from ?? setup.today,
    to: game?.to ?? setup.today,
    unit: (game?.repeat?.unit ?? "once") as RepeatUnit | "once",
    rounds: (game?.repeat?.rounds ?? 4) as number | null,
  }));
  const update = (changes: Partial<typeof draft>) => setDraft({ ...draft, ...changes });
  const { unit, rounds, ...input } = draft;
  const day = (label: string, key: "from" | "to") => (
    <Labeled label={label}>
      <input
        type="date"
        className={controlClass}
        min={key === "from" ? setup.today : draft.from}
        value={draft[key]}
        onChange={(event) => update({ [key]: event.target.value })}
      />
    </Labeled>
  );
  const players = t(`motivator.game.${draft.kind === "teams" ? "playerTeams" : "players"}`);
  return (
    <FormDialog
      title={t(game ? "motivator.game.edit" : "motivator.game.new")}
      places={{
        name: t("motivator.form.name"),
        description: t("motivator.game.description"),
        kpis: t("motivator.game.kpis"),
        participants: players,
        viewers: t("motivator.game.viewers"),
        from: t("motivator.game.from"),
        to: t("motivator.game.to"),
        repeat: t("motivator.game.repeat"),
      }}
      onClose={onClose}
      onSaved={onSaved}
      onSave={() =>
        saveGame(orgSlug, game?.id ?? null, {
          ...input,
          repeat: unit === "once" ? null : { unit, rounds: rounds ?? 0 },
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
      <TextField
        label={t("motivator.game.description")}
        maxLength={500}
        value={draft.description}
        onChange={(description) => update({ description })}
      />
      <MultiSelect
        showLabel
        label={t("motivator.game.kpis")}
        placeholder={t("motivator.form.nobody")}
        options={optionsOf(setup.kpis)}
        value={draft.kpis}
        onChange={(kpis) => update({ kpis })}
      />
      <RadioGroup
        label={t("motivator.game.kind")}
        value={draft.kind}
        onChange={(kind) => update({ kind: kind as GameInput["kind"], participants: [] })}
        options={[
          { value: "users", label: t("motivator.game.users") },
          { value: "teams", label: t("motivator.game.teams") },
        ]}
      />
      <MultiSelect
        key={draft.kind}
        variant={draft.kind === "users" ? "users" : "choices"}
        showLabel
        label={players}
        placeholder={t("motivator.form.nobody")}
        options={optionsOf(draft.kind === "teams" ? setup.teams : setup.people)}
        value={draft.participants}
        onChange={(participants) => update({ participants })}
      />
      <MultiSelect
        variant="users"
        showLabel
        label={t("motivator.game.viewers")}
        placeholder={t("motivator.form.nobody")}
        options={optionsOf(setup.people)}
        value={draft.viewers}
        onChange={(viewers) => update({ viewers })}
      />
      <p className="text-sm text-text-muted">{t("motivator.game.viewersHelp")}</p>
      <div className="flex flex-wrap items-end gap-4">
        {day(t("motivator.game.from"), "from")}
        {day(t("motivator.game.to"), "to")}
        <Choice
          label={t("motivator.game.repeat")}
          value={unit}
          options={[
            { id: "once" as const, label: t("motivator.game.once") },
            ...REPEAT_UNITS.map((id) => ({ id, label: t(`motivator.game.repeats.${id}`) })),
          ]}
          onChange={(next) => update({ unit: next })}
        />
        {unit !== "once" && (
          <WholeNumber
            label={t("motivator.game.rounds")}
            min={2}
            value={rounds}
            onChange={(next) => update({ rounds: next })}
          />
        )}
      </div>
    </FormDialog>
  );
}

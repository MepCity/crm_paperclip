"use client";

import type { KpiModule, MotivatorSetup } from "@crm/core/motivator";
import type { Channel, Game, Kpi, Target, Team } from "@crm/core/motivator/model";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER, panelClass } from "@/modules/functions/shared";
import { endGame, remove, setEnabled } from "./actions";
import { BadgeMark } from "./badge-mark";
import { ChannelDialog } from "./channel-dialog";
import { GameDialog, TargetDialog, TeamDialog } from "./dialogs";
import { KpiDialog } from "./kpi-dialog";
import { KpiViewDialog } from "./kpi-view";
import { Problem, StateBadge, useMotivatorText } from "./shared";
import { TargetTable } from "./target-table";

const CARDS = ["kpi", "target", "game", "channel", "dashboard"] as const;
const TABS = ["kpis", "targets", "games", "teams", "channels"] as const;
type TabId = (typeof TABS)[number];
type Kind = "kpi" | "target" | "team" | "game" | "channel";
type Open =
  | { form: "kpi"; value: Kpi | null }
  | { form: "target"; value: Target | null }
  | { form: "team"; value: Team | null }
  | { form: "game"; value: Game | null }
  | { form: "channel"; value: Channel | null }
  | { form: "view"; value: Kpi };
interface Question {
  title: string;
  text: string;
  confirm: string;
  work: () => Promise<Result<MotivatorSetup>>;
}

/** Measures, targets, games and teams, for administrators of the area. */
export function SettingsScreen({
  orgSlug,
  initial,
  modules,
}: {
  orgSlug: string;
  initial: MotivatorSetup;
  modules: readonly KpiModule[];
}) {
  const [setup, setSetup] = useState(initial);
  const [tab, setTab] = useState<TabId>("kpis");
  const [open, setOpen] = useState<Open | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const { t, points, span } = useMotivatorText(setup.currency);
  const display = useMetadataDisplayAdapter();
  const router = useRouter();
  const names = new Map(setup.people.map((person) => [person.id, person.name]));
  const teams = new Map(setup.teams.map((team) => [team.id, team.name]));

  const run = async (work: () => Promise<Result<MotivatorSetup>>) => {
    setPending(true);
    const answer = await work().catch(() => NO_ANSWER);
    setPending(false);
    setQuestion(null);
    setResult(answer);
    if (answer.ok) setSetup(answer.value);
    return answer;
  };
  const switchTo = async (enabled: boolean) => {
    const answer = await run(() => setEnabled(orgSlug, enabled));
    // The menu shows or hides the area.
    if (answer.ok) router.refresh();
  };
  const saved = (value: MotivatorSetup) => {
    setSetup(value);
    setResult(null);
    setOpen(null);
  };
  const askDelete = (kind: Kind, id: string, name: string) =>
    setQuestion({
      title: t(`motivator.${kind}.deleteTitle`, { name }),
      text: t(`motivator.${kind}.deleteText`),
      confirm: t("motivator.form.delete"),
      work: () => remove(orgSlug, kind, id),
    });

  if (!setup.enabled)
    return (
      <section aria-label={t("motivator.title")} className={panelClass}>
        <h2 className="text-xl font-semibold text-text">{t("motivator.title")}</h2>
        <p className="max-w-3xl text-md text-text">{t("motivator.intro")}</p>
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          {CARDS.map((card) => (
            <li key={card} className="rounded-md border border-border p-5">
              <h3 className="font-semibold text-text">{t(`motivator.cards.${card}.title`)}</h3>
              <p className="mt-2 text-sm text-text-muted">{t(`motivator.cards.${card}.text`)}</p>
            </li>
          ))}
        </ul>
        <p className="max-w-3xl text-sm text-text-muted">{t("motivator.visibility")}</p>
        <Problem result={result} />
        <Button isPending={pending} onPress={() => void switchTo(true)}>
          {t("motivator.enable")}
        </Button>
      </section>
    );

  const rowActions = (kind: Kind, item: { id: string; name: string }, edit: () => void) => (
    <div className="flex justify-end gap-2">
      <Button
        variant="ghost"
        size="compact"
        aria-label={`${t("motivator.form.edit")}: ${item.name}`}
        onPress={edit}
      >
        {t("motivator.form.edit")}
      </Button>
      <Button
        variant="ghost"
        size="compact"
        aria-label={`${t("motivator.form.delete")}: ${item.name}`}
        onPress={() => askDelete(kind, item.id, item.name)}
      >
        {t("motivator.form.delete")}
      </Button>
    </div>
  );
  const list = (heads: string[], empty: string, rows: ReactNode) => (
    <Table>
      <TableHeader>
        <TableRow>
          {heads.map((head) => (
            <TableHead key={head}>{head}</TableHead>
          ))}
          <TableHead>
            <span className="sr-only">{t("motivator.form.actions")}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody columnCount={heads.length + 1} emptyMessage={empty}>
        {rows}
      </TableBody>
    </Table>
  );
  const noKpis = !setup.kpis.length;

  return (
    <section aria-label={t("motivator.title")} className={panelClass}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-xl font-semibold text-text">{t("motivator.enabled")}</h2>
        <div className="flex items-center gap-4">
          <Link href={`/crm/${orgSlug}/motivator`}>{t("motivator.openPage")}</Link>
          <Button
            variant="secondary"
            onPress={() =>
              setQuestion({
                title: t("motivator.offTitle"),
                text: t("motivator.offText"),
                confirm: t("motivator.disable"),
                work: async () => {
                  const answer = await setEnabled(orgSlug, false);
                  if (answer.ok) router.refresh();
                  return answer;
                },
              })
            }
          >
            {t("motivator.disable")}
          </Button>
        </div>
      </div>
      <Problem result={result} />
      <Tabs
        selectedKey={tab}
        onSelectionChange={(id) => {
          setTab(id as TabId);
          setResult(null);
        }}
      >
        <TabList aria-label={t("motivator.title")}>
          {TABS.map((id) => (
            <Tab key={id} id={id}>
              {t(`motivator.tabs.${id}`)}
            </Tab>
          ))}
        </TabList>
        <TabPanel id="kpis" className="space-y-4">
          <Button onPress={() => setOpen({ form: "kpi", value: null })}>
            {t("motivator.kpi.new")}
          </Button>
          {list(
            [t("motivator.form.name"), t("motivator.kpi.module"), t("motivator.kpi.points")],
            t("motivator.kpi.empty"),
            setup.kpis.map((kpi) => {
              const field =
                kpi.points.kind === "field"
                  ? modules
                      .find((one) => one.module === kpi.module)
                      ?.fields.find(
                        (one) => kpi.points.kind === "field" && one.apiName === kpi.points.field,
                      )
                  : undefined;
              return (
                <TableRow key={kpi.id}>
                  <TableCell>
                    {kpi.name}
                    {kpi.broken && (
                      <p className="text-sm text-danger">{t("motivator.kpi.broken")}</p>
                    )}
                  </TableCell>
                  <TableCell>{display.getModulePlural(kpi.module)}</TableCell>
                  <TableCell>
                    {kpi.points.kind === "fixed"
                      ? t("motivator.kpi.eachRecord", {
                          points: points(kpi.points.value, "points"),
                        })
                      : field
                        ? display.adaptField(kpi.module, field).label
                        : kpi.points.field}
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-2">
                      <Button
                        variant="ghost"
                        size="compact"
                        aria-label={`${t("motivator.kpi.view")}: ${kpi.name}`}
                        onPress={() => setOpen({ form: "view", value: kpi })}
                      >
                        {t("motivator.kpi.view")}
                      </Button>
                      {rowActions("kpi", kpi, () => setOpen({ form: "kpi", value: kpi }))}
                    </div>
                  </TableCell>
                </TableRow>
              );
            }),
          )}
        </TabPanel>
        <TabPanel id="targets" className="space-y-6">
          <Button isDisabled={noKpis} onPress={() => setOpen({ form: "target", value: null })}>
            {t("motivator.target.new")}
          </Button>
          {list(
            [
              t("motivator.form.name"),
              t("motivator.target.kpi"),
              t("motivator.target.unit"),
              t("motivator.target.entries"),
            ],
            t(noKpis ? "motivator.kpi.empty" : "motivator.target.empty"),
            setup.goals.map((goal) => (
              <TableRow key={goal.id}>
                <TableCell>
                  <span className="flex items-center gap-2">
                    <BadgeMark badge={goal.badge} />
                    {goal.name}
                  </span>
                </TableCell>
                <TableCell>{setup.kpis.find((kpi) => kpi.id === goal.kpiId)?.name}</TableCell>
                <TableCell>{t(`motivator.units.${goal.unit}`)}</TableCell>
                <TableCell>
                  {t("motivator.target.holders", { count: goal.entries.length })}
                </TableCell>
                <TableCell>
                  {rowActions("target", goal, () => setOpen({ form: "target", value: goal }))}
                </TableCell>
              </TableRow>
            )),
          )}
          {setup.targets.map((target) => (
            <TargetTable key={target.id} target={target} currency={setup.currency} />
          ))}
        </TabPanel>
        <TabPanel id="games" className="space-y-4">
          <Button isDisabled={noKpis} onPress={() => setOpen({ form: "game", value: null })}>
            {t("motivator.game.new")}
          </Button>
          {list(
            [
              t("motivator.form.name"),
              t("motivator.target.state"),
              t("motivator.achievement.period"),
              t("motivator.game.rounds"),
            ],
            t(noKpis ? "motivator.kpi.empty" : "motivator.game.empty"),
            setup.plans.map((plan) => {
              const line = setup.games.find((game) => game.id === plan.id);
              return (
                <TableRow key={plan.id}>
                  <TableCell>
                    <Link href={`/crm/${orgSlug}/motivator/${plan.id}`}>{plan.name}</Link>
                  </TableCell>
                  <TableCell>
                    <StateBadge state={plan.state} />
                  </TableCell>
                  <TableCell>{span(line ?? plan)}</TableCell>
                  <TableCell>{line?.rounds ?? 1}</TableCell>
                  <TableCell>
                    {plan.state === "upcoming" &&
                      rowActions("game", plan, () => setOpen({ form: "game", value: plan }))}
                    {plan.state === "running" && (
                      <div className="flex justify-end">
                        <Button
                          variant="ghost"
                          size="compact"
                          aria-label={`${t("motivator.game.end")}: ${plan.name}`}
                          onPress={() =>
                            setQuestion({
                              title: t("motivator.game.endTitle", { name: plan.name }),
                              text: t("motivator.game.endText"),
                              confirm: t("motivator.game.end"),
                              work: () => endGame(orgSlug, plan.id),
                            })
                          }
                        >
                          {t("motivator.game.end")}
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              );
            }),
          )}
        </TabPanel>
        <TabPanel id="teams" className="space-y-4">
          <Button onPress={() => setOpen({ form: "team", value: null })}>
            {t("motivator.team.new")}
          </Button>
          {list(
            [t("motivator.form.name"), t("motivator.team.lead"), t("motivator.team.members")],
            t("motivator.team.empty"),
            setup.teams.map((team) => (
              <TableRow key={team.id}>
                <TableCell>{teams.get(team.id)}</TableCell>
                <TableCell>
                  {team.leadId
                    ? (names.get(team.leadId) ?? t("motivator.unknown"))
                    : t("motivator.team.noLead")}
                </TableCell>
                <TableCell>
                  {team.members.map((id) => names.get(id) ?? t("motivator.unknown")).join(", ")}
                </TableCell>
                <TableCell>
                  {rowActions("team", team, () => setOpen({ form: "team", value: team }))}
                </TableCell>
              </TableRow>
            )),
          )}
        </TabPanel>
        <TabPanel id="channels" className="space-y-4">
          <p className="max-w-3xl text-sm text-text-muted">{t("motivator.channel.help")}</p>
          <Button isDisabled={noKpis} onPress={() => setOpen({ form: "channel", value: null })}>
            {t("motivator.channel.new")}
          </Button>
          {list(
            [
              t("motivator.form.name"),
              t("motivator.channel.slides"),
              t("motivator.channel.viewers"),
              t("motivator.channel.sharedBy"),
            ],
            t(noKpis ? "motivator.kpi.empty" : "motivator.channel.empty"),
            setup.screens.map((channel) => (
              <TableRow key={channel.id}>
                <TableCell>
                  {setup.channels.some(({ id }) => id === channel.id) ? (
                    <Link href={`/screen/${orgSlug}/${channel.id}`}>{channel.name}</Link>
                  ) : (
                    channel.name
                  )}
                </TableCell>
                <TableCell>{channel.slides.length}</TableCell>
                <TableCell>
                  {channel.everyone
                    ? t("motivator.channel.everybody")
                    : channel.viewers
                        .map((id) => names.get(id) ?? t("motivator.unknown"))
                        .join(", ") || t("motivator.form.nobody")}
                </TableCell>
                <TableCell>{names.get(channel.sharedBy) ?? t("motivator.unknown")}</TableCell>
                <TableCell>
                  {rowActions("channel", channel, () =>
                    setOpen({ form: "channel", value: channel }),
                  )}
                </TableCell>
              </TableRow>
            )),
          )}
        </TabPanel>
      </Tabs>
      {open?.form === "channel" && (
        <ChannelDialog
          orgSlug={orgSlug}
          channel={open.value}
          setup={setup}
          onClose={() => setOpen(null)}
          onSaved={saved}
        />
      )}
      {open?.form === "kpi" && (
        <KpiDialog
          orgSlug={orgSlug}
          kpi={open.value}
          modules={modules}
          people={setup.people}
          onClose={() => setOpen(null)}
          onSaved={saved}
        />
      )}
      {open?.form === "view" && (
        <KpiViewDialog
          orgSlug={orgSlug}
          kpi={open.value}
          currency={setup.currency}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.form === "target" && (
        <TargetDialog
          orgSlug={orgSlug}
          target={open.value}
          setup={setup}
          onClose={() => setOpen(null)}
          onSaved={saved}
        />
      )}
      {open?.form === "team" && (
        <TeamDialog
          orgSlug={orgSlug}
          team={open.value}
          setup={setup}
          onClose={() => setOpen(null)}
          onSaved={saved}
        />
      )}
      {open?.form === "game" && (
        <GameDialog
          orgSlug={orgSlug}
          game={open.value}
          setup={setup}
          onClose={() => setOpen(null)}
          onSaved={saved}
        />
      )}
      {question && (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={question.title}
          message={question.text}
          confirmLabel={question.confirm}
          cancelLabel={t("common.actions.cancel")}
          busy={pending}
          onOpenChange={(next) => {
            if (!next) setQuestion(null);
          }}
          onConfirm={async () => {
            await run(question.work);
          }}
        />
      )}
    </section>
  );
}

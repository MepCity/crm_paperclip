"use client";

import type { Achievement, GameLine, MotivatorHome } from "@crm/core/motivator";
import { useState } from "react";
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
import { panelClass } from "@/modules/functions/shared";
import { BadgeMark } from "./badge-mark";
import { Hidden, StateBadge, useLiveNumbers, useMotivatorText } from "./shared";
import { TargetTable } from "./target-table";

const TABS = ["overview", "games", "achievements"] as const;
type TabId = (typeof TABS)[number];

function GameTable({
  orgSlug,
  games,
  empty,
}: {
  orgSlug: string;
  games: readonly GameLine[];
  empty: string;
}) {
  const { t, span } = useMotivatorText("");
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("motivator.form.name")}</TableHead>
          <TableHead>{t("motivator.target.state")}</TableHead>
          <TableHead>{t("motivator.achievement.period")}</TableHead>
          <TableHead>{t("motivator.game.rounds")}</TableHead>
          <TableHead>{t("motivator.game.kind")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody columnCount={5} emptyMessage={empty}>
        {games.map((game) => (
          <TableRow key={game.id}>
            <TableCell>
              <Link href={`/crm/${orgSlug}/motivator/${game.id}`}>{game.name}</Link>
              {game.description && <p className="text-sm text-text-muted">{game.description}</p>}
            </TableCell>
            <TableCell>
              <StateBadge state={game.state} />
            </TableCell>
            <TableCell>{span(game)}</TableCell>
            <TableCell>{game.rounds}</TableCell>
            <TableCell>{t(`motivator.game.${game.kind}`)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function Achievements({ list, currency }: { list: readonly Achievement[]; currency: string }) {
  const { t, points, span, holder } = useMotivatorText(currency);
  const nameOf = (one: Achievement) =>
    holder(one.node.split(":")[0] as "company" | "role" | "team" | "user", one.holder);
  const counts = new Map<string, { name: string; count: number }>();
  for (const one of list)
    counts.set(one.node, { name: nameOf(one), count: (counts.get(one.node)?.count ?? 0) + 1 });
  const board = [...counts].sort(([, a], [, b]) => b.count - a.count).slice(0, 10);
  if (!list.length) return <p className="text-text-muted">{t("motivator.achievement.empty")}</p>;
  return (
    <>
      <section aria-label={t("motivator.achievement.board")} className="space-y-2">
        <h3 className="text-lg font-semibold text-text">{t("motivator.achievement.board")}</h3>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("motivator.achievement.holder")}</TableHead>
              <TableHead>{t("motivator.achievement.count")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {board.map(([node, { name, count }]) => (
              <TableRow key={node}>
                <TableCell>{name}</TableCell>
                <TableCell>{count}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
      <section aria-label={t("motivator.achievement.recent")} className="space-y-2">
        <h3 className="text-lg font-semibold text-text">{t("motivator.achievement.recent")}</h3>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("motivator.achievement.what")}</TableHead>
              <TableHead>{t("motivator.achievement.holder")}</TableHead>
              <TableHead>{t("motivator.achievement.points")}</TableHead>
              <TableHead>{t("motivator.achievement.period")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((one) => (
              <TableRow key={`${one.kind} ${one.name} ${one.node} ${one.from}`}>
                <TableCell>
                  <span className="flex items-center gap-2">
                    <BadgeMark badge={one.badge ?? "trophy"} />
                    {one.badge
                      ? t("motivator.achievement.badge", {
                          badge: t(`motivator.badges.${one.badge}`),
                          name: one.name,
                        })
                      : one.round && one.round > 1
                        ? t("motivator.achievement.trophyRound", {
                            name: one.name,
                            round: one.round,
                          })
                        : t("motivator.achievement.trophy", { name: one.name })}
                  </span>
                </TableCell>
                <TableCell>{nameOf(one)}</TableCell>
                <TableCell>
                  {one.points === null ? <Hidden /> : points(one.points, one.measure)}
                </TableCell>
                <TableCell>{span(one)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
    </>
  );
}

/** What a person has to reach, plays in and has won. */
export function MotivatorHomeScreen({
  orgSlug,
  home,
  achievements,
}: {
  orgSlug: string;
  home: MotivatorHome;
  achievements: readonly Achievement[];
}) {
  const { t } = useMotivatorText(home.currency);
  const [tab, setTab] = useState<TabId>("overview");
  useLiveNumbers();
  return (
    <section aria-label={t("motivator.title")} className={panelClass}>
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-xl font-semibold text-text">{t("motivator.title")}</h2>
        {home.manages && (
          <Link href={`/crm/${orgSlug}/settings/motivator`}>{t("motivator.manage")}</Link>
        )}
      </div>
      <Tabs selectedKey={tab} onSelectionChange={(id) => setTab(id as TabId)}>
        <TabList aria-label={t("motivator.title")}>
          {TABS.map((id) => (
            <Tab key={id} id={id}>
              {t(`motivator.tabs.${id}`)}
            </Tab>
          ))}
        </TabList>
        <TabPanel id="overview" className="space-y-8">
          <section aria-label={t("motivator.game.running")} className="space-y-2">
            <h3 className="text-lg font-semibold text-text">{t("motivator.game.running")}</h3>
            <GameTable
              orgSlug={orgSlug}
              games={home.games.filter((game) => game.state === "running")}
              empty={t("motivator.game.noRunning")}
            />
          </section>
          {home.channels.length > 0 && (
            <section aria-label={t("motivator.tabs.channels")} className="space-y-2">
              <h3 className="text-lg font-semibold text-text">{t("motivator.tabs.channels")}</h3>
              <ul className="space-y-1">
                {home.channels.map(({ id, name }) => (
                  <li key={id}>
                    <Link href={`/screen/${orgSlug}/${id}`}>{name}</Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {home.targets.map((target) => (
            <TargetTable key={target.id} target={target} currency={home.currency} />
          ))}
          {!home.targets.length && (
            <p className="text-text-muted">{t("motivator.target.emptyOwn")}</p>
          )}
        </TabPanel>
        <TabPanel id="games">
          <GameTable orgSlug={orgSlug} games={home.games} empty={t("motivator.game.emptyOwn")} />
        </TabPanel>
        <TabPanel id="achievements" className="space-y-8">
          <Achievements list={achievements} currency={home.currency} />
        </TabPanel>
      </Tabs>
    </section>
  );
}

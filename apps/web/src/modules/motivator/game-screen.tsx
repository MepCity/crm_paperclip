"use client";

import type { GameView, Standing } from "@crm/core/motivator";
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
import { Choice } from "@/modules/automation-rules/controls";
import { panelClass } from "@/modules/functions/shared";
import { BadgeMark } from "./badge-mark";
import { Hidden, StateBadge, useLiveNumbers, useMotivatorText } from "./shared";

function Board({
  game,
  rows,
  currency,
}: {
  game: GameView;
  rows: readonly Standing[];
  currency: string;
}) {
  const { t, points } = useMotivatorText(currency);
  const [only] = game.kpis;
  const measure = game.kpis.length === 1 && only ? only.measure : "points";
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("motivator.game.rank")}</TableHead>
          <TableHead>{t(`motivator.game.${game.kind === "teams" ? "team" : "player"}`)}</TableHead>
          {game.kpis.length > 1 &&
            game.kpis.map((kpi) => <TableHead key={kpi.id}>{kpi.name}</TableHead>)}
          <TableHead>{t("motivator.game.total")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.id}>
            <TableCell>
              <span className="flex items-center gap-2">
                {row.rank}
                {row.rank === 1 && row.points !== 0 && <BadgeMark badge="trophy" />}
              </span>
            </TableCell>
            <TableCell>
              <span className={row.own ? "font-semibold" : ""}>
                {row.name || t("motivator.unknown")}
              </span>
              {row.own && (
                <span className="ms-2 text-sm text-text-muted">
                  {t(`motivator.game.${game.kind === "teams" ? "yourTeam" : "you"}`)}
                </span>
              )}
            </TableCell>
            {game.kpis.length > 1 &&
              game.kpis.map((kpi, index) => (
                <TableCell key={kpi.id}>
                  {row.byKpi ? points(row.byKpi[index] ?? 0, kpi.measure) : <Hidden />}
                </TableCell>
              ))}
            <TableCell>{row.points === null ? <Hidden /> : points(row.points, measure)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** The scoreboard of a game, by round and over all of them. */
export function GameScreen({
  orgSlug,
  game,
  currency,
}: {
  orgSlug: string;
  game: GameView;
  currency: string;
}) {
  const { t, span, day } = useMotivatorText(currency);
  const [chosen, setChosen] = useState("");
  useLiveNumbers();
  const [latest] = game.played;
  const round = game.played.find((one) => String(one.round) === chosen) ?? latest;
  const overall = chosen === "all" && game.overall.length > 0;
  const mixed = new Set(game.kpis.map((kpi) => kpi.measure)).size > 1;
  return (
    <section aria-label={game.name} className={panelClass}>
      <Link href={`/crm/${orgSlug}/motivator`}>{t("motivator.game.back")}</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold text-text">{game.name}</h2>
        <StateBadge state={game.state} />
        <span className="text-sm text-text-muted">{span(game)}</span>
      </div>
      {game.description && <p className="max-w-3xl text-text">{game.description}</p>}
      <p className="text-sm text-text-muted">
        {t("motivator.game.kpis")}: {game.kpis.map((kpi) => kpi.name).join(", ")}
        {mixed && `. ${t("motivator.game.mixed")}`}
      </p>
      {round ? (
        <>
          {game.rounds > 1 && (
            <div className="w-fit">
              <Choice
                label={t("motivator.game.chooseRound")}
                value={overall ? "all" : String(round.round)}
                options={[
                  ...(game.overall.length
                    ? [{ id: "all", label: t("motivator.game.overall") }]
                    : []),
                  ...game.played.map((one) => ({
                    id: String(one.round),
                    label: `${t(
                      one.running ? "motivator.game.roundRunning" : "motivator.game.round",
                      { number: one.round },
                    )} · ${span(one)}`,
                  })),
                ]}
                onChange={setChosen}
              />
            </div>
          )}
          <section aria-label={t("motivator.game.board")}>
            <Board game={game} rows={overall ? game.overall : round.rows} currency={currency} />
          </section>
          {game.state === "running" && (
            <p className="text-sm text-text-muted">{t("motivator.game.live")}</p>
          )}
        </>
      ) : (
        <p>{t("motivator.game.notStarted", { day: day(game.from) })}</p>
      )}
    </section>
  );
}

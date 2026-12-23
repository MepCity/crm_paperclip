"use client";

import { formatPercent, formatTime } from "@crm/core/format";
import type { ChannelView, SlideView } from "@crm/core/motivator";
import type { Measure } from "@crm/core/motivator/model";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { useFormat } from "@/lib/format-context";
import { loadChannel } from "./actions";
import { BadgeMark } from "./badge-mark";
import { StateBadge, useMotivatorText } from "./shared";

const REFRESH_MS = 60_000;
/** What fits on a screen that is read from across the room. */
const ROWS = 8;

type Text = ReturnType<typeof useMotivatorText>;

/** Against the period before; the sign says it as well as the colour. */
function Change({ value, t }: { value: number | null; t: Text["t"] }) {
  const format = useFormat();
  if (value === null) return null;
  const change = `${value > 0 ? "+" : ""}${formatPercent(value / 100, format)}`;
  return (
    <span className={value < 0 ? "text-danger" : "text-success"}>
      <span aria-hidden>{change}</span>
      <span className="sr-only">{t("motivator.kpi.change", { change })}</span>
    </span>
  );
}

const Quiet = ({ children }: { children: ReactNode }) => (
  <p className="text-3xl text-text-muted">{children}</p>
);

const More = ({ count, t }: { count: number; t: Text["t"] }) =>
  count > ROWS ? <Quiet>{t("motivator.channel.more", { count: count - ROWS })}</Quiet> : null;

function Board({
  rows,
  measure,
  text: { t, points },
}: {
  rows: readonly {
    id: string;
    name: string;
    rank: number;
    points: number | null;
    change?: number | null;
  }[];
  measure: Measure;
  text: Text;
}) {
  return (
    <>
      <ol className="space-y-3 text-3xl">
        {rows.slice(0, ROWS).map((row) => (
          <li key={row.id} className="flex items-baseline gap-6 border-b border-border pb-3">
            <span className="w-14 shrink-0 text-text-muted tabular-nums">{row.rank}</span>
            <span className="min-w-0 grow truncate">{row.name || t("motivator.unknown")}</span>
            <span className="text-2xl">
              <Change value={row.change ?? null} t={t} />
            </span>
            <span className="shrink-0 font-semibold tabular-nums">
              {row.points === null ? t("motivator.hidden") : points(row.points, measure)}
            </span>
          </li>
        ))}
      </ol>
      <More count={rows.length} t={t} />
    </>
  );
}

function Body({ slide, text }: { slide: SlideView; text: Text }) {
  const { t, points, holder, day } = text;
  const format = useFormat();
  if (slide.kind === "game") {
    const { game } = slide;
    if (!game.round)
      return <Quiet>{t("motivator.game.notStarted", { day: day(game.from) })}</Quiet>;
    return <Board rows={game.rows} measure={game.measure} text={text} />;
  }
  if (slide.kind === "target") {
    const { target } = slide;
    return (
      <>
        <ul className="space-y-6 text-3xl">
          {target.rows.slice(0, ROWS).map((row) => {
            const name = holder(row.kind, row.name);
            const share = row.achieved === null ? null : row.achieved / row.goal;
            return (
              <li key={row.node} className="space-y-2">
                <p className="flex items-baseline gap-6">
                  <span className="min-w-0 grow truncate">{name}</span>
                  <span className="shrink-0 tabular-nums">
                    <strong>
                      {row.achieved === null
                        ? t("motivator.hidden")
                        : points(row.achieved, target.measure)}
                    </strong>{" "}
                    / {points(row.goal, target.measure)}
                  </span>
                  {row.state && <StateBadge state={row.state} />}
                </p>
                {share !== null && (
                  <span className="flex items-center gap-4">
                    <progress
                      aria-label={`${slide.name}: ${name}`}
                      className="h-4 grow accent-primary"
                      max={1}
                      value={Math.min(Math.max(share, 0), 1)}
                    />
                    <span className="w-28 text-end text-2xl tabular-nums">
                      {formatPercent(share, format)}
                    </span>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        <More count={target.rows.length} t={t} />
      </>
    );
  }
  const { view } = slide;
  if (!view) return <Quiet>{t("motivator.channel.hidden")}</Quiet>;
  if (slide.kind === "leaderboard") {
    if (!view.users.length) return <Quiet>{t("motivator.kpi.noPoints")}</Quiet>;
    // Places of equal points are shared, as on every other board.
    const rows = view.users.map((user) => ({
      ...user,
      rank: view.users.findIndex((one) => one.points === user.points) + 1,
    }));
    return <Board rows={rows} measure={view.measure} text={text} />;
  }
  const most = Math.max(...view.trend.map((one) => one.points), 0);
  return (
    <>
      <p className="font-semibold text-[clamp(3rem,10vw,8rem)] leading-none tabular-nums">
        {points(view.trend.at(-1)?.points ?? 0, view.measure)}
      </p>
      {view.change !== null && (
        <p className="text-4xl">
          <Change value={view.change} t={t} />{" "}
          <span aria-hidden className="text-2xl text-text-muted">
            {t("motivator.channel.before")}
          </span>
        </p>
      )}
      <ul aria-label={t("motivator.kpi.trend")} className="flex items-end gap-6">
        {view.trend.map((one) => (
          <li key={one.from} className="flex grow basis-0 flex-col items-center gap-2 text-xl">
            <span className="tabular-nums">{points(one.points, view.measure)}</span>
            <span className="flex h-40 w-full items-end">
              <span
                aria-hidden
                className="block w-full rounded-sm bg-primary"
                style={{ height: `${most > 0 ? Math.max((one.points / most) * 100, 1) : 1}%` }}
              />
            </span>
            <span className="text-text-muted">{day(one.from)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Shows the slides of a channel in turn and reads their numbers again by itself. */
export function ChannelScreen({ orgSlug, initial }: { orgSlug: string; initial: ChannelView }) {
  const [channel, setChannel] = useState(initial);
  const [trouble, setTrouble] = useState<"late" | "gone" | null>(null);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const text = useMotivatorText(channel.currency);
  const { t, span } = text;
  const format = useFormat();

  useEffect(() => {
    let left = false;
    const timer = window.setInterval(async () => {
      // Without a connection the last numbers stay, with a note of how old they are.
      const answer = await loadChannel(orgSlug, initial.id).catch(() => null);
      if (left) return;
      if (answer?.ok) setChannel(answer.value);
      setTrouble(answer?.ok ? null : answer ? "gone" : "late");
    }, REFRESH_MS);
    return () => {
      left = true;
      window.clearInterval(timer);
    };
  }, [orgSlug, initial.id]);

  const count = channel.slides.length;
  const at = count ? index % count : 0;
  const slide = channel.slides[at];
  const step = useCallback(
    (by: number) => setIndex((now) => (count ? ((now % count) + by + count) % count : 0)),
    [count],
  );
  const seconds = slide?.seconds;
  // biome-ignore lint/correctness/useExhaustiveDependencies: every slide starts its own time.
  useEffect(() => {
    if (paused || !seconds || count < 2) return;
    const timer = window.setTimeout(() => step(1), seconds * 1000);
    return () => window.clearTimeout(timer);
  }, [at, seconds, count, paused, step]);

  const about = !slide
    ? []
    : slide.kind === "target"
      ? [slide.target.kpi, t(`motivator.units.${slide.target.unit}`), span(slide.target)]
      : slide.kind === "game"
        ? [
            t(`motivator.states.${slide.game.state}`),
            ...(slide.game.round && slide.game.rounds > 1
              ? [t("motivator.game.round", { number: slide.game.round.number })]
              : []),
            span(slide.game.round ?? slide.game),
          ]
        : [
            t(`motivator.slides.${slide.kind}`),
            t(`motivator.units.${slide.unit}`),
            ...(slide.view?.trend.at(-1) ? [span(slide.view.trend.at(-1) as never)] : []),
          ];
  return (
    <main className="flex min-h-dvh flex-col gap-10 bg-surface p-10 text-text">
      <header className="flex items-baseline justify-between gap-6 text-xl text-text-muted">
        <h1>{channel.name}</h1>
        {count > 0 && <p>{t("motivator.channel.place", { number: at + 1, count })}</p>}
      </header>
      {trouble === "gone" ? (
        <div role="alert" className="grow">
          <Quiet>{t("motivator.channel.gone")}</Quiet>
        </div>
      ) : slide ? (
        <section aria-label={slide.name} className="grow space-y-10">
          <div className="space-y-2">
            <h2 className="flex items-center gap-4 font-semibold text-5xl">
              {slide.kind === "target" && <BadgeMark badge={slide.target.badge} />}
              {slide.name}
            </h2>
            <p className="text-2xl text-text-muted">{about.join(" · ")}</p>
          </div>
          <Body slide={slide} text={text} />
        </section>
      ) : (
        <div className="grow">
          <Quiet>{t("motivator.channel.nothing")}</Quiet>
        </div>
      )}
      <footer className="flex flex-wrap items-center justify-between gap-4 text-sm text-text-muted">
        <p role="status">
          {t(trouble === "late" ? "motivator.channel.late" : "motivator.channel.at", {
            time: formatTime(channel.at, format),
          })}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          {count > 1 && (
            <>
              <Button variant="secondary" size="compact" onPress={() => step(-1)}>
                {t("motivator.channel.previous")}
              </Button>
              <Button variant="secondary" size="compact" onPress={() => setPaused(!paused)}>
                {t(paused ? "motivator.channel.play" : "motivator.channel.pause")}
              </Button>
              <Button variant="secondary" size="compact" onPress={() => step(1)}>
                {t("motivator.channel.next")}
              </Button>
            </>
          )}
          <Button
            variant="secondary"
            size="compact"
            onPress={() =>
              void (
                document.fullscreenElement
                  ? document.exitFullscreen()
                  : document.documentElement.requestFullscreen?.()
              )?.catch(() => {})
            }
          >
            {t("motivator.channel.full")}
          </Button>
          <Link href={`/crm/${orgSlug}/motivator`}>{t("motivator.channel.leave")}</Link>
        </div>
      </footer>
    </main>
  );
}

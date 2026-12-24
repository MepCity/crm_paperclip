"use client";

import { formatDateTime } from "@crm/core/format";
import type { CommissionView, HistoryLine, IncentiveHome } from "@crm/core/incentives";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TextArea } from "@/components/ui/text-area";
import { Choice } from "@/modules/automation-rules/controls";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER } from "@/modules/functions/shared";
import { decide, readCommission, resubmit } from "./actions";
import { EntryBadge, Heading, PaymentBadge, Refusal, StateBadge, useIncentiveText } from "./shared";

/** How the amount was worked out, slice by slice. */
function Calculation({ view, currency }: { view: CommissionView; currency: string }) {
  const { t, money, number } = useIncentiveText(currency);
  if (!view.detail) return null;
  const { sets, quota } = view.detail;
  const amount = quota?.measure === "quantity" ? number : money;
  const named = sets.length > 1 || sets.some(({ set }) => set);
  const rows = sets.flatMap(({ set, parts }, index) =>
    parts.map((part) => ({
      ...part,
      set,
      percent: view.percent[index],
      key: `${index} ${part.from}`,
    })),
  );
  return (
    <section aria-label={t("incentives.commission.calculation")} className="space-y-2">
      <Heading title={t("incentives.commission.calculation")} />
      {quota && (
        <p className="text-sm text-text">
          {quota.target === null
            ? t("incentives.commission.noTarget")
            : t("incentives.commission.attained", {
                attained: amount(quota.attained),
                target: amount(quota.target),
              })}
        </p>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            {named && <TableHead>{t("incentives.commission.set")}</TableHead>}
            <TableHead>{t("incentives.commission.tier")}</TableHead>
            <TableHead>{t("incentives.commission.used")}</TableHead>
            <TableHead>{t("incentives.commission.rate")}</TableHead>
            <TableHead>{t("incentives.commission.result")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody
          columnCount={named ? 5 : 4}
          emptyMessage={t("incentives.commission.noCalculation")}
        >
          {rows.map((part) => (
            <TableRow key={part.key}>
              {named && <TableCell>{part.set || t("incentives.commission.rest")}</TableCell>}
              <TableCell>
                {part.from === null
                  ? t("incentives.commission.whole")
                  : part.to === null
                    ? t("incentives.commission.from", { from: amount(part.from) })
                    : t("incentives.range", { from: amount(part.from), to: amount(part.to) })}
              </TableCell>
              <TableCell>{amount(part.used)}</TableCell>
              <TableCell>
                {part.percent
                  ? t("incentives.summary.percent", { value: number(part.value) })
                  : money(part.value)}
              </TableCell>
              <TableCell>{money(part.amount)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

export function HistoryList({
  history,
  currency,
}: {
  history: readonly HistoryLine[];
  currency: string;
}) {
  const { t, money, day, format, person } = useIncentiveText(currency);
  const sentence = ({ kind, data }: HistoryLine) => {
    const changed = Object.keys(data).flatMap((key) =>
      key === "name" || key === "description"
        ? [t(`incentives.wizard.${key}`)]
        : key === "recipients" || key === "approval"
          ? [t(`incentives.steps.${key}`)]
          : key === "partners"
            ? [t("incentives.steps.recipients")]
            : key === "to"
              ? [t("incentives.wizard.to")]
              : [],
    );
    return t(`incentives.history.${kind}`, {
      amount: typeof data.amount === "number" ? money(data.amount) : "",
      to: typeof data.to === "string" ? person(data.to) : "",
      day: typeof data.day === "string" ? day(data.day) : "",
      what: changed.join(", ") || t("incentives.steps.details"),
    });
  };
  return (
    <ul className="space-y-2 text-sm">
      {history.map((one) => (
        <li key={one.id} className="border-b border-border pb-2 last:border-0">
          <span className="text-text">{sentence(one)}</span>
          {typeof one.data.comment === "string" && (
            <span className="block text-text">“{one.data.comment}”</span>
          )}
          <span className="block text-text-muted">
            {one.actor === null ? t("incentives.history.system") : person(one.actor)}
            {" · "}
            {formatDateTime(one.at, format)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Decision({
  orgSlug,
  view,
  onDone,
}: {
  orgSlug: string;
  view: CommissionView;
  onDone: () => void;
}) {
  const { t } = useIncentiveText("");
  const [comment, setComment] = useState("");
  const [to, setTo] = useState("");
  const [result, setResult] = useState<Result<null> | null>(null);
  const [pending, setPending] = useState(false);
  const say = async (decision: "approve" | "reject" | "delegate") => {
    setPending(true);
    const answer = await decide(orgSlug, view.id, {
      round: view.round,
      decision,
      comment,
      ...(decision === "delegate" ? { delegateTo: to } : {}),
    }).catch(() => NO_ANSWER);
    setPending(false);
    setResult(answer);
    if (answer.ok) onDone();
  };
  return (
    <section
      aria-label={t("incentives.commission.decide")}
      className="space-y-3 rounded-md border border-border p-4"
    >
      <Heading title={t("incentives.commission.decide")} />
      <TextArea
        label={t("incentives.commission.comment")}
        maxLength={1000}
        value={comment}
        onChange={setComment}
      />
      <Refusal result={result} />
      <div className="flex flex-wrap items-end gap-3">
        <Button isDisabled={pending} onPress={() => void say("approve")}>
          {t("incentives.commission.approve")}
        </Button>
        <Button variant="secondary" isDisabled={pending} onPress={() => void say("reject")}>
          {t("incentives.commission.reject")}
        </Button>
        <div className="ml-auto flex items-end gap-2">
          <Choice
            label={t("incentives.commission.delegateTo")}
            value={to}
            options={[
              { id: "", label: t("incentives.commission.choose") },
              ...view.people.map(({ id, name }) => ({ id, label: name })),
            ]}
            onChange={setTo}
          />
          <Button
            variant="secondary"
            isDisabled={pending || !to}
            onPress={() => void say("delegate")}
          >
            {t("incentives.commission.delegate")}
          </Button>
        </div>
      </div>
    </section>
  );
}

/** One incentive with its calculation, entries, approval, payments and history. */
export function CommissionDialog({
  orgSlug,
  home,
  id,
  onClose,
}: {
  orgSlug: string;
  home: IncentiveHome;
  id: string;
  onClose: () => void;
}) {
  const { t, money, day, person, source, format } = useIncentiveText(home.currency);
  const router = useRouter();
  const [result, setResult] = useState<Result<CommissionView> | null>(null);
  const [again, setAgain] = useState<Result<null> | null>(null);
  const load = useCallback(
    async () => setResult(await readCommission(orgSlug, id).catch(() => NO_ANSWER)),
    [orgSlug, id],
  );
  useEffect(() => void load(), [load]);
  const done = () => {
    router.refresh();
    void load();
  };
  if (!result?.ok)
    return (
      <DialogFrame title={t("incentives.details")} onClose={onClose}>
        {result ? <Refusal result={result} /> : <p>{t("common.loading")}</p>}
      </DialogFrame>
    );
  const view = result.value;
  return (
    <DialogFrame
      title={t("incentives.commission.title", {
        person: person(view.recipient.name),
        plan: view.plan.name,
      })}
      onClose={onClose}
    >
      <p className="flex flex-wrap items-center gap-3 text-text">
        <span>{source(view)}</span>
        <span className="text-text-muted">{day(view.eventDay)}</span>
        <strong>{money(view.earned)}</strong>
        <StateBadge state={view.state} />
      </p>
      {view.decide && <Decision key={view.round} orgSlug={orgSlug} view={view} onDone={done} />}
      {view.resubmit && (
        <div className="space-y-2">
          <Refusal result={again} />
          <Button
            variant="secondary"
            onPress={async () => {
              const answer = await resubmit(orgSlug, id).catch(() => NO_ANSWER);
              setAgain(answer);
              if (answer.ok) done();
            }}
          >
            {t("incentives.commission.resubmit")}
          </Button>
        </div>
      )}
      <Calculation view={view} currency={home.currency} />
      {view.entries.length > 0 && (
        <section aria-label={t("incentives.commission.entries")} className="space-y-2">
          <Heading title={t("incentives.commission.entries")} />
          <p className="text-sm text-text-muted">{t("incentives.commission.entriesHelp")}</p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("incentives.columns.day")}</TableHead>
                <TableHead>{t("incentives.plans.type")}</TableHead>
                <TableHead>{t("incentives.columns.base")}</TableHead>
                <TableHead>{t("incentives.columns.amount")}</TableHead>
                <TableHead>{t("incentives.columns.state")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {view.entries.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell>{formatDateTime(entry.at, format)}</TableCell>
                  <TableCell>{t(`incentives.kinds.${entry.kind}`)}</TableCell>
                  <TableCell>
                    {entry.base === null ? t("incentives.hidden") : money(entry.base)}
                  </TableCell>
                  <TableCell>{money(entry.amount)}</TableCell>
                  <TableCell>
                    <EntryBadge state={entry.state} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}
      {view.seats.length > 0 && (
        <section aria-label={t("incentives.commission.approval")} className="space-y-2">
          <Heading title={t("incentives.commission.approval")} />
          <ul className="space-y-1 text-sm text-text">
            {view.seats.map((seat) => (
              <li key={`${seat.step} ${seat.seat}`}>
                <span className="text-text-muted">
                  {t("incentives.commission.step", { step: seat.step + 1 })}
                </span>{" "}
                {person(seat.holderName)}
                {seat.holder !== seat.seat &&
                  ` (${t("incentives.commission.insteadOf", { seat: person(seat.seatName) })})`}
                {": "}
                {t(`incentives.seats.${seat.state}`)}
              </li>
            ))}
          </ul>
        </section>
      )}
      {view.payments.length > 0 && (
        <section aria-label={t("incentives.commission.payments")} className="space-y-2">
          <Heading title={t("incentives.commission.payments")} />
          <ul className="space-y-1 text-sm text-text">
            {view.payments.map((payment) => (
              <li key={payment.id} className="flex items-center gap-3">
                {money(payment.amount)} <PaymentBadge state={payment.state} />
                {payment.paidOn && day(payment.paidOn)}
                {payment.note && <span className="text-text-muted">{payment.note}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label={t("incentives.commission.history")} className="space-y-2">
        <Heading title={t("incentives.commission.history")} />
        <HistoryList history={view.history} currency={home.currency} />
      </section>
    </DialogFrame>
  );
}

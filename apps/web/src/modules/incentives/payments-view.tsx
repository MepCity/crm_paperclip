"use client";

import type { IncentiveHome, PaymentLine } from "@crm/core/incentives";
import type { PaymentState } from "@crm/core/incentives/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TextField } from "@/components/ui/text-field";
import { Choice } from "@/modules/automation-rules/controls";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER } from "@/modules/functions/shared";
import { setPaid } from "./actions";
import { PaymentBadge, Refusal, useIncentiveText } from "./shared";

const COLUMNS = ["person", "plan", "code", "amount", "state", "paidOn", "note"] as const;

/** What people are owed and were paid. A manager notes it; no money moves. */
export function PaymentsView({
  home,
  orgSlug,
  payments,
}: {
  home: IncentiveHome;
  orgSlug: string;
  payments: readonly PaymentLine[];
}) {
  const { t, money, day, person } = useIncentiveText(home.currency);
  const router = useRouter();
  const [show, setShow] = useState<PaymentState | "all">("all");
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [paidOn, setPaidOn] = useState<string | null>(home.today);
  const [note, setNote] = useState("");
  const [result, setResult] = useState<Result<null> | null>(null);
  const [pending, setPending] = useState(false);
  const rows = payments.filter(({ state }) => show === "all" || state === show);
  const picked = rows.filter(({ id, state }) => state === "open" && chosen.has(id));
  const change = async (ids: string[], input: Parameters<typeof setPaid>[2]) => {
    setPending(true);
    const answer = await setPaid(orgSlug, ids, input).catch(() => NO_ANSWER);
    setPending(false);
    setResult(answer);
    if (!answer.ok) return;
    setChosen(new Set());
    setNote("");
    router.refresh();
  };
  return (
    <div className="space-y-4">
      <p className="text-sm text-text-muted">{t("incentives.payments.help")}</p>
      <div className="flex flex-wrap items-end gap-3">
        <Choice
          label={t("incentives.payments.show")}
          value={show}
          options={[
            { id: "all", label: t("incentives.filter.all") },
            { id: "open", label: t("incentives.paymentStates.open") },
            { id: "paid", label: t("incentives.paymentStates.paid") },
          ]}
          onChange={setShow}
        />
        {home.manages && (
          <>
            <DatePicker
              label={t("incentives.payments.paidOn")}
              value={paidOn}
              maxValue={home.today}
              onChange={setPaidOn}
            />
            <TextField
              label={t("incentives.payments.note")}
              maxLength={500}
              value={note}
              onChange={setNote}
            />
            <Button
              isDisabled={!picked.length || !paidOn}
              isPending={pending}
              onPress={() =>
                void change(
                  picked.map(({ id }) => id),
                  { paid: true, note, ...(paidOn ? { paidOn } : {}) },
                )
              }
            >
              {t("incentives.payments.markPaid", { count: picked.length })}
            </Button>
          </>
        )}
      </div>
      <Refusal result={result} />
      <Table>
        <TableHeader>
          <TableRow>
            {home.manages && (
              <TableHead>
                <span className="sr-only">{t("incentives.approvals.all")}</span>
              </TableHead>
            )}
            {COLUMNS.map((column) => (
              <TableHead key={column}>{t(`incentives.columns.${column}`)}</TableHead>
            ))}
            {home.manages && (
              <TableHead>
                <span className="sr-only">{t("incentives.payments.reopen")}</span>
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody
          columnCount={COLUMNS.length + (home.manages ? 2 : 0)}
          emptyMessage={t("incentives.empty.payments")}
        >
          {rows.map((row) => (
            <TableRow key={row.id}>
              {home.manages && (
                <TableCell>
                  {row.state === "open" && (
                    <Checkbox
                      label={t("incentives.approvals.select", {
                        name: `${person(row.recipient.name)}, ${money(row.amount)}`,
                      })}
                      hideLabel
                      isSelected={chosen.has(row.id)}
                      onChange={(selected) => {
                        const next = new Set(chosen);
                        if (selected) next.add(row.id);
                        else next.delete(row.id);
                        setChosen(next);
                      }}
                    />
                  )}
                </TableCell>
              )}
              <TableCell>{person(row.recipient.name)}</TableCell>
              <TableCell>{row.plan.name}</TableCell>
              <TableCell>{row.plan.code}</TableCell>
              <TableCell>{money(row.amount)}</TableCell>
              <TableCell>
                <PaymentBadge state={row.state} />
              </TableCell>
              <TableCell>{row.paidOn ? day(row.paidOn) : t("incentives.none")}</TableCell>
              <TableCell>{row.note}</TableCell>
              {home.manages && (
                <TableCell>
                  {row.state === "paid" && (
                    <Button
                      variant="ghost"
                      size="sm"
                      isDisabled={pending}
                      onPress={() => void change([row.id], { paid: false })}
                    >
                      {t("incentives.payments.reopen")}
                    </Button>
                  )}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

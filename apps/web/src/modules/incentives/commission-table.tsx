"use client";

import type { CommissionLine, IncentiveHome } from "@crm/core/incentives";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { moduleRecordPath } from "@/lib/crm-paths";
import { NO_ANSWER } from "@/modules/functions/shared";
import { approveMany } from "./actions";
import { CommissionDialog } from "./commission-dialog";
import { Hidden, Refusal, StateBadge, useIncentiveText } from "./shared";

export function CommissionTable({
  orgSlug,
  home,
  rows,
  empty,
  showPerson,
  chosen,
  onChoose,
}: {
  orgSlug: string;
  home: IncentiveHome;
  rows: readonly CommissionLine[];
  empty: string;
  showPerson: boolean;
  /** With it each row can be selected. */
  chosen?: ReadonlySet<string>;
  onChoose?: (chosen: Set<string>) => void;
}) {
  const { t, money, day, person, source } = useIncentiveText(home.currency);
  const [open, setOpen] = useState<string | null>(null);
  const nameOf = (row: CommissionLine) => `${person(row.recipient.name)}, ${source(row)}`;
  const columns = [
    "day",
    "person",
    "plan",
    "source",
    "base",
    "earned",
    "pending",
    "state",
  ] as const;
  const shown = columns.filter((column) => showPerson || column !== "person");
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            {chosen && (
              <TableHead>
                <Checkbox
                  label={t("incentives.approvals.all")}
                  hideLabel
                  isSelected={rows.length > 0 && rows.every(({ id }) => chosen.has(id))}
                  onChange={(all) => onChoose?.(new Set(all ? rows.map(({ id }) => id) : []))}
                />
              </TableHead>
            )}
            {shown.map((column) => (
              <TableHead key={column}>{t(`incentives.columns.${column}`)}</TableHead>
            ))}
            <TableHead>
              <span className="sr-only">{t("incentives.details")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={shown.length + (chosen ? 2 : 1)} emptyMessage={empty}>
          {rows.map((row) => (
            <TableRow key={row.id}>
              {chosen && (
                <TableCell>
                  <Checkbox
                    label={t("incentives.approvals.select", { name: nameOf(row) })}
                    hideLabel
                    isSelected={chosen.has(row.id)}
                    onChange={(selected) => {
                      const next = new Set(chosen);
                      if (selected) next.add(row.id);
                      else next.delete(row.id);
                      onChoose?.(next);
                    }}
                  />
                </TableCell>
              )}
              <TableCell>{day(row.eventDay)}</TableCell>
              {showPerson && <TableCell>{person(row.recipient.name)}</TableCell>}
              <TableCell>{row.plan.name}</TableCell>
              <TableCell>
                {row.record?.name ? (
                  <Link href={moduleRecordPath(orgSlug, row.module, row.record.id)}>
                    {row.record.name}
                  </Link>
                ) : (
                  source(row)
                )}
              </TableCell>
              <TableCell>{row.base === null ? <Hidden /> : money(row.base)}</TableCell>
              <TableCell>{money(row.earned)}</TableCell>
              <TableCell>{row.pending ? money(row.pending) : t("incentives.none")}</TableCell>
              <TableCell>
                <StateBadge state={row.state} />
              </TableCell>
              <TableCell>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("incentives.open", { name: nameOf(row) })}
                  onPress={() => setOpen(row.id)}
                >
                  {t("incentives.details")}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {open && (
        <CommissionDialog
          key={open}
          orgSlug={orgSlug}
          home={home}
          id={open}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

/** What waits for the viewer; several can be approved at once. */
export function ApprovalsView({
  orgSlug,
  home,
  rows,
  count,
}: {
  orgSlug: string;
  home: IncentiveHome;
  rows: readonly CommissionLine[];
  count: number;
}) {
  const { t } = useIncentiveText(home.currency);
  const router = useRouter();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [result, setResult] = useState<Awaited<ReturnType<typeof approveMany>> | null>(null);
  const [pending, setPending] = useState(false);
  const picked = rows.filter(({ id }) => chosen.has(id));
  const approve = async () => {
    setPending(true);
    setResult(
      await approveMany(
        orgSlug,
        picked.map(({ id, round }) => ({ id, round })),
      ).catch(() => NO_ANSWER),
    );
    setPending(false);
    setChosen(new Set());
    router.refresh();
  };
  return (
    <div className="space-y-4">
      <Button isDisabled={!picked.length} isPending={pending} onPress={() => void approve()}>
        {t("incentives.approvals.selected", { count: picked.length })}
      </Button>
      <Refusal result={result} />
      {result?.ok && result.value > 0 && (
        <p role="alert" className="text-sm text-danger">
          {t("incentives.approvals.failed", { count: result.value })}
        </p>
      )}
      <CommissionTable
        orgSlug={orgSlug}
        home={home}
        rows={rows}
        empty={t("incentives.empty.approvals")}
        showPerson
        chosen={chosen}
        onChoose={setChosen}
      />
      {count > rows.length && (
        <p className="text-sm text-text-muted">{t("incentives.more", { count: rows.length })}</p>
      )}
    </div>
  );
}

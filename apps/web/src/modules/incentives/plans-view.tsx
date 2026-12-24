"use client";

import type { PlanLine } from "@crm/core/incentives";
import { useRouter } from "next/navigation";
import { useState } from "react";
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
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER } from "@/modules/functions/shared";
import { endPlan, removePlan } from "./actions";
import { useAudience } from "./audience";
import { PlanBadge, Refusal, useIncentiveText } from "./shared";
import { areaPath } from "./tabs";

const COLUMNS = ["name", "state", "type", "module", "dates", "recipients"] as const;

export function PlansView({ orgSlug, plans }: { orgSlug: string; plans: readonly PlanLine[] }) {
  const { t, range } = useIncentiveText("");
  const display = useMetadataDisplayAdapter();
  const router = useRouter();
  const [asked, setAsked] = useState<PlanLine | null>(null);
  const [result, setResult] = useState<Result<null> | null>(null);
  const path = `${areaPath(orgSlug, useAudience())}/plans`;
  const draft = asked?.state === "draft";
  return (
    <div className="space-y-4">
      <Link href={`${path}/new`} variant="primary">
        {t("incentives.plans.new")}
      </Link>
      <Refusal result={result} />
      <Table>
        <TableHeader>
          <TableRow>
            {COLUMNS.map((column) => (
              <TableHead key={column}>{t(`incentives.plans.${column}`)}</TableHead>
            ))}
            <TableHead>
              <span className="sr-only">{t("incentives.plans.edit")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={COLUMNS.length + 1} emptyMessage={t("incentives.empty.plans")}>
          {plans.map((plan) => (
            <TableRow key={plan.id}>
              <TableCell>
                <Link href={`${path}/${plan.id}`}>{plan.name}</Link>
                <span className="block text-sm text-text-muted">{plan.code}</span>
                {plan.broken && (
                  <span className="block text-sm text-danger">{t("incentives.plans.broken")}</span>
                )}
              </TableCell>
              <TableCell>
                <PlanBadge state={plan.state} />
              </TableCell>
              <TableCell>
                {t("incentives.summary.every", {
                  type: t(`incentives.types.${plan.type}`),
                  basis: t(`incentives.bases.${plan.basis}`),
                })}
              </TableCell>
              <TableCell>{display.getModulePlural(plan.module)}</TableCell>
              <TableCell>{range(plan)}</TableCell>
              <TableCell>{plan.program || plan.recipients}</TableCell>
              <TableCell>
                {plan.state !== "ended" && (
                  <Button variant="ghost" size="sm" onPress={() => setAsked(plan)}>
                    {t(plan.state === "draft" ? "incentives.plans.delete" : "incentives.plans.end")}
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {asked && (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => {
            if (!open) setAsked(null);
          }}
          title={t(draft ? "incentives.plans.deleteTitle" : "incentives.plans.endTitle", {
            name: asked.name,
          })}
          message={draft ? "" : t("incentives.plans.endHelp")}
          confirmLabel={t(draft ? "incentives.plans.delete" : "incentives.plans.end")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          onConfirm={async () => {
            const answer = await (draft
              ? removePlan(orgSlug, asked.id)
              : endPlan(orgSlug, asked.id, asked.name)
            ).catch(() => NO_ANSWER);
            setResult(answer);
            if (answer.ok) router.refresh();
          }}
        />
      )}
    </div>
  );
}

"use client";

import type { ProgramLine } from "@crm/core/partners";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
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
import { useUiTranslations } from "@/i18n/client-provider";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER } from "@/modules/functions/shared";
import { deleteProgram } from "./actions";
import { Problem } from "./shared";

export function StatusBadge({ status }: { status: "active" | "inactive" }) {
  const t = useUiTranslations();
  return (
    <Badge variant={status === "active" ? "success" : "neutral"} className="whitespace-nowrap">
      {t(`partners.program.statuses.${status}`)}
    </Badge>
  );
}

export function ProgramList({
  orgSlug,
  programs,
}: {
  orgSlug: string;
  programs: readonly ProgramLine[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [deleting, setDeleting] = useState<ProgramLine | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result<string> | null>(null);
  const base = `/crm/${orgSlug}/settings/partner-programs`;
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-md text-text">{t("partners.program.intro")}</p>
      <div className="flex items-center gap-4">
        <Button onPress={() => router.push(`${base}/new`)}>{t("partners.program.new")}</Button>
        <Link href={`${base}/registrations`}>{t("partners.registration.title")}</Link>
      </div>
      <Problem result={result} />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("partners.program.name")}</TableHead>
            <TableHead>{t("partners.program.tiers")}</TableHead>
            <TableHead>{t("partners.program.partners")}</TableHead>
            <TableHead>{t("partners.program.status")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("partners.program.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={5} emptyMessage={t("partners.program.none")}>
          {programs.map((program) => (
            <TableRow key={program.id}>
              <TableCell>
                <Link href={`${base}/${program.id}`}>{program.name}</Link>
                {program.description && (
                  <p className="text-sm text-text-muted">{program.description}</p>
                )}
              </TableCell>
              <TableCell>
                {program.kind === "flat"
                  ? t("partners.program.kinds.flat")
                  : program.tiers.map((tier) => tier.name).join(", ")}
              </TableCell>
              <TableCell>
                {t("partners.program.partnersOf", {
                  active: program.active,
                  all: program.partners,
                })}
              </TableCell>
              <TableCell>
                <StatusBadge status={program.status} />
              </TableCell>
              <TableCell>
                <Button
                  variant="ghost"
                  size="compact"
                  aria-label={`${t("partners.program.delete")}: ${program.name}`}
                  onPress={() => setDeleting(program)}
                >
                  {t("partners.program.delete")}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {deleting && (
        <ConfirmDialog
          isOpen
          title={t("partners.program.deleteTitle", { name: deleting.name })}
          message={t("partners.program.deleteText")}
          confirmLabel={t("partners.program.delete")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          busy={pending}
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          onConfirm={async () => {
            setPending(true);
            const answer = await deleteProgram(orgSlug, deleting.id).catch(() => NO_ANSWER);
            setPending(false);
            setDeleting(null);
            setResult(answer);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

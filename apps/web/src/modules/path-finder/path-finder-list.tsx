"use client";

import { formatDateTime } from "@crm/core/format";
import type { PathFinder } from "@crm/core/path-finder/model";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { useFormat } from "@/lib/format-context";
import { PageHead } from "@/modules/automation-rules/list-parts";
import { CommandCenterTabs } from "./command-center-tabs";

export function PathFinderStatus({ status }: { status: PathFinder["status"] }) {
  const t = useUiTranslations();
  return (
    <Badge variant={status === "active" ? "success" : "neutral"}>
      {t(`modules.pathFinder.states.${status}`)}
    </Badge>
  );
}

export function PathFinderList({
  orgSlug,
  finders,
}: {
  orgSlug: string;
  finders: readonly Omit<PathFinder, "stages">[];
}) {
  const t = useUiTranslations();
  const format = useFormat();
  return (
    <section
      aria-label={t("modules.journeys.list.pathFinderTab")}
      className="space-y-5 rounded-md bg-surface p-6"
    >
      <CommandCenterTabs orgSlug={orgSlug} current="path-finder" />
      <PageHead
        title={t("modules.journeys.list.pathFinderTab")}
        intro={t("modules.pathFinder.intro")}
      >
        <Button laterModule="P3" unavailableReason={t("modules.pathFinder.configureLater")}>
          {t("modules.pathFinder.configure")}
        </Button>
      </PageHead>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("modules.pathFinder.name")}</TableHead>
            <TableHead>{t("modules.pathFinder.records")}</TableHead>
            <TableHead>{t("modules.pathFinder.modified")}</TableHead>
            <TableHead>{t("modules.pathFinder.status")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={4} emptyMessage={t("modules.pathFinder.empty")}>
          {finders.map(({ id, name, status, updatedAt }) => (
            <TableRow key={id}>
              <TableCell>
                <Link
                  href={`/crm/${orgSlug}/settings/commandcenter/path-finder/${id}`}
                  className="font-semibold text-primary hover:underline"
                >
                  {name}
                </Link>
              </TableCell>
              {/* No record is followed before a PathFinder can be put to work. */}
              <TableCell>0</TableCell>
              <TableCell>{formatDateTime(updatedAt, format)}</TableCell>
              <TableCell>
                <PathFinderStatus status={status} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

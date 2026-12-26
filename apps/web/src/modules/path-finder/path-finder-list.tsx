"use client";

import { formatDateTime } from "@crm/core/format";
import type { FinderSummary, PathFinder } from "@crm/core/path-finder/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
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
import { changeFinder, finderUrl } from "./api";
import { CommandCenterTabs } from "./command-center-tabs";
import { FinderNameFields } from "./name-fields";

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
  finders: readonly FinderSummary[];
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
        <ConfigureFinder orgSlug={orgSlug} />
      </PageHead>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("modules.pathFinder.name")}</TableHead>
            <TableHead>{t("modules.pathFinder.activeVersion")}</TableHead>
            <TableHead>{t("modules.pathFinder.records")}</TableHead>
            <TableHead>{t("modules.pathFinder.modified")}</TableHead>
            <TableHead>{t("modules.pathFinder.status")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={5} emptyMessage={t("modules.pathFinder.empty")}>
          {finders.map(
            ({ id, name, status, updatedAt, updatedBy, activeVersion, currentRecords }) => (
              <TableRow key={id}>
                <TableCell>
                  <Link
                    href={finderUrl(orgSlug, id)}
                    className="font-semibold text-primary hover:underline"
                  >
                    {name}
                  </Link>
                </TableCell>
                <TableCell>{status === "active" ? activeVersion : "—"}</TableCell>
                <TableCell>{currentRecords}</TableCell>
                <TableCell>
                  {updatedBy && <p>{updatedBy}</p>}
                  <p>{formatDateTime(updatedAt, format)}</p>
                </TableCell>
                <TableCell>
                  <PathFinderStatus status={status} />
                </TableCell>
              </TableRow>
            ),
          )}
        </TableBody>
      </Table>
    </section>
  );
}

function ConfigureFinder({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <DialogTrigger
      onOpenChange={(open) => {
        if (open) {
          setName("");
          setDescription("");
          setFailed(false);
        }
      }}
    >
      <Button>{t("modules.pathFinder.configure")}</Button>
      <Dialog title={t("modules.pathFinder.configure")}>
        {({ close }) => (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (busy || !name.trim() || name.trim().length > 100) return;
              setBusy(true);
              setFailed(false);
              void changeFinder(orgSlug, "POST", undefined, { name, description })
                .then((finder) => {
                  if (!finder) throw new Error("PathFinder was not created.");
                  close();
                  router.push(`${finderUrl(orgSlug, finder.id)}?edit=1`);
                })
                .catch(() => setFailed(true))
                .finally(() => setBusy(false));
            }}
          >
            <FinderNameFields {...{ name, description, setName, setDescription }} />
            {failed && (
              <p role="alert" className="text-danger">
                {t("modules.pathFinder.saveFailed")}
              </p>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="secondary" onPress={close} isDisabled={busy}>
                {t("common.actions.cancel")}
              </Button>
              <Button
                type="submit"
                isPending={busy}
                isDisabled={busy || !name.trim() || name.trim().length > 100}
              >
                {t("records.list.next")}
              </Button>
            </div>
          </form>
        )}
      </Dialog>
    </DialogTrigger>
  );
}

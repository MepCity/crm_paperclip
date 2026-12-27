"use client";

import type { AudienceChoices } from "@crm/core/audience/model";
import { formatDateTime } from "@crm/core/format";
import type { HomePage } from "@crm/core/home-pages/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { useFormat } from "@/lib/format-context";
import { AudienceSummary } from "@/modules/audience/audience-picker";
import { homePageName } from "@/modules/home/home-text";
import { deleteHomePage, saveHomePage, setHomePageEnabled } from "./actions";
import { ShareDialog } from "./share-dialog";

export function HomePageList({
  orgSlug,
  pages,
  choices,
}: {
  orgSlug: string;
  pages: readonly HomePage[];
  choices: AudienceChoices;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const [deleting, setDeleting] = useState<HomePage | null>(null);
  const [sharing, setSharing] = useState<HomePage | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const base = `/crm/${orgSlug}/settings/home-customization`;

  async function run(work: Promise<ActionState>): Promise<boolean> {
    setBusy(true);
    setProblem(null);
    const result = await work.catch(
      (): ActionState => ({ status: "error", message: t("common.error") }),
    );
    setBusy(false);
    if (result.status === "error") setProblem(result.message);
    router.refresh();
    return result.status !== "error";
  }
  const when = (time: string | null, person: string | null) =>
    time ? (
      <>
        {formatDateTime(time, format)}
        <span className="block text-text-muted">
          {choices.user.find(({ id }) => id === person)?.name ?? t("homePages.formerMember")}
        </span>
      </>
    ) : (
      <span className="text-text-muted">{t("homePages.unchanged")}</span>
    );

  return (
    <section
      aria-label={t("homePages.title")}
      className="space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <div>
        <h2 className="text-xl font-semibold text-text">{t("homePages.heading")}</h2>
        <p className="mt-1 text-md text-text-muted">{t("homePages.intro")}</p>
      </div>
      <div className="flex justify-end">
        <Button onPress={() => router.push(`${base}/create`)}>{t("homePages.new")}</Button>
      </div>
      {problem && !deleting && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
      <Table className="[&_[data-switch-track][data-selected]]:border-success [&_[data-switch-track][data-selected]]:bg-success">
        <TableHeader>
          <TableRow>
            <TableHead>{t("homePages.listName")}</TableHead>
            <TableHead>{t("homePages.description")}</TableHead>
            <TableHead>{t("homePages.sharedWith")}</TableHead>
            <TableHead>{t("homePages.createdAt")}</TableHead>
            <TableHead>{t("homePages.modifiedAt")}</TableHead>
            <TableHead>{t("homePages.status")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("homePages.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {pages.map((page) => {
            const name = homePageName(page, t);
            const ready = page.id === "manager";
            return (
              <TableRow key={page.id}>
                <TableCell>
                  <Link href={`${base}/${page.id}`}>{name}</Link>
                </TableCell>
                <TableCell>{page.description}</TableCell>
                <TableCell>
                  {ready ? (
                    t("homePages.managerRoles")
                  ) : (
                    <AudienceSummary choices={choices} value={page.subjects} />
                  )}
                </TableCell>
                <TableCell>{when(page.createdAt, page.createdBy)}</TableCell>
                <TableCell>{when(page.updatedAt, page.updatedBy)}</TableCell>
                <TableCell>
                  <Switch
                    hideLabel
                    label={t("homePages.enableNamed", { name })}
                    isSelected={page.enabled}
                    isDisabled={busy}
                    onChange={(enabled) => void run(setHomePageEnabled(orgSlug, page.id, enabled))}
                  />
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-3">
                    <Link
                      href={`${base}/${page.id}`}
                      aria-label={t("homePages.editNamed", { name })}
                    >
                      {t("common.actions.edit")}
                    </Link>
                    {!ready && (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t("homePages.propertiesNamed", { name })}
                          onPress={() => setSharing(page)}
                        >
                          {t("homePages.properties")}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t("homePages.deleteNamed", { name })}
                          onPress={() => {
                            setProblem(null);
                            setDeleting(page);
                          }}
                        >
                          {t("common.actions.delete")}
                        </Button>
                      </>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {sharing && (
        <ShareDialog
          page={{
            name: sharing.name,
            description: sharing.description,
            components: sharing.components,
            subjects: sharing.subjects,
          }}
          choices={choices}
          save={(input) =>
            saveHomePage(orgSlug, input, { id: sharing.id, revision: sharing.revision })
          }
          onSaved={() => {
            setSharing(null);
            router.refresh();
          }}
          onClose={() => setSharing(null)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          tone="danger"
          isOpen
          onOpenChange={(open) => !open && setDeleting(null)}
          title={t("homePages.deleteTitle")}
          message={t("homePages.deleteText", { name: deleting.name })}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          busy={busy}
          errorMessage={problem}
          onConfirm={async () => {
            if (await run(deleteHomePage(orgSlug, deleting.id))) setDeleting(null);
          }}
        />
      )}
    </section>
  );
}

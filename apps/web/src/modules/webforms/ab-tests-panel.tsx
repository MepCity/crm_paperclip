"use client";

import { formatDate } from "@crm/core/format";
import type { AbTestSummary } from "@crm/core/webforms/ab-model";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Link } from "@/components/ui/link";
import { Select, SelectItem } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { messageOr } from "@/lib/api/client/message-or";
import { useFormat } from "@/lib/format-context";
import { AbStatusBadge, endingText, versionName } from "./ab-test-parts";
import { createAbTest, deleteAbTest, fetchAbTests } from "./ab-tests-api";
import type { Webform } from "./types";
import { AbTestingIllustration } from "./webforms-illustrations";

/** The A/B tests of all forms. `newFor` opens the dialog with a form that was picked elsewhere. */
export function AbTestsPanel({
  orgSlug,
  forms,
  newFor,
}: {
  orgSlug: string;
  forms: readonly Webform[];
  newFor?: string;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const router = useRouter();
  const [tests, setTests] = useState<AbTestSummary[]>();
  const [error, setError] = useState<string>();
  const [creating, setCreating] = useState(newFor !== undefined);
  const [deleting, setDeleting] = useState<AbTestSummary>();
  const [deleteError, setDeleteError] = useState<string>();

  const load = useCallback(async () => {
    try {
      setTests(await fetchAbTests(orgSlug));
      setError(undefined);
    } catch (cause) {
      setError(messageOr(cause, t("modules.webforms.abTests.loadFailed")));
    }
  }, [orgSlug, t]);
  useEffect(() => {
    void load();
  }, [load]);

  const published = forms.filter((form) => form.publishedVersionId);
  const create = (
    <Button variant="primary" onPress={() => setCreating(true)} isDisabled={!published.length}>
      {t("modules.webforms.abTests.create")}
    </Button>
  );
  return (
    <div className="flex flex-col gap-4 p-6">
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {tests === undefined ? (
        error ? null : (
          <div className="flex justify-center py-12">
            <Spinner className="size-6" />
          </div>
        )
      ) : tests.length === 0 ? (
        <div className="flex flex-col items-center py-6">
          <div className="h-36 w-56">
            <AbTestingIllustration />
          </div>
          <EmptyState
            title={t("modules.webforms.abTests.emptyTitle")}
            description={t(
              published.length
                ? "modules.webforms.abTests.emptyText"
                : "modules.webforms.abTests.noForm",
            )}
            action={create}
          />
        </div>
      ) : (
        <>
          <div className="flex justify-end">{create}</div>
          <Table>
            <TableHeader>
              <tr>
                <TableHead>{t("modules.webforms.abTests.name")}</TableHead>
                <TableHead>{t("modules.webforms.abTests.form")}</TableHead>
                <TableHead>{t("modules.webforms.abTests.statusLabel")}</TableHead>
                <TableHead>{t("modules.webforms.abTests.variants")}</TableHead>
                <TableHead>{t("modules.webforms.abTests.started")}</TableHead>
                <TableHead>{t("modules.webforms.abTests.end")}</TableHead>
                <TableHead>{t("modules.webforms.abTests.result")}</TableHead>
                <TableHead>{t("modules.webforms.list.table.actions")}</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {tests.map((test) => (
                <TableRow key={test.id}>
                  <TableCell>
                    <Link href={`/crm/${orgSlug}/settings/webforms/ab-tests/${test.id}`}>
                      {test.name}
                    </Link>
                  </TableCell>
                  <TableCell>{test.formName}</TableCell>
                  <TableCell>
                    <AbStatusBadge status={test.status} />
                  </TableCell>
                  <TableCell>{test.variantCount}</TableCell>
                  <TableCell>
                    {test.startedAt || test.startAt
                      ? formatDate(test.startedAt ?? test.startAt, format)
                      : "—"}
                  </TableCell>
                  <TableCell>
                    {test.endedAt ? formatDate(test.endedAt, format) : endingText(t, test, format)}
                  </TableCell>
                  <TableCell>{test.result ? versionName(t, test.result) : "—"}</TableCell>
                  <TableCell>
                    {test.status === "running" || test.status === "paused" ? null : (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("modules.webforms.abTests.deleteNamed", { name: test.name })}
                        onPress={() => {
                          setDeleteError(undefined);
                          setDeleting(test);
                        }}
                      >
                        {t("common.actions.delete")}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
      {creating ? (
        <NewAbTest
          orgSlug={orgSlug}
          forms={published}
          formId={newFor}
          onClose={() => setCreating(false)}
          onCreated={(id) => router.push(`/crm/${orgSlug}/settings/webforms/ab-tests/${id}`)}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => !open && setDeleting(undefined)}
          tone="danger"
          title={t("modules.webforms.abTests.deleteTitle")}
          message={t("modules.webforms.abTests.deleteMessage", { name: deleting.name })}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          errorMessage={deleteError}
          onConfirm={async () => {
            try {
              await deleteAbTest(orgSlug, deleting.id);
              setDeleting(undefined);
              await load();
            } catch (cause) {
              setDeleteError(messageOr(cause, t("modules.webforms.abTests.actionFailed")));
            }
          }}
        />
      ) : null}
    </div>
  );
}

function NewAbTest({
  orgSlug,
  forms,
  formId,
  onClose,
  onCreated,
}: {
  orgSlug: string;
  forms: readonly Webform[];
  formId?: string;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const t = useUiTranslations();
  const [name, setName] = useState("");
  const [form, setForm] = useState(formId ?? null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!form || !name.trim() || busy) return;
    setBusy(true);
    try {
      onCreated((await createAbTest(orgSlug, { name: name.trim(), formId: form })).id);
    } catch (cause) {
      setError(messageOr(cause, t("modules.webforms.abTests.actionFailed")));
      setBusy(false);
    }
  };
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => !open && onClose()}
      aria-labelledby="new-ab-test-title"
      panelStyle={{ width: "560px" }}
      panelClassName="rounded-b-xl border border-t-0 border-border shadow-xl"
    >
      <form
        className="flex flex-col gap-4 p-8"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <h2 id="new-ab-test-title" className="text-lg font-semibold text-text">
          {t("modules.webforms.abTests.create")}
        </h2>
        <p className="text-sm text-text-muted">{t("modules.webforms.abTests.embedOnly")}</p>
        {error ? <Alert variant="danger">{error}</Alert> : null}
        <TextField
          label={t("modules.webforms.abTests.name")}
          value={name}
          onChange={setName}
          maxLength={120}
          isRequired
          autoFocus
        />
        <Select
          label={t("modules.webforms.abTests.originalForm")}
          items={forms}
          selectedKey={form}
          onSelectionChange={(key) => setForm(String(key))}
          placeholder={t("modules.webforms.abTests.chooseForm")}
          isRequired
        >
          {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
        </Select>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" variant="primary" isDisabled={!name.trim() || !form || busy}>
            {t("modules.webforms.abTests.next")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}

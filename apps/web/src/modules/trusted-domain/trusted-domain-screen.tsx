"use client";

import { formatDateTime } from "@crm/core/format";
import { parseDomain, TRUSTED_DOMAIN_LIMITS, type TrustedDomain } from "@crm/core/security/domains";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { Icons } from "@/components/ui/icon";
import { IntroPage } from "@/components/ui/intro-page";
import { SettingsIllustration } from "@/components/ui/settings-illustration";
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
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import { deleteTrustedDomainAction, saveTrustedDomainAction } from "./actions";

export function TrustedDomainScreen({
  orgSlug,
  domains,
}: {
  orgSlug: string;
  domains: readonly TrustedDomain[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const [editing, setEditing] = useState<TrustedDomain | "new" | null>(null);
  const [deleting, setDeleting] = useState<TrustedDomain | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function remove({ id }: TrustedDomain) {
    setBusy(true);
    setProblem(null);
    const result = await deleteTrustedDomainAction(orgSlug, id).catch(
      (): ActionState => ({ status: "error", message: t("common.error") }),
    );
    setBusy(false);
    if (result.status === "error") return setProblem(result.message);
    setDeleting(null);
    router.refresh();
  }

  return (
    <section
      aria-label={t("security.domains.title")}
      className="space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <div className="flex flex-wrap items-center gap-4">
        <h2 className="grow text-xl font-semibold text-text">{t("security.domains.title")}</h2>
        {domains.length > 0 && (
          <Button
            isDisabled={domains.length >= TRUSTED_DOMAIN_LIMITS.domains}
            onPress={() => setEditing("new")}
          >
            {t("security.domains.new")}
          </Button>
        )}
      </div>
      <p className="text-(length:--text-settings-body) text-text-muted">
        {t("security.domains.intro")}
      </p>
      {domains.length === 0 ? (
        <IntroPage layout="settings" illustration={<SettingsIllustration kind="domain" />}>
          <span className="sr-only">{t("security.domains.empty")}</span>
          <Button className="gap-1" onPress={() => setEditing("new")}>
            <Icons.plus className="size-4" aria-hidden="true" />
            {t("security.domains.new")}
          </Button>
        </IntroPage>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("security.domains.name")}</TableHead>
              <TableHead>{t("security.domains.domain")}</TableHead>
              <TableHead>{t("security.domains.description")}</TableHead>
              <TableHead>{t("security.domains.modified")}</TableHead>
              <TableHead>{t("security.domains.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {domains.map((domain) => (
              <TableRow key={domain.id}>
                <TableCell>{domain.name}</TableCell>
                <TableCell>
                  <span className="break-all">{domain.domain}</span>
                </TableCell>
                <TableCell>{domain.description}</TableCell>
                <TableCell>
                  {formatDateTime(domain.updatedAt, format)}
                  <span className="block text-text-muted">{domain.updatedByName}</span>
                </TableCell>
                <TableCell>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("security.domains.editNamed", { name: domain.name })}
                    onPress={() => setEditing(domain)}
                  >
                    {t("common.actions.edit")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("security.domains.deleteNamed", { name: domain.name })}
                    onPress={() => {
                      setProblem(null);
                      setDeleting(domain);
                    }}
                  >
                    {t("common.actions.delete")}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <DialogTrigger isOpen={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <span hidden />
        <Dialog title={t(editing === "new" ? "security.domains.new" : "security.domains.edit")}>
          {({ close }) => (
            <DomainForm
              orgSlug={orgSlug}
              domain={editing === "new" ? null : editing}
              onCancel={close}
              onSaved={() => {
                close();
                router.refresh();
              }}
            />
          )}
        </Dialog>
      </DialogTrigger>
      {deleting && (
        <ConfirmDialog
          tone="danger"
          isOpen
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          title={t("security.domains.deleteTitle")}
          message={t("security.domains.deleteText", { domain: deleting.domain })}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          busy={busy}
          errorMessage={problem}
          onConfirm={() => remove(deleting)}
        />
      )}
    </section>
  );
}

function DomainForm({
  orgSlug,
  domain,
  onCancel,
  onSaved,
}: {
  orgSlug: string;
  domain: TrustedDomain | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const t = useUiTranslations();
  const [name, setName] = useState(domain?.name ?? "");
  const [host, setHost] = useState(domain?.domain ?? "");
  const [description, setDescription] = useState(domain?.description ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const hint = useId();

  async function save() {
    if (!parseDomain(host)) return setProblem(t("security.domains.wrong"));
    setBusy(true);
    setProblem(null);
    const result = await saveTrustedDomainAction(orgSlug, domain?.id ?? null, {
      name,
      domain: host,
      description,
    }).catch((): ActionState => ({ status: "error", message: t("common.error") }));
    setBusy(false);
    if (result.status === "error") return setProblem(result.message);
    onSaved();
  }

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Labeled label={`${t("security.domains.name")} *`}>
        <input
          className={controlClass}
          value={name}
          maxLength={100}
          onChange={(event) => setName(event.target.value)}
        />
      </Labeled>
      <Labeled label={`${t("security.domains.domain")} *`}>
        <input
          className={controlClass}
          value={host}
          maxLength={300}
          aria-describedby={hint}
          onChange={(event) => setHost(event.target.value)}
        />
      </Labeled>
      <p id={hint} className="text-sm text-text-muted">
        {t("security.domains.hint")}
      </p>
      <Labeled label={t("security.domains.description")}>
        <textarea
          className={controlClass}
          value={description}
          maxLength={500}
          rows={3}
          onChange={(event) => setDescription(event.target.value)}
        />
      </Labeled>
      {problem && <Alert variant="danger">{problem}</Alert>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" isDisabled={busy} onPress={onCancel}>
          {t("common.actions.cancel")}
        </Button>
        <Button type="submit" isDisabled={busy || !name.trim() || !host.trim()}>
          {t("common.actions.save")}
        </Button>
      </div>
    </form>
  );
}

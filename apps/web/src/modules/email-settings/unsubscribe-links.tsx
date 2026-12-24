"use client";

import { isAppError } from "@crm/core/errors";
import { formatDateTime } from "@crm/core/format";
import { mergeToken, unsubscribeToken } from "@crm/core/mail/merge";
import type { UnsubscribeLink } from "@crm/core/mail/unsubscribe-links";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { RadioGroup } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { type ApiFetchFn, apiFetch } from "@/lib/api/client/fetch";
import { useFormat } from "@/lib/format-context";
import { DialogFrame } from "@/modules/documents/document-dialogs";

const BASE = "/crm/v2.2/settings/unsubscribe_links";
const DEFAULT = "default";
const ORGANIZATION_NAME = mergeToken("Organization", "Name");

type Draft = Pick<UnsubscribeLink, "name" | "pageUrl" | "redirectUrl" | "pageText" | "doneText">;
const EMPTY: Draft = { name: "", pageUrl: null, redirectUrl: null, pageText: "", doneText: "" };

const messageOf = (error: unknown, otherwise: string) =>
  isAppError(error) ? error.message : otherwise;

/** The code for the text of a message, and for a page of the organization that has the form. */
const linkCode = (link: Pick<UnsubscribeLink, "id">, label: string) =>
  `<a href="${unsubscribeToken(link.id === DEFAULT ? null : link.id)}">${label}</a>`;
export const formCode = (address: string, label: string) => `<form method="post" id="unsubscribe">
  <button type="submit">${label}</button>
</form>
<script>
  document.getElementById("unsubscribe").action = ${JSON.stringify(address)} +
    encodeURIComponent(new URLSearchParams(location.search).get("unsubscribe") || "x");
</script>`;

/** Settings › E-mail › Unsubscribe link. */
export function UnsubscribeLinks({ orgSlug, fetcher }: { orgSlug: string; fetcher?: ApiFetchFn }) {
  const t = useUiTranslations();
  const format = useFormat();
  const call = useMemo<ApiFetchFn>(
    () => fetcher ?? ((path, options) => apiFetch(orgSlug, path, options)),
    [fetcher, orgSlug],
  );
  const [links, setLinks] = useState<readonly UnsubscribeLink[] | null>(null);
  const [address, setAddress] = useState("");
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<
    | { kind: "edit"; link: UnsubscribeLink | null }
    | { kind: "code" | "delete"; link: UnsubscribeLink }
    | null
  >(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const body = (await call(BASE)) as { data: UnsubscribeLink[]; address: string };
      setLinks(body.data);
      setAddress(body.address);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [call]);
  useEffect(() => void load(), [load]);

  const nameOf = (link: UnsubscribeLink) =>
    link.id === DEFAULT ? t("massMail.links.defaultName") : link.name;

  return (
    <>
      <div className="flex flex-wrap items-center gap-4">
        <h1 className="text-xl font-semibold text-text">
          {t("modules.emailSettings.unsubscribe")}
        </h1>
        <Button className="ml-auto" onPress={() => setOpen({ kind: "edit", link: null })}>
          {t("massMail.links.create")}
        </Button>
      </div>
      <p className="mt-3 max-w-5xl text-md">{t("massMail.links.description")}</p>
      {failed ? (
        <div className="mt-6 space-y-3">
          <p role="alert" className="text-danger">
            {t("massMail.links.loadFailed")}
          </p>
          <Button variant="secondary" onPress={() => void load()}>
            {t("modules.assignment.retry")}
          </Button>
        </div>
      ) : links ? (
        <div className="mt-6 overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-left text-md">
            <thead className="border-b border-border">
              <tr>
                <th className="p-3 font-semibold">{t("massMail.links.name")}</th>
                <th className="p-3 font-semibold">{t("massMail.links.page")}</th>
                <th className="p-3 font-semibold">{t("massMail.links.action")}</th>
                <th className="p-3 font-semibold">{t("massMail.links.modifiedBy")}</th>
                <th className="p-3">
                  <span className="sr-only">{t("massMail.links.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {links.map((link) => (
                <tr key={link.id} className="border-b border-border last:border-0">
                  <td className="p-3">{nameOf(link)}</td>
                  <td className="max-w-xs truncate p-3" title={link.pageUrl ?? undefined}>
                    {link.pageUrl ?? t("massMail.links.standardPage")}
                  </td>
                  <td className="max-w-xs truncate p-3" title={link.redirectUrl ?? undefined}>
                    {link.redirectUrl
                      ? t("massMail.links.redirectsTo", { address: link.redirectUrl })
                      : t("massMail.links.showMessage")}
                  </td>
                  <td className="p-3">
                    {link.modifiedAt ? (
                      <>
                        {link.modifiedBy ?? t("massMail.links.formerMember")}
                        <span className="block text-sm text-text-muted">
                          {formatDateTime(link.modifiedAt, format)}
                        </span>
                      </>
                    ) : (
                      t("approvals.system")
                    )}
                  </td>
                  <td className="p-3">
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("massMail.links.codeOf", { name: nameOf(link) })}
                        onPress={() => setOpen({ kind: "code", link })}
                      >
                        {t("massMail.links.code")}
                      </Button>
                      {link.id === DEFAULT ? null : (
                        <>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={t("massMail.links.editOf", { name: link.name })}
                            onPress={() => setOpen({ kind: "edit", link })}
                          >
                            {t("common.actions.edit")}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={t("massMail.links.deleteOf", { name: link.name })}
                            onPress={() => {
                              setDeleteError(null);
                              setOpen({ kind: "delete", link });
                            }}
                          >
                            {t("common.actions.delete")}
                          </Button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Spinner />
      )}
      {open?.kind === "edit" ? (
        <LinkDialog
          key={open.link?.id ?? "new"}
          link={open.link}
          call={call}
          onClose={() => setOpen(null)}
          onSaved={async (id) => {
            const body = (await call(BASE)) as { data: UnsubscribeLink[] };
            setLinks(body.data);
            const saved = body.data.find((link) => link.id === id);
            // A page of one's own does nothing before it has the form.
            setOpen(saved?.pageUrl && !open.link ? { kind: "code", link: saved } : null);
          }}
        />
      ) : null}
      {open?.kind === "code" ? (
        <CodeDialog
          link={open.link}
          name={nameOf(open.link)}
          address={address}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === "delete" ? (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={t("massMail.links.deleteTitle", { name: open.link.name })}
          message={t("massMail.links.deleteMessage")}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          errorMessage={deleteError}
          onOpenChange={(shown) => !shown && setOpen(null)}
          onConfirm={async () => {
            try {
              await call(`${BASE}/${open.link.id}`, { method: "DELETE" });
              setOpen(null);
              await load();
            } catch (error) {
              setDeleteError(messageOf(error, t("massMail.links.failed")));
            }
          }}
        />
      ) : null}
    </>
  );
}

function LinkDialog({
  link,
  call,
  onSaved,
  onClose,
}: {
  link: UnsubscribeLink | null;
  call: ApiFetchFn;
  onSaved: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState<Draft>(
    link
      ? {
          name: link.name,
          pageUrl: link.pageUrl,
          redirectUrl: link.redirectUrl,
          pageText: link.pageText,
          doneText: link.doneText,
        }
      : EMPTY,
  );
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [pending, setPending] = useState(false);
  const [preview, setPreview] = useState<{ page: string; done: string } | null>(null);
  const change = (part: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...part }));
    setPreview(null);
  };
  const report = (error: unknown) => {
    const fields =
      isAppError(error) && "fieldErrors" in error
        ? (error.fieldErrors as Record<string, string[]>)
        : {};
    const shown = Object.fromEntries(
      Object.entries(fields).flatMap(([name, [text]]) => (text ? [[name, text]] : [])),
    );
    setErrors(
      Object.keys(shown).length ? shown : { form: messageOf(error, t("massMail.links.failed")) },
    );
  };
  async function save() {
    const missing: Record<string, string> = {};
    if (!draft.name.trim()) missing.name = t("massMail.links.nameNeeded");
    if (draft.pageUrl !== null && !draft.pageUrl.trim())
      missing.pageUrl = t("massMail.links.addressNeeded");
    if (draft.redirectUrl !== null && !draft.redirectUrl.trim())
      missing.redirectUrl = t("massMail.links.addressNeeded");
    setErrors(missing);
    if (Object.keys(missing).length || pending) return;
    setPending(true);
    try {
      const { data } = (await call(link ? `${BASE}/${link.id}` : BASE, {
        method: link ? "PATCH" : "POST",
        body: { ...draft, ...(link ? { revision: link.revision } : {}) },
      })) as { data: { id: string } };
      await onSaved(data.id);
    } catch (error) {
      report(error);
      setPending(false);
    }
  }
  const problem = (name: string) =>
    errors[name] ? { isInvalid: true, errorMessage: errors[name] } : {};
  const hasPageText = draft.pageUrl === null;
  const hasDoneText = draft.redirectUrl === null;
  return (
    <DialogFrame
      title={t(link ? "massMail.links.editTitle" : "massMail.links.createTitle")}
      wide
      onClose={onClose}
    >
      <form
        noValidate
        className="flex min-h-0 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="min-h-0 space-y-5 overflow-y-auto p-1">
          <TextField
            label={t("massMail.links.name")}
            isRequired
            autoFocus
            maxLength={100}
            value={draft.name}
            onChange={(name) => change({ name })}
            {...problem("name")}
          />
          <RadioGroup
            label={t("massMail.links.page")}
            value={hasPageText ? "standard" : "custom"}
            onChange={(value) =>
              change({ pageUrl: value === "custom" ? (link?.pageUrl ?? "") : null })
            }
            options={[
              { value: "standard", label: t("massMail.links.standardPage") },
              { value: "custom", label: t("massMail.links.customPage") },
            ]}
          />
          {hasPageText ? (
            <TextArea
              label={t("massMail.links.pageText")}
              description={t("massMail.links.textHelp", { field: ORGANIZATION_NAME })}
              rows={3}
              maxLength={2000}
              value={draft.pageText}
              onChange={(pageText) => change({ pageText })}
            />
          ) : (
            <TextField
              label={t("massMail.links.pageUrl")}
              description={t("massMail.links.pageUrlHelp")}
              isRequired
              type="url"
              maxLength={2000}
              value={draft.pageUrl ?? ""}
              onChange={(pageUrl) => change({ pageUrl })}
              {...problem("pageUrl")}
            />
          )}
          <RadioGroup
            label={t("massMail.links.action")}
            value={hasDoneText ? "message" : "redirect"}
            onChange={(value) =>
              change({ redirectUrl: value === "redirect" ? (link?.redirectUrl ?? "") : null })
            }
            options={[
              { value: "message", label: t("massMail.links.showMessage") },
              { value: "redirect", label: t("massMail.links.redirect") },
            ]}
          />
          {hasDoneText ? (
            <TextArea
              label={t("massMail.links.doneText")}
              description={t("massMail.links.textHelp", { field: ORGANIZATION_NAME })}
              rows={3}
              maxLength={2000}
              value={draft.doneText}
              onChange={(doneText) => change({ doneText })}
            />
          ) : (
            <TextField
              label={t("massMail.links.redirectUrl")}
              isRequired
              type="url"
              maxLength={2000}
              value={draft.redirectUrl ?? ""}
              onChange={(redirectUrl) => change({ redirectUrl })}
              {...problem("redirectUrl")}
            />
          )}
          {preview ? (
            <div ref={showPreview} className="grid gap-3 sm:grid-cols-2">
              {hasPageText ? (
                <Page title={t("massMail.links.previewPage")} html={preview.page} />
              ) : null}
              {hasDoneText ? (
                <Page title={t("massMail.links.previewDone")} html={preview.done} />
              ) : null}
            </div>
          ) : null}
        </div>
        {errors.form ? (
          <p role="alert" className="text-sm text-danger">
            {errors.form}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-3">
          {hasPageText || hasDoneText ? (
            <Button
              variant="ghost"
              className="mr-auto"
              onPress={() =>
                void (
                  call(`${BASE}/preview`, {
                    method: "POST",
                    body: { pageText: draft.pageText, doneText: draft.doneText },
                  }) as Promise<{ data: { page: string; done: string } }>
                ).then(({ data }) => setPreview(data), report)
              }
            >
              {t("massMail.links.preview")}
            </Button>
          ) : null}
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isPending={pending}>
            {t(hasPageText || link ? "common.actions.save" : "massMail.links.saveAndCode")}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}

/** Below the fields, where it may be out of sight. */
const showPreview = (element: HTMLElement | null) => element?.scrollIntoView?.({ block: "end" });

/** A page of ours, shown as a picture: it can neither run anything nor send its form. */
function Page({ title, html }: { title: string; html: string }) {
  return (
    <figure className="space-y-1">
      <figcaption className="text-sm text-text-muted">{title}</figcaption>
      <iframe
        title={title}
        sandbox=""
        srcDoc={html}
        className="h-72 w-full rounded border border-border"
      />
    </figure>
  );
}

function CodeDialog({
  link,
  name,
  address,
  onClose,
}: {
  link: UnsubscribeLink;
  name: string;
  address: string;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const label = t("massMail.links.linkText");
  return (
    <DialogFrame title={t("massMail.links.codeOf", { name })} onClose={onClose}>
      <div className="space-y-5 overflow-y-auto">
        {link.pageUrl ? (
          <Code
            label={t("massMail.links.formCode")}
            help={t("massMail.links.formCodeHelp", { address: link.pageUrl })}
            code={formCode(address, label)}
          />
        ) : null}
        <Code
          label={t("massMail.links.linkCode")}
          help={t("massMail.links.linkCodeHelp")}
          code={linkCode(link, label)}
        />
      </div>
      <div className="flex justify-end">
        <Button variant="secondary" onPress={onClose}>
          {t("common.actions.close")}
        </Button>
      </div>
    </DialogFrame>
  );
}

function Code({ label, help, code }: { label: string; help: string; code: string }) {
  const t = useUiTranslations();
  const [copied, setCopied] = useState(false);
  return (
    <section aria-label={label} className="space-y-2">
      <h2 className="font-semibold">{label}</h2>
      <p className="text-sm text-text-muted">{help}</p>
      <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded border border-border bg-bg p-3 text-sm">
        {code}
      </pre>
      <Button
        variant="secondary"
        size="sm"
        onPress={() => void navigator.clipboard.writeText(code).then(() => setCopied(true))}
      >
        {t(copied ? "access.members.copied" : "massMail.links.copy")}
      </Button>
    </section>
  );
}

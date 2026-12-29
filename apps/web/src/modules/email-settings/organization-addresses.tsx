"use client";

import type { DefinitionResult, OrganizationAddress } from "@crm/core/definitions";
import { searchKey } from "@crm/core/text";
import { useEffect, useState } from "react";
import { SettingsListSearch } from "@/components/settings/list-search";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { MultiSelect } from "@/components/ui/multi-select";
import { Select, SelectItem } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { accessName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { MailSending, type MailSendingChange, type MailSendingSettings } from "./mail-sending";
import { MailboxSettingsLink } from "./mailbox-settings-link";

const transportErrorCode = "unavailable";
type SenderSettings = { defaultAddressId: string | null; canChoose: boolean };
const PERSONAL_SETTINGS: SenderSettings = { defaultAddressId: null, canChoose: true };
type AddressList = DefinitionResult<readonly OrganizationAddress[]> & {
  senderSettings?: SenderSettings;
  sending?: MailSendingSettings;
};
type AddressChange =
  | MailSendingChange
  | ({ action: "sender_policy" } & SenderSettings)
  | { action: "verify" | "delete"; id: string }
  | { action: "edit"; id: string; displayName: string; profileIds: string[] | null };
type ChangeResult = { result: string; sending?: MailSendingSettings };
const verificationMessages = {
  missing: "modules.emailSettings.verifyMissing",
  pending: "modules.emailSettings.verifyPending",
  noMailbox: "modules.emailSettings.verifyNoMailbox",
  unavailable: "modules.definitionWrites.error",
} as const;

export interface OrganizationAddressActions {
  change?(change: AddressChange): Promise<ChangeResult>;
  list?(): Promise<AddressList>;
  add(
    input: { displayName: string; address: string; profileIds: readonly string[] | null },
    key: string,
  ): Promise<DefinitionResult<OrganizationAddress>>;
}

const EMPTY = { displayName: "", address: "", profileIds: null as string[] | null };

export function OrganizationAddresses({
  actions,
  orgSlug,
  profiles = [],
}: {
  actions?: OrganizationAddressActions;
  orgSlug?: string;
  profiles?: readonly { id: string; name: string }[];
}) {
  const t = useUiTranslations();
  const [settings, setSettings] = useState<SenderSettings | null>(null);
  const [sending, setSending] = useState<MailSendingSettings | null>(null);
  const [settingsError, setSettingsError] = useState("");
  const [rows, setRows] = useState<readonly OrganizationAddress[]>([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<OrganizationAddress | null>(null);
  const [verification, setVerification] = useState<{
    id: string;
    outcome: keyof typeof verificationMessages;
  } | null>(null);
  const endpoint = `/api/definitions/${encodeURIComponent(orgSlug ?? "")}/organization-addresses`;
  const [draft, setDraft] = useState(EMPTY);
  const [search, setSearch] = useState("");
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(!!actions);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload explicitly retries the same read.
  useEffect(() => {
    if (!actions) return;
    let active = true;
    setLoading(true);
    const read = actions.list
      ? actions.list()
      : fetch(endpoint, {
          cache: "no-store",
          headers: { "X-CRM-ORG": orgSlug ?? "" },
        }).then((response): Promise<AddressList> => {
          if (!response.ok) throw new Error("Unavailable");
          return response.json();
        });
    read
      .then((result) => {
        if (!active) return;
        if (result.ok) {
          setRows(result.value);
          setSettings(result.senderSettings ?? PERSONAL_SETTINGS);
          setSending(result.sending ?? null);
          setError(null);
        } else setError(result.error.code);
      })
      .catch(() => {
        if (active) setError(transportErrorCode);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [actions, endpoint, orgSlug, reload]);
  async function change(input: AddressChange): Promise<ChangeResult> {
    if (actions?.change) return actions.change(input);
    const response = await fetch(endpoint, {
      method: "PATCH",
      headers: { "X-CRM-ORG": orgSlug ?? "", "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const result = await response.json();
    if (!response.ok)
      throw new Error(
        response.status === 400 && !(input.action === "sending" && result.code !== "INVALID_DATA")
          ? "validation"
          : (result.message ?? transportErrorCode),
      );
    return result;
  }
  async function saveSending(next: MailSendingChange) {
    try {
      const { sending } = await change(next);
      if (sending) setSending(sending);
    } catch (failure) {
      // Somebody else may have changed it: show what is stored now.
      setReload((n) => n + 1);
      const reason = failure instanceof Error ? failure.message : transportErrorCode;
      throw new Error(
        reason === "validation"
          ? t("modules.definitionWrites.validation")
          : reason === transportErrorCode
            ? t("modules.definitionWrites.error")
            : reason,
      );
    }
  }
  async function saveSettings(next: SenderSettings) {
    if (busy) return;
    setBusy(true);
    setSettingsError("");
    try {
      await change({ action: "sender_policy", ...next });
      setSettings(next);
    } catch (failure) {
      setSettingsError(
        failure instanceof Error && failure.message !== transportErrorCode
          ? failure.message
          : t("modules.definitionWrites.error"),
      );
    } finally {
      setBusy(false);
    }
  }
  async function verify(id: string) {
    setBusy(true);
    setVerification(null);
    try {
      const { result: outcome } = await change({ action: "verify", id });
      if (outcome === "verified") setReload((n) => n + 1);
      else if (Object.hasOwn(verificationMessages, outcome))
        setVerification({ id, outcome: outcome as keyof typeof verificationMessages });
    } catch {
      setVerification({ id, outcome: "unavailable" });
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    setError(null);
    try {
      await change({ action: "delete", id });
      setRows((current) => current.filter((row) => row.id !== id));
    } catch (error) {
      setError(error instanceof Error ? error.message : transportErrorCode);
      throw error;
    }
  }

  async function save() {
    if (!actions || busy) return;
    const requestKey = key ?? crypto.randomUUID();
    setKey(requestKey);
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        const { displayName, profileIds } = draft;
        await change({ action: "edit", id: editing, displayName, profileIds });
        setOpen(false);
        setReload((n) => n + 1);
        return;
      }
      const result = await actions.add(draft, requestKey);
      if (result.ok) {
        setRows((previous) => [...previous.filter((r) => r.id !== result.value.id), result.value]);
        setOpen(false);
      } else setError(result.error.code);
    } catch (failure) {
      setError(
        failure instanceof Error && failure.message === "validation"
          ? "validation"
          : transportErrorCode,
      );
    } finally {
      setBusy(false);
    }
  }
  const wanted = searchKey(search.trim());
  const shown = rows.filter((row) =>
    [row.displayName, row.address].some((text) => searchKey(text).includes(wanted)),
  );
  const usableBy = ({ profileIds }: OrganizationAddress) =>
    profileIds
      ? profiles
          .filter(({ id }) => profileIds.includes(id))
          .map(({ name }) => accessName(name, t))
          .join(", ") || t("modules.emailSettings.chosenProfiles")
      : t("modules.emailSettings.allUsers");
  const errorText =
    error &&
    (deleting && error !== transportErrorCode
      ? error
      : t(
          error === "forbidden"
            ? "modules.definitionWrites.forbidden"
            : error === "conflict"
              ? "modules.definitionWrites.conflict"
              : error === "validation"
                ? "modules.definitionWrites.validation"
                : "modules.definitionWrites.error",
        ));
  return (
    <>
      <h1 className="text-xl font-semibold">{t("modules.emailSettings.orgTitle")}</h1>
      <p className="mt-3 max-w-5xl text-md leading-relaxed">
        {t("modules.emailSettings.orgDescription")}
      </p>
      <p className="mt-4 w-fit rounded-md border border-border bg-accent-yellow/10 p-3 text-sm">
        {t("modules.definitionWrites.verificationPending")}
      </p>
      {actions && sending && error !== "forbidden" && (
        <MailSending settings={sending} onSave={saveSending} />
      )}
      {actions && settings && !loading && error !== "forbidden" && (
        <div className="mt-5 space-y-3">
          <Select
            label={t("modules.emailSettings.defaultSender")}
            items={[
              { id: "personal", label: t("modules.emailSettings.personalSender") },
              ...rows
                .filter(
                  ({ id, status }) => status === "verified" || id === settings.defaultAddressId,
                )
                .map(({ id, displayName, address }) => ({
                  id,
                  label: `${displayName} <${address}>`,
                })),
            ]}
            value={settings.defaultAddressId ?? "personal"}
            isDisabled={busy}
            onChange={(id) =>
              void saveSettings({
                ...settings,
                defaultAddressId: id === "personal" ? null : String(id),
              })
            }
          >
            {(item) => (
              <SelectItem id={item.id} textValue={item.label}>
                {item.label}
              </SelectItem>
            )}
          </Select>
          {settings.defaultAddressId &&
            !rows.some(
              ({ id, status }) => id === settings.defaultAddressId && status === "verified",
            ) && (
              <p role="status" className="text-sm text-danger">
                {t("modules.emailSettings.unavailableDefaultSender")}
              </p>
            )}
          <Switch
            label={t("modules.emailSettings.allowSenderChoice")}
            isSelected={settings.canChoose}
            isDisabled={busy}
            onChange={(canChoose) => void saveSettings({ ...settings, canChoose })}
          />
          {settingsError && <p role="alert">{settingsError}</p>}
        </div>
      )}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <SettingsListSearch
          label={t("modules.emailSettings.searchAddresses")}
          placeholder={t("common.actions.search")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Button
          size="settings"
          isDisabled={loading || error === "forbidden"}
          onPress={() => {
            setEditing(null);
            setDraft(EMPTY);
            setKey(null);
            setError(null);
            setOpen(true);
          }}
        >
          {t("modules.emailSettings.addAddress")}
        </Button>
      </div>
      {loading && <p role="status">{t("modules.emailSettings.loading")}</p>}
      {error && !open && !deleting && (
        <div>
          <p role="alert">{errorText}</p>
          <Button variant="secondary" onPress={() => setReload((n) => n + 1)}>
            {t("modules.assignment.retry")}
          </Button>
        </div>
      )}
      {rows.length > 0 && (
        <div className="mt-6 overflow-x-auto">
          <table className="w-full text-left text-md">
            <thead>
              <tr className="border-b border-border">
                <th className="p-3">{t("modules.emailSettings.displayName")}</th>
                <th className="p-3">{t("modules.emailSettings.emailAddress")}</th>
                <th className="p-3">{t("modules.emailSettings.verification")}</th>
                <th className="p-3">{t("modules.emailSettings.usableBy")}</th>
                <th className="p-3">
                  <span className="sr-only">{t("modules.emailSettings.addressActions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.id} className="border-b border-border">
                  <td className="p-3">{row.displayName}</td>
                  <td className="p-3">{row.address}</td>
                  <td className="p-3">
                    {row.status === "verified" ? (
                      <span>{t("modules.definitionWrites.verified")}</span>
                    ) : (
                      <span className="text-accent-orange">
                        {t("modules.definitionWrites.unverified")}
                      </span>
                    )}
                  </td>
                  <td className="p-3">{usableBy(row)}</td>
                  <td className="p-3">
                    {actions && (
                      <div className="flex flex-wrap gap-2">
                        {row.status === "unverified" && (
                          <Button
                            size="sm"
                            variant="secondary"
                            isDisabled={busy || loading}
                            onPress={() => void verify(row.id)}
                          >
                            {t("modules.emailSettings.verify")}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          isDisabled={busy || loading}
                          onPress={() => {
                            setEditing(row.id);
                            setError(null);
                            setDraft({
                              address: row.address,
                              displayName: row.displayName,
                              profileIds: row.profileIds && [...row.profileIds],
                            });
                            setOpen(true);
                          }}
                        >
                          {t("common.actions.edit")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          isDisabled={busy || loading}
                          onPress={() => {
                            setError(null);
                            if (row.id === settings?.defaultAddressId) {
                              setSettingsError(t("serverErrors.messages.mailCannotDeleteDefault"));
                              return;
                            }
                            setDeleting(row);
                          }}
                        >
                          {t("common.actions.delete")}
                        </Button>
                      </div>
                    )}
                    {verification?.id === row.id && (
                      <p role="alert" className="mt-2 text-sm text-danger">
                        {t(verificationMessages[verification.outcome])}{" "}
                        {verification.outcome === "noMailbox" && (
                          <MailboxSettingsLink
                            orgSlug={orgSlug}
                            label={t("modules.emailSettings.emailTab")}
                          />
                        )}
                      </p>
                    )}
                  </td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-text-muted">
                    {t("modules.emailSettings.noAddress")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {deleting && (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={t("modules.emailSettings.deleteAddress")}
          message={t("modules.emailSettings.deleteAddressConfirm", { address: deleting.address })}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          errorMessage={errorText}
          onConfirm={() => remove(deleting.id)}
          onOpenChange={(value) => {
            if (!value) setDeleting(null);
          }}
        />
      )}
      <TopAlignedModal
        isOpen={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value);
        }}
        aria-labelledby="org-address-title"
        panelStyle={{ width: "min(600px,95vw)" }}
      >
        <form
          className="p-8 space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <h2 id="org-address-title" className="text-xl font-semibold">
            {t(editing ? "modules.emailSettings.editAddress" : "modules.emailSettings.addAddress")}
          </h2>
          <TextField
            label={t("modules.emailSettings.displayName")}
            isRequired
            isDisabled={busy}
            maxLength={255}
            value={draft.displayName}
            onChange={(displayName) => {
              setDraft({ ...draft, displayName });
              setKey(null);
            }}
          />
          <TextField
            label={t("modules.emailSettings.emailAddress")}
            type="email"
            isRequired
            isDisabled={busy}
            isReadOnly={editing !== null}
            maxLength={320}
            value={draft.address}
            onChange={(address) => {
              setDraft({ ...draft, address });
              setKey(null);
            }}
          />
          {profiles.length > 0 && (
            <fieldset className="space-y-2" disabled={busy}>
              <legend className="text-md">{t("modules.emailSettings.usableBy")}</legend>
              {([null, []] as const).map((start) => (
                <label key={String(start)} className="flex items-center gap-2 text-md">
                  <input
                    type="radio"
                    name="address-access"
                    checked={(draft.profileIds === null) === (start === null)}
                    onChange={() => {
                      setDraft({ ...draft, profileIds: start && [...start] });
                      setKey(null);
                    }}
                  />
                  {t(
                    start
                      ? "modules.emailSettings.chosenProfiles"
                      : "modules.emailSettings.allUsers",
                  )}
                </label>
              ))}
              {draft.profileIds && (
                <MultiSelect
                  label={t("modules.emailSettings.chosenProfiles")}
                  placeholder={t("modules.emailSettings.chooseProfiles")}
                  options={profiles.map(({ id, name }) => ({ id, label: accessName(name, t) }))}
                  value={draft.profileIds}
                  onChange={(profileIds) => {
                    setDraft({ ...draft, profileIds });
                    setKey(null);
                  }}
                />
              )}
            </fieldset>
          )}
          {error && <p role="alert">{errorText}</p>}
          <div className="flex justify-end gap-3">
            <Button variant="secondary" isDisabled={busy} onPress={() => setOpen(false)}>
              {t("common.actions.cancel")}
            </Button>
            <Button
              type="submit"
              isDisabled={
                busy ||
                !actions ||
                !draft.displayName.trim() ||
                !draft.address.trim() ||
                draft.profileIds?.length === 0
              }
            >
              {t("common.actions.save")}
            </Button>
          </div>
        </form>
      </TopAlignedModal>
    </>
  );
}
